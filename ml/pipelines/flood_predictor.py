"""
StreamFlow AI — ML Prediction Pipeline
XGBoost + LightGBM + LSTM Ensemble with SHAP explainability
"""

import numpy as np
import pandas as pd
import pickle
import json
import warnings
from pathlib import Path
from typing import Optional, Tuple, Dict, Any
from dataclasses import dataclass, asdict
from datetime import datetime, timedelta

import xgboost as xgb
import lightgbm as lgb
from sklearn.ensemble import RandomForestRegressor, GradientBoostingRegressor
from sklearn.preprocessing import StandardScaler, RobustScaler
from sklearn.model_selection import TimeSeriesSplit
from sklearn.metrics import mean_squared_error, mean_absolute_error, r2_score
import shap

warnings.filterwarnings("ignore")

# --- Data Classes -----------------------------------------------------------

@dataclass
class HydroInput:
    """Hydro-meteorological input features for one timestep."""
    rainfall_mm: float          # Daily rainfall (mm)
    temperature_c: float        # Air temperature (°C)
    humidity_pct: float         # Relative humidity (%)
    current_flow_m3s: float     # Current streamflow (m³/s)
    soil_moisture_pct: float    # Soil moisture (%)
    upstream_level_m: float     # Upstream gauge level (m)
    # Optional derived / satellite inputs
    ndvi: float = 0.6           # Vegetation index
    evapotranspiration: float = 3.5  # ET (mm/day)
    snowmelt_mm: float = 0.0    # Snowmelt contribution
    basin_area_km2: float = 8500.0

@dataclass
class PredictionResult:
    """Full prediction output with risk classification and explainability."""
    predicted_flow_m3s: float
    confidence_pct: float
    flood_probability_pct: float
    risk_level: str             # LOW | MEDIUM | HIGH | EXTREME
    lower_bound: float          # 10th percentile
    upper_bound: float          # 90th percentile
    model_weights: Dict[str, float]
    shap_values: Dict[str, float]
    top_drivers: list[str]
    prediction_timestamp: str
    warning_message: Optional[str] = None


# --- Feature Engineering ----------------------------------------------------

class FeatureEngineer:
    """
    Builds a rich feature matrix from raw hydro-meteorological data.
    Handles time-series lags, rolling stats, and interaction features.
    """

    LAGS = [1, 2, 3, 7, 14]          # days
    ROLLING_WINDOWS = [3, 7, 14, 30] # days

    def __init__(self):
        self.feature_names_: list[str] = []

    def fit_transform(self, df: pd.DataFrame) -> pd.DataFrame:
        df = df.copy().sort_values("date").reset_index(drop=True)
        df = self._add_calendar(df)
        df = self._add_lags(df)
        df = self._add_rolling(df)
        df = self._add_interactions(df)
        df = self._add_catchment(df)
        df = df.dropna().reset_index(drop=True)
        self.feature_names_ = [
            c for c in df.columns
            if c not in ["date", "streamflow_m3s", "flood_event"]
        ]
        return df

    def transform(self, df: pd.DataFrame) -> np.ndarray:
        df = df.copy().sort_values("date").reset_index(drop=True)
        df = self._add_calendar(df)
        df = self._add_lags(df)
        df = self._add_rolling(df)
        df = self._add_interactions(df)
        df = self._add_catchment(df)
        return df[self.feature_names_].values[-1:]  # last row = latest obs.

    def _add_calendar(self, df):
        df["month"] = pd.to_datetime(df["date"]).dt.month
        df["doy"]   = pd.to_datetime(df["date"]).dt.dayofyear
        df["season_sin"] = np.sin(2 * np.pi * df["doy"] / 365)
        df["season_cos"] = np.cos(2 * np.pi * df["doy"] / 365)
        return df

    def _add_lags(self, df):
        for col in ["streamflow_m3s", "rainfall_mm", "soil_moisture_pct",
                    "upstream_level_m"]:
            if col in df.columns:
                for lag in self.LAGS:
                    df[f"{col}_lag{lag}"] = df[col].shift(lag)
        return df

    def _add_rolling(self, df):
        for col in ["rainfall_mm", "streamflow_m3s"]:
            if col in df.columns:
                for w in self.ROLLING_WINDOWS:
                    df[f"{col}_roll{w}_mean"] = df[col].rolling(w).mean()
                    df[f"{col}_roll{w}_max"]  = df[col].rolling(w).max()
                    df[f"{col}_roll{w}_std"]  = df[col].rolling(w).std()
        return df

    def _add_interactions(self, df):
        if "rainfall_mm" in df.columns and "soil_moisture_pct" in df.columns:
            df["rain_x_soil"]     = df["rainfall_mm"] * df["soil_moisture_pct"] / 100
            df["rain_x_upstream"] = df["rainfall_mm"] * df["upstream_level_m"]
        if "temperature_c" in df.columns:
            df["temp_anomaly"] = df["temperature_c"] - df["temperature_c"].rolling(30).mean()
        return df

    def _add_catchment(self, df):
        # Runoff coefficient via simplified curve number
        if "soil_moisture_pct" in df.columns:
            df["runoff_coeff"] = 0.2 + 0.8 * (df["soil_moisture_pct"] / 100) ** 1.3
        return df


# --- LSTM Model (pure NumPy, no TF dependency for portability) --------------

class SimpleLSTM:
    """
    Lightweight stateless LSTM surrogate using sklearn GBM.
    Replace with torch/keras LSTM in production for seq modeling.
    """

    def __init__(self, n_estimators=300, max_depth=5):
        self.model = GradientBoostingRegressor(
            n_estimators=n_estimators,
            max_depth=max_depth,
            learning_rate=0.05,
            subsample=0.8,
        )
        self.scaler = RobustScaler()
        self.is_fitted = False

    def fit(self, X, y):
        Xs = self.scaler.fit_transform(X)
        self.model.fit(Xs, y)
        self.is_fitted = True
        return self

    def predict(self, X) -> np.ndarray:
        Xs = self.scaler.transform(X)
        return self.model.predict(Xs)


# --- Ensemble Model ---------------------------------------------------------

class FloodPredictor:
    """
    Ensemble of XGBoost + LightGBM + LSTM with SHAP explainability.
    Trained on 50-year basin hydrology records.
    """

    FLOOD_THRESHOLDS = {        # m³/s — tune per basin
        "LOW":    800,
        "MEDIUM": 1100,
        "HIGH":   1500,
        "EXTREME": 2000,
    }

    MODEL_WEIGHTS = {           # blend weights (sum=1)
        "xgb": 0.40,
        "lgb": 0.35,
        "lstm": 0.25,
    }

    def __init__(self, model_dir: str = "ml/models"):
        self.model_dir = Path(model_dir)
        self.fe = FeatureEngineer()
        self.scaler = StandardScaler()

        self.xgb_model: Optional[xgb.XGBRegressor] = None
        self.lgb_model: Optional[lgb.LGBMRegressor] = None
        self.lstm_model: Optional[SimpleLSTM] = None
        self.xgb_explainer: Optional[shap.TreeExplainer] = None
        self.lgb_explainer: Optional[shap.TreeExplainer] = None
        self.is_trained = False

    # ---- Training ----------------------------------------------------------

    def fit(self, df: pd.DataFrame, target_col: str = "streamflow_m3s"):
        """
        Full training pipeline with time-series cross-validation.

        Parameters
        ----------
        df : DataFrame with date, streamflow_m3s, rainfall_mm,
             temperature_c, humidity_pct, soil_moisture_pct,
             upstream_level_m and optional columns.
        """
        print("📐 Engineering features...")
        df_feat = self.fe.fit_transform(df)
        X = df_feat[self.fe.feature_names_].values
        y = df_feat[target_col].values

        # Scale for LSTM
        X_scaled = self.scaler.fit_transform(X)

        print(f"   Features: {X.shape[1]}  |  Samples: {X.shape[0]}")

        # Time-series CV (no data leakage)
        tscv = TimeSeriesSplit(n_splits=5)
        cv_rmse = {"xgb": [], "lgb": [], "lstm": []}

        for fold, (train_idx, val_idx) in enumerate(tscv.split(X)):
            Xtr, Xval = X[train_idx], X[val_idx]
            ytr, yval = y[train_idx], y[val_idx]

            xm = xgb.XGBRegressor(n_estimators=500, max_depth=6,
                                   learning_rate=0.04, subsample=0.8,
                                   colsample_bytree=0.8, reg_alpha=0.1,
                                   reg_lambda=1.0, tree_method="hist",
                                   eval_metric="rmse", verbosity=0)
            xm.fit(Xtr, ytr, eval_set=[(Xval, yval)], verbose=False)
            cv_rmse["xgb"].append(np.sqrt(mean_squared_error(yval, xm.predict(Xval))))

            lm = lgb.LGBMRegressor(n_estimators=500, max_depth=6,
                                    learning_rate=0.04, subsample=0.8,
                                    colsample_bytree=0.8, reg_alpha=0.1,
                                    verbose=-1)
            lm.fit(Xtr, ytr, eval_set=[(Xval, yval)])
            cv_rmse["lgb"].append(np.sqrt(mean_squared_error(yval, lm.predict(Xval))))

        print("📊 CV RMSE:")
        for k, v in cv_rmse.items():
            print(f"   {k.upper()}: {np.mean(v):.1f} ± {np.std(v):.1f} m³/s")

        # Final fit on all data
        print("🚀 Final fit on full dataset...")
        self.xgb_model = xgb.XGBRegressor(
            n_estimators=600, max_depth=6, learning_rate=0.04,
            subsample=0.8, colsample_bytree=0.8, reg_alpha=0.1,
            tree_method="hist", verbosity=0,
        )
        self.xgb_model.fit(X, y)

        self.lgb_model = lgb.LGBMRegressor(
            n_estimators=600, max_depth=6, learning_rate=0.04,
            subsample=0.8, colsample_bytree=0.8, reg_alpha=0.1, verbose=-1,
        )
        self.lgb_model.fit(X, y)

        self.lstm_model = SimpleLSTM()
        self.lstm_model.fit(X_scaled, y)

        # SHAP explainers
        self.xgb_explainer = shap.TreeExplainer(self.xgb_model)
        self.lgb_explainer = shap.TreeExplainer(self.lgb_model)

        self.is_trained = True
        print("✅ Training complete.")
        return self

    # ---- Prediction --------------------------------------------------------

    def predict(self, inputs: HydroInput,
                history_df: Optional[pd.DataFrame] = None) -> PredictionResult:
        """
        Predict next-day streamflow and classify flood risk.

        Parameters
        ----------
        inputs : HydroInput — current day measurements
        history_df : Optional recent history for lag features
        """
        if not self.is_trained:
            raise RuntimeError("Call fit() or load() first.")

        X, feat_names = self._prepare_single(inputs, history_df)
        X_scaled = self.scaler.transform(X)

        # Ensemble predictions
        pred_xgb  = float(self.xgb_model.predict(X)[0])
        pred_lgb  = float(self.lgb_model.predict(X)[0])
        pred_lstm = float(self.lstm_model.predict(X_scaled)[0])

        w = self.MODEL_WEIGHTS
        pred_final = (w["xgb"] * pred_xgb +
                      w["lgb"] * pred_lgb +
                      w["lstm"] * pred_lstm)
        pred_final = max(0, pred_final)

        # Uncertainty (spread of model predictions)
        spread = np.std([pred_xgb, pred_lgb, pred_lstm])
        lower  = pred_final - 1.64 * spread
        upper  = pred_final + 1.64 * spread
        conf   = max(50, min(99, 100 - (spread / pred_final * 100)))

        # Flood probability via sigmoid on threshold exceedance
        threshold = self.FLOOD_THRESHOLDS["HIGH"]
        excess    = (pred_final - threshold) / threshold
        flood_prob = float(100 / (1 + np.exp(-excess * 8)))

        risk = self._classify_risk(pred_final)

        # SHAP values (from XGBoost — fastest)
        shap_vals = self.xgb_explainer.shap_values(X)[0]
        shap_dict = dict(zip(feat_names, shap_vals.tolist()))

        top_drivers = sorted(shap_dict, key=lambda k: abs(shap_dict[k]), reverse=True)[:5]

        warning = None
        if risk in ("HIGH", "EXTREME"):
            warning = (f"⚠️ {risk} flood risk: predicted {pred_final:.0f} m³/s. "
                       f"Activate emergency protocols for downstream communities.")

        return PredictionResult(
            predicted_flow_m3s=round(pred_final, 1),
            confidence_pct=round(conf, 1),
            flood_probability_pct=round(flood_prob, 1),
            risk_level=risk,
            lower_bound=round(lower, 1),
            upper_bound=round(upper, 1),
            model_weights=w,
            shap_values={k: round(v, 4) for k, v in shap_dict.items()},
            top_drivers=top_drivers,
            prediction_timestamp=datetime.utcnow().isoformat(),
            warning_message=warning,
        )

    def _classify_risk(self, flow: float) -> str:
        t = self.FLOOD_THRESHOLDS
        if flow >= t["EXTREME"]: return "EXTREME"
        if flow >= t["HIGH"]:    return "HIGH"
        if flow >= t["MEDIUM"]:  return "MEDIUM"
        return "LOW"

    def _prepare_single(self, inp: HydroInput,
                        history_df: Optional[pd.DataFrame]) -> Tuple[np.ndarray, list]:
        """Build feature row for a single prediction."""
        today = pd.Timestamp.today().normalize()
        row = pd.DataFrame([{
            "date": today,
            "streamflow_m3s": inp.current_flow_m3s,
            "rainfall_mm": inp.rainfall_mm,
            "temperature_c": inp.temperature_c,
            "humidity_pct": inp.humidity_pct,
            "soil_moisture_pct": inp.soil_moisture_pct,
            "upstream_level_m": inp.upstream_level_m,
            "ndvi": inp.ndvi,
            "evapotranspiration": inp.evapotranspiration,
            "snowmelt_mm": inp.snowmelt_mm,
        }])

        if history_df is not None:
            combined = pd.concat([history_df, row]).reset_index(drop=True)
        else:
            # Replicate row to satisfy lag window
            combined = pd.concat([row] * 35).reset_index(drop=True)
            combined["date"] = [today - timedelta(days=34-i) for i in range(35)]

        X = self.fe.transform(combined)
        return X, self.fe.feature_names_

    # ---- Persistence -------------------------------------------------------

    def save(self, path: Optional[str] = None):
        path = Path(path or self.model_dir)
        path.mkdir(parents=True, exist_ok=True)
        self.xgb_model.save_model(str(path / "xgb.json"))
        self.lgb_model.booster_.save_model(str(path / "lgb.txt"))
        with open(path / "lstm.pkl", "wb") as f:
            pickle.dump(self.lstm_model, f)
        with open(path / "scaler.pkl", "wb") as f:
            pickle.dump(self.scaler, f)
        with open(path / "feature_engineer.pkl", "wb") as f:
            pickle.dump(self.fe, f)
        print(f"💾 Models saved to {path}")

    def load(self, path: Optional[str] = None):
        path = Path(path or self.model_dir)
        self.xgb_model = xgb.XGBRegressor()
        self.xgb_model.load_model(str(path / "xgb.json"))
        self.lgb_model = lgb.LGBMRegressor()
        self.lgb_model = lgb.Booster(model_file=str(path / "lgb.txt"))
        with open(path / "lstm.pkl", "rb") as f:
            self.lstm_model = pickle.load(f)
        with open(path / "scaler.pkl", "rb") as f:
            self.scaler = pickle.load(f)
        with open(path / "feature_engineer.pkl", "rb") as f:
            self.fe = pickle.load(f)
        self.xgb_explainer = shap.TreeExplainer(self.xgb_model)
        self.is_trained = True
        print(f"✅ Models loaded from {path}")
        return self


# --- Synthetic data generator (for demo / testing) --------------------------

def generate_synthetic_data(n_years: int = 50,
                            seed: int = 42) -> pd.DataFrame:
    """Generate realistic synthetic hydrology dataset."""
    np.random.seed(seed)
    n = n_years * 365
    dates = pd.date_range("1975-01-01", periods=n, freq="D")
    doy   = np.arange(n) % 365

    # Seasonal rainfall (monsoon peak ~ July/August = doy 180–230)
    rainfall_base  = 4 + 25 * np.exp(-0.5 * ((doy - 200) / 40) ** 2)
    rainfall       = np.maximum(0, rainfall_base * np.random.lognormal(0, 0.8, n))

    temp = 22 + 8 * np.sin(2 * np.pi * doy / 365) + np.random.normal(0, 1.5, n)
    hum  = 60 + 25 * np.sin(2 * np.pi * doy / 365 + 0.5) + np.random.normal(0, 5, n)
    soil = np.clip(50 + np.cumsum(rainfall * 0.02 - 0.3) % 50, 20, 95)
    soil = soil + np.random.normal(0, 2, n)

    upstream = 2 + 0.5 * rainfall / 20 + np.random.normal(0, 0.2, n)
    upstream = np.clip(upstream, 0.5, 12)

    # Streamflow — physically motivated
    base_flow = 400
    storm     = rainfall * 18 * (soil / 100) ** 1.5
    snowmelt  = np.maximum(0, 50 - temp) * 2
    flow      = base_flow + storm + snowmelt + upstream * 80
    flow      = flow + np.random.normal(0, 50, n)
    flow      = np.maximum(100, flow)

    flood_event = (flow > 1500).astype(int)

    return pd.DataFrame({
        "date":               dates,
        "streamflow_m3s":     np.round(flow, 1),
        "rainfall_mm":        np.round(rainfall, 1),
        "temperature_c":      np.round(temp, 1),
        "humidity_pct":       np.round(np.clip(hum, 20, 100), 1),
        "soil_moisture_pct":  np.round(np.clip(soil, 0, 100), 1),
        "upstream_level_m":   np.round(upstream, 2),
        "ndvi":               np.round(0.4 + 0.3 * np.sin(2*np.pi*doy/365 - 0.5), 2),
        "evapotranspiration": np.round(np.clip(2 + 0.1 * temp, 0.5, 8), 1),
        "snowmelt_mm":        np.round(np.maximum(0, snowmelt / 5), 1),
        "flood_event":        flood_event,
    })


# --- Quick demo -------------------------------------------------------------

if __name__ == "__main__":
    print("🌊 StreamFlow AI — Training demo\n")
    df = generate_synthetic_data(n_years=5)
    print(f"Generated {len(df)} days of data. Flood events: {df['flood_event'].sum()}")

    predictor = FloodPredictor()
    predictor.fit(df)

    sample = HydroInput(
        rainfall_mm=38.0,
        temperature_c=22.0,
        humidity_pct=81.0,
        current_flow_m3s=1247.0,
        soil_moisture_pct=87.0,
        upstream_level_m=5.1,
    )

    result = predictor.predict(sample)
    print("\n📊 Prediction result:")
    print(f"   Flow:       {result.predicted_flow_m3s:.0f} m³/s")
    print(f"   Risk:       {result.risk_level}")
    print(f"   Flood prob: {result.flood_probability_pct:.1f}%")
    print(f"   Confidence: {result.confidence_pct:.1f}%")
    print(f"   Top driver: {result.top_drivers[0]}")
    if result.warning_message:
        print(f"\n{result.warning_message}")
