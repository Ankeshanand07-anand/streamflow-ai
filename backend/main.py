"""
StreamFlow AI — FastAPI Backend
Production REST API with authentication, WebSocket live updates, and ML integration.
"""

from __future__ import annotations

import os
import asyncio
import json
import uuid
import hashlib
import hmac
from datetime import datetime, timedelta
from typing import Any, Dict, List, Optional
from contextlib import asynccontextmanager

from fastapi import (
    FastAPI, HTTPException, Depends, WebSocket, WebSocketDisconnect,
    BackgroundTasks, Query, status,
)
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from pydantic import BaseModel, Field, validator
import jwt                                   # PyJWT
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine
from sqlalchemy.orm import DeclarativeBase, mapped_column, Mapped
from sqlalchemy import String, Float, Integer, DateTime, Boolean, Text, select
import httpx                                 # async HTTP for weather APIs

# Local imports
from ml.pipelines.flood_predictor import FloodPredictor, HydroInput

# ---------------------------------------------------------------------------
# Config
# ---------------------------------------------------------------------------

class Settings:
    DATABASE_URL: str  = os.getenv("DATABASE_URL", "postgresql+asyncpg://user:pass@localhost/streamflow")
    SECRET_KEY: str    = os.getenv("SECRET_KEY", "change-me-in-production-use-openssl-rand-hex-32")
    JWT_ALGO: str      = "HS256"
    JWT_EXPIRE_HOURS   = 24
    MODEL_DIR: str     = os.getenv("MODEL_DIR", "ml/models")
    WEATHER_API_KEY: str = os.getenv("OPENWEATHER_KEY", "")
    ALERT_WEBHOOK: str = os.getenv("ALERT_WEBHOOK_URL", "")
    TWILIO_SID: str    = os.getenv("TWILIO_SID", "")
    TWILIO_TOKEN: str  = os.getenv("TWILIO_TOKEN", "")
    SENDGRID_KEY: str  = os.getenv("SENDGRID_KEY", "")

cfg = Settings()

# ---------------------------------------------------------------------------
# Database models
# ---------------------------------------------------------------------------

class Base(DeclarativeBase): pass

class User(Base):
    __tablename__ = "users"
    id:       Mapped[str]  = mapped_column(String(36), primary_key=True)
    email:    Mapped[str]  = mapped_column(String(255), unique=True)
    name:     Mapped[str]  = mapped_column(String(255))
    role:     Mapped[str]  = mapped_column(String(50), default="viewer")  # admin|analyst|viewer
    pw_hash:  Mapped[str]  = mapped_column(String(255))
    created:  Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)

class Prediction(Base):
    __tablename__ = "predictions"
    id:           Mapped[str]   = mapped_column(String(36), primary_key=True)
    station_id:   Mapped[str]   = mapped_column(String(50))
    predicted_flow: Mapped[float] = mapped_column(Float)
    flood_prob:   Mapped[float] = mapped_column(Float)
    risk_level:   Mapped[str]   = mapped_column(String(20))
    confidence:   Mapped[float] = mapped_column(Float)
    inputs_json:  Mapped[str]   = mapped_column(Text)
    shap_json:    Mapped[str]   = mapped_column(Text)
    created_at:   Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    user_id:      Mapped[Optional[str]] = mapped_column(String(36), nullable=True)

class Alert(Base):
    __tablename__ = "alerts"
    id:           Mapped[str]  = mapped_column(String(36), primary_key=True)
    station_id:   Mapped[str]  = mapped_column(String(50))
    risk_level:   Mapped[str]  = mapped_column(String(20))
    message:      Mapped[str]  = mapped_column(Text)
    channel:      Mapped[str]  = mapped_column(String(20))   # sms|email|push
    sent_at:      Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    acknowledged: Mapped[bool] = mapped_column(Boolean, default=False)

# ---------------------------------------------------------------------------
# Pydantic schemas
# ---------------------------------------------------------------------------

class PredictRequest(BaseModel):
    station_id: str = Field("ganga-haridwar", example="ganga-haridwar")
    rainfall_mm: float = Field(..., ge=0, le=500)
    temperature_c: float = Field(..., ge=-20, le=55)
    humidity_pct: float = Field(..., ge=0, le=100)
    current_flow_m3s: float = Field(..., ge=0)
    soil_moisture_pct: float = Field(..., ge=0, le=100)
    upstream_level_m: float = Field(..., ge=0)
    ndvi: float = Field(0.6, ge=0, le=1)
    snowmelt_mm: float = Field(0.0, ge=0)

class PredictResponse(BaseModel):
    station_id: str
    predicted_flow_m3s: float
    flood_probability_pct: float
    risk_level: str
    confidence_pct: float
    lower_bound: float
    upper_bound: float
    shap_top5: Dict[str, float]
    top_drivers: List[str]
    warning_message: Optional[str]
    timestamp: str

class AlertCreate(BaseModel):
    station_id: str
    channel: str = Field("email", pattern="^(sms|email|push)$")
    recipient: str

class RegisterRequest(BaseModel):
    email: str
    name: str
    password: str = Field(..., min_length=8)

class LoginRequest(BaseModel):
    email: str
    password: str

class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    expires_in: int

class RiverStatsResponse(BaseModel):
    station_id: str
    current_level_m: float
    flow_m3s: float
    trend: str       # rising|stable|falling
    flood_stage: str

# ---------------------------------------------------------------------------
# App lifespan — load ML model on startup
# ---------------------------------------------------------------------------

predictor: Optional[FloodPredictor] = None
engine = create_async_engine(cfg.DATABASE_URL, echo=False)
ws_connections: Dict[str, WebSocket] = {}  # station_id → WebSocket

@asynccontextmanager
async def lifespan(app: FastAPI):
    # Startup
    global predictor
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    predictor = FloodPredictor(model_dir=cfg.MODEL_DIR)
    try:
        predictor.load()
    except Exception:
        print("⚠️  No saved model found — using untrained predictor (train first)")
    asyncio.create_task(_live_sensor_broadcast())
    yield
    # Shutdown
    await engine.dispose()


app = FastAPI(
    title="StreamFlow AI API",
    description="Flood prediction and climate intelligence platform",
    version="1.0.0",
    docs_url="/api/docs",
    redoc_url="/api/redoc",
    lifespan=lifespan,
)

app.add_middleware(GZipMiddleware, minimum_size=500)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],   # restrict in prod to your frontend domain
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

security = HTTPBearer(auto_error=False)

# ---------------------------------------------------------------------------
# Auth helpers
# ---------------------------------------------------------------------------

def _hash_pw(pw: str) -> str:
    return hashlib.sha256(pw.encode()).hexdigest()

def _create_token(user_id: str, role: str) -> str:
    payload = {
        "sub": user_id,
        "role": role,
        "exp": datetime.utcnow() + timedelta(hours=cfg.JWT_EXPIRE_HOURS),
        "iat": datetime.utcnow(),
    }
    return jwt.encode(payload, cfg.SECRET_KEY, algorithm=cfg.JWT_ALGO)

def _decode_token(token: str) -> Dict[str, Any]:
    return jwt.decode(token, cfg.SECRET_KEY, algorithms=[cfg.JWT_ALGO])

async def get_current_user(
    creds: Optional[HTTPAuthorizationCredentials] = Depends(security),
    db: AsyncSession = Depends(lambda: None),  # injected properly below
) -> Dict[str, Any]:
    if not creds:
        raise HTTPException(status_code=401, detail="Not authenticated")
    try:
        return _decode_token(creds.credentials)
    except jwt.ExpiredSignatureError:
        raise HTTPException(status_code=401, detail="Token expired")
    except jwt.PyJWTError:
        raise HTTPException(status_code=401, detail="Invalid token")

async def get_db() -> AsyncSession:
    async with AsyncSession(engine) as session:
        yield session

# ---------------------------------------------------------------------------
# Auth routes
# ---------------------------------------------------------------------------

@app.post("/api/auth/register", response_model=TokenResponse, tags=["Auth"])
async def register(body: RegisterRequest, db: AsyncSession = Depends(get_db)):
    result = await db.execute(select(User).where(User.email == body.email))
    if result.scalar_one_or_none():
        raise HTTPException(400, "Email already registered")
    user = User(
        id=str(uuid.uuid4()),
        email=body.email,
        name=body.name,
        pw_hash=_hash_pw(body.password),
        role="analyst",
    )
    db.add(user)
    await db.commit()
    token = _create_token(user.id, user.role)
    return TokenResponse(access_token=token, expires_in=cfg.JWT_EXPIRE_HOURS * 3600)

@app.post("/api/auth/login", response_model=TokenResponse, tags=["Auth"])
async def login(body: LoginRequest, db: AsyncSession = Depends(get_db)):
    result = await db.execute(select(User).where(User.email == body.email))
    user = result.scalar_one_or_none()
    if not user or user.pw_hash != _hash_pw(body.password):
        raise HTTPException(401, "Invalid credentials")
    token = _create_token(user.id, user.role)
    return TokenResponse(access_token=token, expires_in=cfg.JWT_EXPIRE_HOURS * 3600)

# ---------------------------------------------------------------------------
# Prediction routes
# ---------------------------------------------------------------------------

@app.post("/api/predict", response_model=PredictResponse, tags=["Prediction"])
async def predict(
    body: PredictRequest,
    background_tasks: BackgroundTasks,
    db: AsyncSession = Depends(get_db),
    user: Dict = Depends(get_current_user),
):
    """Run ensemble flood prediction and return risk assessment + SHAP."""
    if predictor is None or not predictor.is_trained:
        raise HTTPException(503, "Model not yet trained or loaded")

    inp = HydroInput(
        rainfall_mm=body.rainfall_mm,
        temperature_c=body.temperature_c,
        humidity_pct=body.humidity_pct,
        current_flow_m3s=body.current_flow_m3s,
        soil_moisture_pct=body.soil_moisture_pct,
        upstream_level_m=body.upstream_level_m,
        ndvi=body.ndvi,
        snowmelt_mm=body.snowmelt_mm,
    )

    result = predictor.predict(inp)

    # Persist to DB
    shap_top5 = dict(list(
        sorted(result.shap_values.items(), key=lambda kv: abs(kv[1]), reverse=True)[:5]
    ))
    pred_row = Prediction(
        id=str(uuid.uuid4()),
        station_id=body.station_id,
        predicted_flow=result.predicted_flow_m3s,
        flood_prob=result.flood_probability_pct,
        risk_level=result.risk_level,
        confidence=result.confidence_pct,
        inputs_json=json.dumps(vars(inp)),
        shap_json=json.dumps(shap_top5),
        user_id=user.get("sub"),
    )
    db.add(pred_row)
    await db.commit()

    # Trigger alerts asynchronously if risk is high
    if result.risk_level in ("HIGH", "EXTREME"):
        background_tasks.add_task(_send_alert, body.station_id, result.risk_level,
                                  result.warning_message or "Flood risk elevated")

    return PredictResponse(
        station_id=body.station_id,
        predicted_flow_m3s=result.predicted_flow_m3s,
        flood_probability_pct=result.flood_probability_pct,
        risk_level=result.risk_level,
        confidence_pct=result.confidence_pct,
        lower_bound=result.lower_bound,
        upper_bound=result.upper_bound,
        shap_top5=shap_top5,
        top_drivers=result.top_drivers[:5],
        warning_message=result.warning_message,
        timestamp=result.prediction_timestamp,
    )

@app.get("/api/predict/history", tags=["Prediction"])
async def prediction_history(
    station_id: Optional[str] = Query(None),
    limit: int = Query(50, le=500),
    db: AsyncSession = Depends(get_db),
    user: Dict = Depends(get_current_user),
):
    q = select(Prediction).order_by(Prediction.created_at.desc()).limit(limit)
    if station_id:
        q = q.where(Prediction.station_id == station_id)
    result = await db.execute(q)
    rows = result.scalars().all()
    return [
        {"id": r.id, "station": r.station_id, "flow": r.predicted_flow,
         "risk": r.risk_level, "prob": r.flood_prob, "created": r.created_at.isoformat()}
        for r in rows
    ]

# ---------------------------------------------------------------------------
# River stats & weather
# ---------------------------------------------------------------------------

@app.get("/api/river/{station_id}/stats", response_model=RiverStatsResponse, tags=["River"])
async def river_stats(station_id: str):
    """Return current river conditions. In production: query USGS/CWC API."""
    # Simulated real-time gauge data — replace with actual sensor API
    import random, math
    t = datetime.utcnow().hour
    level = 3.5 + 1.5 * math.sin(t / 8) + random.uniform(-0.1, 0.1)
    flow  = 800 + 500 * math.sin(t / 8) + random.uniform(-30, 30)
    trend = "rising" if t < 14 else "falling" if t > 20 else "stable"
    stage = "EXTREME" if level > 7 else "HIGH" if level > 5 else "MODERATE" if level > 3.5 else "NORMAL"
    return RiverStatsResponse(
        station_id=station_id,
        current_level_m=round(level, 2),
        flow_m3s=round(max(100, flow), 1),
        trend=trend,
        flood_stage=stage,
    )

@app.get("/api/weather/{lat}/{lon}", tags=["River"])
async def weather(lat: float, lon: float):
    """Fetch current weather from OpenWeather API."""
    if not cfg.WEATHER_API_KEY:
        # Return mock data if no key configured
        return {
            "temp_c": 22.4, "humidity_pct": 78, "rainfall_mm": 14.2,
            "wind_kmh": 18, "description": "Moderate rain",
        }
    url = (f"https://api.openweathermap.org/data/2.5/weather"
           f"?lat={lat}&lon={lon}&appid={cfg.WEATHER_API_KEY}&units=metric")
    async with httpx.AsyncClient() as client:
        r = await client.get(url, timeout=10)
        data = r.json()
    return {
        "temp_c": data["main"]["temp"],
        "humidity_pct": data["main"]["humidity"],
        "rainfall_mm": data.get("rain", {}).get("1h", 0),
        "wind_kmh": round(data["wind"]["speed"] * 3.6, 1),
        "description": data["weather"][0]["description"],
    }

# ---------------------------------------------------------------------------
# Alerts
# ---------------------------------------------------------------------------

@app.get("/api/alerts", tags=["Alerts"])
async def list_alerts(
    station_id: Optional[str] = None,
    limit: int = Query(20, le=200),
    db: AsyncSession = Depends(get_db),
    user: Dict = Depends(get_current_user),
):
    q = select(Alert).order_by(Alert.sent_at.desc()).limit(limit)
    if station_id:
        q = q.where(Alert.station_id == station_id)
    result = await db.execute(q)
    rows = result.scalars().all()
    return [
        {"id": r.id, "station": r.station_id, "risk": r.risk_level,
         "message": r.message, "channel": r.channel, "sent": r.sent_at.isoformat(),
         "acknowledged": r.acknowledged}
        for r in rows
    ]

@app.patch("/api/alerts/{alert_id}/acknowledge", tags=["Alerts"])
async def acknowledge_alert(
    alert_id: str,
    db: AsyncSession = Depends(get_db),
    user: Dict = Depends(get_current_user),
):
    result = await db.execute(select(Alert).where(Alert.id == alert_id))
    alert = result.scalar_one_or_none()
    if not alert:
        raise HTTPException(404, "Alert not found")
    alert.acknowledged = True
    await db.commit()
    return {"acknowledged": True}

# ---------------------------------------------------------------------------
# SHAP / Explainability
# ---------------------------------------------------------------------------

@app.get("/api/explain/{prediction_id}", tags=["Explainability"])
async def explain_prediction(
    prediction_id: str,
    db: AsyncSession = Depends(get_db),
    user: Dict = Depends(get_current_user),
):
    result = await db.execute(select(Prediction).where(Prediction.id == prediction_id))
    pred = result.scalar_one_or_none()
    if not pred:
        raise HTTPException(404, "Prediction not found")
    return {
        "prediction_id": prediction_id,
        "station": pred.station_id,
        "risk": pred.risk_level,
        "shap_values": json.loads(pred.shap_json),
        "model_version": "ensemble-v1.0",
        "inputs": json.loads(pred.inputs_json),
    }

# ---------------------------------------------------------------------------
# WebSocket — live sensor stream
# ---------------------------------------------------------------------------

@app.websocket("/ws/live/{station_id}")
async def ws_live(websocket: WebSocket, station_id: str):
    """Stream real-time gauge data every 5 seconds."""
    await websocket.accept()
    ws_connections[station_id] = websocket
    try:
        while True:
            data = await _get_live_sensor(station_id)
            await websocket.send_json(data)
            await asyncio.sleep(5)
    except WebSocketDisconnect:
        ws_connections.pop(station_id, None)

async def _get_live_sensor(station_id: str) -> dict:
    import random, math
    t = datetime.utcnow().second / 60
    level = 4.82 + 0.1 * math.sin(t * 6.28) + random.uniform(-0.02, 0.02)
    flow  = 1247 + 30 * math.sin(t * 6.28) + random.uniform(-10, 10)
    return {
        "station_id": station_id,
        "timestamp": datetime.utcnow().isoformat(),
        "level_m": round(level, 3),
        "flow_m3s": round(flow, 1),
        "rainfall_mm": round(random.uniform(0, 3), 1),
        "alert": flow > 1500,
    }

async def _live_sensor_broadcast():
    """Background task: broadcast to all connected WebSocket clients."""
    while True:
        for sid, ws in list(ws_connections.items()):
            try:
                data = await _get_live_sensor(sid)
                await ws.send_json(data)
            except Exception:
                ws_connections.pop(sid, None)
        await asyncio.sleep(5)

# ---------------------------------------------------------------------------
# Alert dispatch (background task)
# ---------------------------------------------------------------------------

async def _send_alert(station_id: str, risk: str, message: str,
                      db_session: Optional[AsyncSession] = None):
    """Simulate sending SMS + email alerts."""
    channels = ["email", "sms"]
    async with AsyncSession(engine) as db:
        for ch in channels:
            row = Alert(
                id=str(uuid.uuid4()),
                station_id=station_id,
                risk_level=risk,
                message=message,
                channel=ch,
            )
            db.add(row)
        await db.commit()

    # Real integrations (add Twilio/SendGrid credentials):
    # if cfg.TWILIO_SID:  _send_sms(message)
    # if cfg.SENDGRID_KEY: _send_email(message)
    print(f"🚨 Alert dispatched [{risk}] {station_id}: {message[:60]}...")

# ---------------------------------------------------------------------------
# Health check
# ---------------------------------------------------------------------------

@app.get("/api/health", tags=["System"])
async def health():
    return {
        "status": "ok",
        "model_loaded": predictor is not None and predictor.is_trained,
        "timestamp": datetime.utcnow().isoformat(),
        "version": "1.0.0",
    }

@app.get("/api/stations", tags=["System"])
async def stations():
    return {
        "stations": [
            {"id": "ganga-haridwar",       "name": "Ganga — Haridwar",       "lat": 29.9457, "lon": 78.1642},
            {"id": "brahmaputra-guwahati", "name": "Brahmaputra — Guwahati", "lat": 26.1445, "lon": 91.7362},
            {"id": "mahanadi-hirakud",     "name": "Mahanadi — Hirakud",     "lat": 21.5253, "lon": 83.8742},
            {"id": "godavari-rajah",       "name": "Godavari — Rajahmundry", "lat": 17.0005, "lon": 81.7799},
        ]
    }
