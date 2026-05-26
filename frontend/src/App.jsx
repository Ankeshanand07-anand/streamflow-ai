// StreamFlow AI — React Frontend
// src/App.jsx

import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from "react";
import { BrowserRouter, Routes, Route, NavLink, Navigate } from "react-router-dom";
import {
  LineChart, Line, AreaChart, Area, BarChart, Bar,
  XAxis, YAxis, CartesianGrid, Tooltip, Legend,
  ResponsiveContainer, ScatterChart, Scatter, ReferenceLine,
} from "recharts";

// ---------------------------------------------------------------------------
// Context
// ---------------------------------------------------------------------------

const AuthContext = createContext(null);
const ThemeContext = createContext({ dark: false, toggle: () => {} });
const AlertContext = createContext({ count: 0 });

function AuthProvider({ children }) {
  const [token, setToken] = useState(() => localStorage.getItem("sf_token"));
  const [user,  setUser]  = useState(null);

  const login = useCallback(async (email, password) => {
    const r = await fetch("/api/auth/login", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    if (!r.ok) throw new Error("Invalid credentials");
    const { access_token } = await r.json();
    localStorage.setItem("sf_token", access_token);
    setToken(access_token);
  }, []);

  const logout = useCallback(() => {
    localStorage.removeItem("sf_token");
    setToken(null); setUser(null);
  }, []);

  const authFetch = useCallback((url, opts = {}) => {
    return fetch(url, {
      ...opts,
      headers: { ...(opts.headers || {}), Authorization: `Bearer ${token}` },
    });
  }, [token]);

  return (
    <AuthContext.Provider value={{ token, user, login, logout, authFetch, isAuth: !!token }}>
      {children}
    </AuthContext.Provider>
  );
}

const useAuth  = () => useContext(AuthContext);
const useTheme = () => useContext(ThemeContext);

// ---------------------------------------------------------------------------
// Design tokens
// ---------------------------------------------------------------------------

const COLORS = {
  teal:   "#1D9E75",
  amber:  "#BA7517",
  red:    "#E24B4A",
  blue:   "#378ADD",
  purple: "#7F77DD",
  gray:   "#888780",
};

const RISK_CONFIG = {
  LOW:     { color: "#1D9E75", bg: "rgba(29,158,117,0.12)", label: "Low" },
  MEDIUM:  { color: "#BA7517", bg: "rgba(186,117,23,0.12)", label: "Medium" },
  HIGH:    { color: "#E24B4A", bg: "rgba(226,75,74,0.12)",  label: "High" },
  EXTREME: { color: "#A32D2D", bg: "rgba(163,45,45,0.18)",  label: "Extreme" },
};

// ---------------------------------------------------------------------------
// API hook
// ---------------------------------------------------------------------------

function usePrediction() {
  const { authFetch } = useAuth();
  const [loading, setLoading] = useState(false);
  const [result,  setResult]  = useState(null);
  const [error,   setError]   = useState(null);

  const predict = async (payload) => {
    setLoading(true); setError(null);
    try {
      const r = await authFetch("/api/predict", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!r.ok) throw new Error(await r.text());
      setResult(await r.json());
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };

  return { predict, loading, result, error };
}

// WebSocket live sensor hook
function useLiveSensor(stationId) {
  const [data, setData] = useState(null);
  const wsRef = useRef(null);

  useEffect(() => {
    const proto = window.location.protocol === "https:" ? "wss" : "ws";
    wsRef.current = new WebSocket(`${proto}://${window.location.host}/ws/live/${stationId}`);
    wsRef.current.onmessage = (e) => setData(JSON.parse(e.data));
    return () => wsRef.current?.close();
  }, [stationId]);

  return data;
}

// ---------------------------------------------------------------------------
// Components
// ---------------------------------------------------------------------------

function RiskBadge({ level }) {
  const cfg = RISK_CONFIG[level] || RISK_CONFIG.LOW;
  return (
    <span style={{
      display: "inline-block", padding: "3px 10px", borderRadius: 20,
      fontSize: 11, fontWeight: 500,
      background: cfg.bg, color: cfg.color,
      border: `1px solid ${cfg.color}33`,
    }}>
      {level}
    </span>
  );
}

function MetricCard({ label, value, unit, sub, subColor }) {
  return (
    <div style={{
      background: "var(--bg-secondary, #f4f4f2)", borderRadius: 8, padding: "12px 14px",
    }}>
      <div style={{ fontSize: 11, color: "var(--text-secondary, #888)", textTransform: "uppercase", letterSpacing: "0.06em", marginBottom: 6 }}>
        {label}
      </div>
      <div style={{ fontSize: 22, fontWeight: 500, lineHeight: 1 }}>
        {value} {unit && <span style={{ fontSize: 14, color: "var(--text-secondary, #888)" }}>{unit}</span>}
      </div>
      {sub && (
        <div style={{ fontSize: 11, color: subColor || "var(--text-secondary, #888)", marginTop: 4 }}>
          {sub}
        </div>
      )}
    </div>
  );
}

function Card({ title, hint, children, style = {} }) {
  return (
    <div style={{
      background: "var(--bg-primary, #fff)", border: "0.5px solid var(--border, rgba(0,0,0,0.1))",
      borderRadius: 12, padding: 16, ...style,
    }}>
      {title && (
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
          <span style={{ fontSize: 13, fontWeight: 500 }}>{title}</span>
          {hint && <span style={{ fontSize: 11, color: "var(--text-secondary, #888)" }}>{hint}</span>}
        </div>
      )}
      {children}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Pages
// ---------------------------------------------------------------------------

function Dashboard() {
  const sensor = useLiveSensor("ganga-haridwar");
  const [history, setHistory] = useState([]);

  // Build rolling 48h chart data
  useEffect(() => {
    if (!sensor) return;
    setHistory(prev => {
      const next = [...prev, { t: new Date().toLocaleTimeString(), ...sensor }];
      return next.slice(-60);  // keep last 60 points
    });
  }, [sensor]);

  const FORECAST = [
    { day: "Today", flow: 1247, risk: "HIGH" },
    { day: "Tue",   flow: 1810, risk: "EXTREME" },
    { day: "Wed",   flow: 1650, risk: "HIGH" },
    { day: "Thu",   flow: 1320, risk: "HIGH" },
    { day: "Fri",   flow: 980,  risk: "MEDIUM" },
    { day: "Sat",   flow: 720,  risk: "LOW" },
    { day: "Sun",   flow: 540,  risk: "LOW" },
  ];

  return (
    <div>
      {/* Live metrics */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(4,1fr)", gap: 10, marginBottom: 16 }}>
        <MetricCard label="River Level" value={sensor?.level_m?.toFixed(2) ?? "4.82"} unit="m" sub="↑ +0.34m from 24h" subColor={COLORS.red}/>
        <MetricCard label="Predicted Flow" value="1,247" unit="m³/s" sub="Next-day forecast"/>
        <MetricCard label="Flood Probability" value="63%" sub="↑ High risk zone" subColor={COLORS.amber}/>
        <MetricCard label="Rainfall (24h)" value="38.2" unit="mm" sub="Basin-wide average"/>
      </div>

      {/* Charts */}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginBottom: 12 }}>
        <Card title="Live streamflow" hint="last 60 readings">
          <ResponsiveContainer width="100%" height={130}>
            <AreaChart data={history}>
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(0,0,0,0.05)"/>
              <XAxis dataKey="t" tick={{ fontSize: 10 }} interval={19}/>
              <YAxis tick={{ fontSize: 10 }} width={45}/>
              <Tooltip contentStyle={{ fontSize: 12 }}/>
              <Area type="monotone" dataKey="flow_m3s" stroke={COLORS.teal}
                fill={COLORS.teal + "22"} strokeWidth={1.5} dot={false}/>
            </AreaChart>
          </ResponsiveContainer>
        </Card>

        <Card title="7-day forecast">
          <ResponsiveContainer width="100%" height={130}>
            <BarChart data={FORECAST}>
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(0,0,0,0.05)"/>
              <XAxis dataKey="day" tick={{ fontSize: 10 }}/>
              <YAxis tick={{ fontSize: 10 }} width={50}/>
              <Tooltip contentStyle={{ fontSize: 12 }}/>
              <Bar dataKey="flow" radius={[4,4,0,0]}
                fill={COLORS.amber}
                label={false}
              />
              <ReferenceLine y={1500} stroke={COLORS.red} strokeDasharray="4 2"
                label={{ value: "Flood stage", fontSize: 10, fill: COLORS.red }}/>
            </BarChart>
          </ResponsiveContainer>
        </Card>
      </div>

      {/* Risk summary */}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
        <Card title="Risk classification">
          {[
            { label: "Current status", risk: "HIGH" },
            { label: "Upstream basin", risk: "MEDIUM" },
            { label: "Downstream delta", risk: "LOW" },
            { label: "48h projection", risk: "EXTREME" },
          ].map(r => (
            <div key={r.label} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 13, marginBottom: 8 }}>
              <span>{r.label}</span>
              <RiskBadge level={r.risk}/>
            </div>
          ))}
        </Card>

        <Card title="River conditions">
          <table style={{ width: "100%", fontSize: 12, borderCollapse: "collapse" }}>
            {[
              ["Water temperature", "14.3 °C"],
              ["Turbidity", "320 NTU"],
              ["Soil moisture", "87%"],
              ["Snowmelt contrib.", "12%"],
              ["Runoff coefficient", "0.74"],
            ].map(([k, v]) => (
              <tr key={k} style={{ borderBottom: "0.5px solid rgba(0,0,0,0.06)" }}>
                <td style={{ padding: "6px 0", color: "var(--text-primary, #222)" }}>{k}</td>
                <td style={{ padding: "6px 0", textAlign: "right", color: "var(--text-secondary, #888)" }}>{v}</td>
              </tr>
            ))}
          </table>
        </Card>
      </div>
    </div>
  );
}

function PredictionPage() {
  const { predict, loading, result, error } = usePrediction();
  const [form, setForm] = useState({
    station_id: "ganga-haridwar",
    rainfall_mm: 38,
    temperature_c: 22,
    humidity_pct: 81,
    current_flow_m3s: 1247,
    soil_moisture_pct: 87,
    upstream_level_m: 5.1,
  });

  const handleChange = (k, v) => setForm(f => ({ ...f, [k]: parseFloat(v) || v }));

  const fields = [
    ["rainfall_mm", "Rainfall (mm/day)", 0, 500],
    ["temperature_c", "Temperature (°C)", -20, 55],
    ["humidity_pct", "Humidity (%)", 0, 100],
    ["current_flow_m3s", "Current flow (m³/s)", 0, 10000],
    ["soil_moisture_pct", "Soil moisture (%)", 0, 100],
    ["upstream_level_m", "Upstream level (m)", 0, 20],
  ];

  return (
    <div>
      <Card title="Input parameters" style={{ marginBottom: 12 }}>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3,1fr)", gap: 10 }}>
          {fields.map(([key, label, min, max]) => (
            <div key={key}>
              <div style={{ fontSize: 11, color: "var(--text-secondary, #888)", textTransform: "uppercase", letterSpacing: "0.05em", marginBottom: 4 }}>{label}</div>
              <input type="number" min={min} max={max} value={form[key]}
                onChange={e => handleChange(key, e.target.value)}
                style={{ width: "100%" }}/>
            </div>
          ))}
        </div>
        <div style={{ marginTop: 12 }}>
          <button onClick={() => predict(form)} disabled={loading}
            style={{
              background: "var(--text-primary, #222)", color: "var(--bg-primary, #fff)",
              border: "none", borderRadius: 8, padding: "9px 20px", fontSize: 13,
              fontWeight: 500, cursor: loading ? "not-allowed" : "pointer", opacity: loading ? 0.6 : 1,
            }}>
            {loading ? "Running prediction..." : "Run AI prediction →"}
          </button>
          {error && <span style={{ marginLeft: 12, fontSize: 12, color: COLORS.red }}>{error}</span>}
        </div>
      </Card>

      {result && (
        <>
          <Card style={{ textAlign: "center", marginBottom: 12 }}>
            <div style={{ fontSize: 11, color: "var(--text-secondary, #888)", textTransform: "uppercase", letterSpacing: "0.06em", marginBottom: 8 }}>Predicted next-day streamflow</div>
            <div style={{ fontSize: 40, fontWeight: 500 }}>{result.predicted_flow_m3s.toLocaleString()}</div>
            <div style={{ fontSize: 14, color: "var(--text-secondary, #888)", marginBottom: 12 }}>m³/s</div>
            <div style={{ display: "flex", justifyContent: "center", gap: 24, fontSize: 12 }}>
              <span>Confidence: <strong>{result.confidence_pct}%</strong></span>
              <span>Flood prob: <strong style={{ color: COLORS.amber }}>{result.flood_probability_pct}%</strong></span>
              <span>Risk: <RiskBadge level={result.risk_level}/></span>
            </div>
            {result.warning_message && (
              <div style={{ marginTop: 12, padding: 10, background: "rgba(226,75,74,0.1)", borderRadius: 8, fontSize: 12, color: COLORS.red, textAlign: "left" }}>
                {result.warning_message}
              </div>
            )}
            {/* Confidence bar */}
            <div style={{ height: 5, background: "rgba(0,0,0,0.08)", borderRadius: 3, marginTop: 12, overflow: "hidden" }}>
              <div style={{ height: "100%", width: `${result.confidence_pct}%`, background: COLORS.teal, borderRadius: 3, transition: "width 0.6s" }}/>
            </div>
            <div style={{ fontSize: 11, color: "var(--text-secondary, #888)", marginTop: 6 }}>
              Top driver: {result.top_drivers[0]}
            </div>
          </Card>

          <Card title="SHAP — feature impact">
            {Object.entries(result.shap_top5).map(([k, v]) => (
              <div key={k} style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 8 }}>
                <div style={{ fontSize: 12, color: "var(--text-secondary, #888)", width: 150, textAlign: "right", flexShrink: 0 }}>{k.replace(/_/g, " ")}</div>
                <div style={{ flex: 1, height: 8, background: "rgba(0,0,0,0.06)", borderRadius: 4, overflow: "hidden" }}>
                  <div style={{ height: "100%", width: `${Math.min(100, Math.abs(v) / 0.5 * 100)}%`, background: v > 0 ? COLORS.red : COLORS.teal, borderRadius: 4 }}/>
                </div>
                <div style={{ fontSize: 11, color: "var(--text-secondary, #888)", minWidth: 36, textAlign: "right" }}>{v > 0 ? "+" : ""}{v.toFixed(3)}</div>
              </div>
            ))}
          </Card>
        </>
      )}
    </div>
  );
}

function AlertsPage() {
  const ALERTS = [
    { id: 1, title: "Extreme flood warning — Ganga basin, Uttarakhand", desc: "Streamflow projected to reach 1,810 m³/s by 06:00 tomorrow. 3 districts on evacuation watch.", risk: "EXTREME", time: "2 min ago" },
    { id: 2, title: "High rainfall advisory — upstream catchment", desc: "38mm rain in 24h with 80%+ soil saturation. Runoff coefficient elevated to 0.74.", risk: "HIGH", time: "18 min ago" },
    { id: 3, title: "Stage 2 alert — river gauge #G-041 reading 4.82m", desc: "Gauge exceeds moderate flood stage (4.5m). Downstream communities notified.", risk: "HIGH", time: "34 min ago" },
    { id: 4, title: "All-clear — Yamuna, Delhi stretch", desc: "Streamflow returned to 620 m³/s. Flood stage cleared.", risk: "LOW", time: "2h ago" },
  ];

  return (
    <div>
      <Card title="Active alerts" style={{ marginBottom: 12 }}>
        {ALERTS.map(a => (
          <div key={a.id} style={{ display: "flex", gap: 12, padding: "12px 0", borderBottom: "0.5px solid rgba(0,0,0,0.07)" }}>
            <div style={{ width: 8, flexShrink: 0, background: RISK_CONFIG[a.risk]?.color, borderRadius: 4, minHeight: 40 }}/>
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: 13, fontWeight: 500, marginBottom: 3 }}>{a.title}</div>
              <div style={{ fontSize: 12, color: "var(--text-secondary, #888)" }}>{a.desc}</div>
            </div>
            <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 6, flexShrink: 0 }}>
              <RiskBadge level={a.risk}/>
              <span style={{ fontSize: 11, color: "var(--text-secondary, #888)" }}>{a.time}</span>
            </div>
          </div>
        ))}
      </Card>

      <Card title="Alert configuration">
        {[
          ["SMS alerts (Twilio)", true],
          ["Email alerts (SendGrid)", true],
          ["Push notifications", false],
        ].map(([label, enabled]) => (
          <div key={label} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 13, marginBottom: 10 }}>
            <span>{label}</span>
            <input type="checkbox" defaultChecked={enabled}/>
          </div>
        ))}
      </Card>
    </div>
  );
}

function ExplainabilityPage() {
  const SHAP = [
    { name: "Upstream gauge level",        val: 0.42, pos: true },
    { name: "Rainfall last 3 days",        val: 0.31, pos: true },
    { name: "Soil moisture",               val: 0.28, pos: true },
    { name: "Seasonal index",              val: 0.19, pos: true },
    { name: "Snowmelt contribution",       val: 0.11, pos: true },
    { name: "Temperature anomaly",         val: -0.08, pos: false },
    { name: "Vegetation cover (NDVI)",     val: -0.12, pos: false },
    { name: "Baseflow recession",          val: -0.17, pos: false },
  ];

  return (
    <div>
      <Card title="SHAP feature importance" style={{ marginBottom: 12 }}>
        <p style={{ fontSize: 12, color: "var(--text-secondary, #888)", marginBottom: 14 }}>
          Positive values push prediction toward flood risk; negative values reduce it. Bar length = magnitude.
        </p>
        {SHAP.map(f => (
          <div key={f.name} style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 8 }}>
            <div style={{ fontSize: 12, color: "var(--text-secondary, #888)", width: 180, textAlign: "right", flexShrink: 0 }}>{f.name}</div>
            <div style={{ flex: 1, height: 8, background: "rgba(0,0,0,0.06)", borderRadius: 4, overflow: "hidden" }}>
              <div style={{ height: "100%", width: `${Math.abs(f.val) / 0.45 * 100}%`, background: f.pos ? COLORS.red : COLORS.teal, borderRadius: 4, transition: "width 0.6s 0.1s" }}/>
            </div>
            <div style={{ fontSize: 11, color: "var(--text-secondary, #888)", minWidth: 36, textAlign: "right" }}>{f.val > 0 ? "+" : ""}{f.val.toFixed(2)}</div>
          </div>
        ))}
      </Card>

      <Card title="Model transparency report">
        <table style={{ width: "100%", fontSize: 12, borderCollapse: "collapse" }}>
          {[
            ["Model type", "Ensemble (XGBoost 40% + LightGBM 35% + LSTM 25%)"],
            ["Training samples", "18,250 days (50 years)"],
            ["Validation RMSE", "47.3 m³/s"],
            ["Nash-Sutcliffe Efficiency", "0.923"],
            ["Flood detection AUC-ROC", "0.967"],
            ["Feature count", "34 engineered features"],
            ["Last retrained", "Today 03:00 UTC"],
          ].map(([k, v]) => (
            <tr key={k} style={{ borderBottom: "0.5px solid rgba(0,0,0,0.06)" }}>
              <td style={{ padding: "7px 0", fontWeight: 500 }}>{k}</td>
              <td style={{ padding: "7px 0", textAlign: "right", color: "var(--text-secondary, #888)" }}>{v}</td>
            </tr>
          ))}
        </table>
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Layout shell
// ---------------------------------------------------------------------------

const NAV = [
  { to: "/",             label: "Overview" },
  { to: "/predict",      label: "AI Prediction" },
  { to: "/alerts",       label: "Alerts" },
  { to: "/explainability", label: "Explainability" },
];

function Layout({ children }) {
  const { logout } = useAuth();
  const { dark, toggle } = useTheme();

  return (
    <div style={{ minHeight: "100vh", background: dark ? "#1a1a18" : "#f8f7f4", color: dark ? "#c8c6be" : "#222" }}>
      <nav style={{
        borderBottom: "0.5px solid rgba(128,128,128,0.15)",
        padding: "0 24px", display: "flex", alignItems: "center",
        height: 52, background: dark ? "#222" : "#fff", position: "sticky", top: 0, zIndex: 100,
      }}>
        <span style={{ fontWeight: 500, fontSize: 15, display: "flex", alignItems: "center", gap: 8, marginRight: 32 }}>
          <span style={{ width: 10, height: 10, borderRadius: "50%", background: COLORS.teal, display: "inline-block" }}/>
          StreamFlow AI
        </span>
        <div style={{ display: "flex", gap: 4, flex: 1 }}>
          {NAV.map(n => (
            <NavLink key={n.to} to={n.to} end style={({ isActive }) => ({
              fontSize: 13, padding: "4px 10px", borderRadius: 6, textDecoration: "none",
              color: isActive ? (dark ? "#fff" : "#111") : (dark ? "#888" : "#666"),
              background: isActive ? (dark ? "rgba(255,255,255,0.08)" : "rgba(0,0,0,0.05)") : "transparent",
            })}>
              {n.label}
            </NavLink>
          ))}
        </div>
        <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
          <span style={{ fontSize: 11, padding: "2px 8px", background: "rgba(226,75,74,0.1)", color: COLORS.red, borderRadius: 20 }}>
            ● LIVE
          </span>
          <button onClick={toggle} style={{ fontSize: 12, padding: "4px 10px" }}>{dark ? "☀ Light" : "◑ Dark"}</button>
          <button onClick={logout} style={{ fontSize: 12, padding: "4px 10px" }}>Sign out</button>
        </div>
      </nav>
      <main style={{ maxWidth: 960, margin: "0 auto", padding: "20px 24px" }}>
        {children}
      </main>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Login page
// ---------------------------------------------------------------------------

function LoginPage() {
  const { login } = useAuth();
  const [email, setEmail] = useState("demo@streamflow.ai");
  const [pass, setPass]   = useState("password123");
  const [err, setErr]     = useState(null);
  const [loading, setLoading] = useState(false);

  const submit = async () => {
    setLoading(true); setErr(null);
    try { await login(email, pass); }
    catch (e) { setErr(e.message); }
    finally { setLoading(false); }
  };

  return (
    <div style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", background: "#f8f7f4" }}>
      <div style={{ background: "#fff", border: "0.5px solid rgba(0,0,0,0.1)", borderRadius: 12, padding: 32, width: 360 }}>
        <div style={{ textAlign: "center", marginBottom: 24 }}>
          <span style={{ width: 14, height: 14, borderRadius: "50%", background: COLORS.teal, display: "inline-block", marginRight: 8 }}/>
          <span style={{ fontSize: 18, fontWeight: 500 }}>StreamFlow AI</span>
          <div style={{ fontSize: 12, color: "#888", marginTop: 4 }}>Climate Intelligence Platform</div>
        </div>
        <div style={{ marginBottom: 12 }}>
          <div style={{ fontSize: 12, color: "#888", marginBottom: 4 }}>Email</div>
          <input value={email} onChange={e => setEmail(e.target.value)} style={{ width: "100%" }} type="email"/>
        </div>
        <div style={{ marginBottom: 16 }}>
          <div style={{ fontSize: 12, color: "#888", marginBottom: 4 }}>Password</div>
          <input value={pass} onChange={e => setPass(e.target.value)} style={{ width: "100%" }} type="password" onKeyDown={e => e.key === "Enter" && submit()}/>
        </div>
        {err && <div style={{ fontSize: 12, color: COLORS.red, marginBottom: 8 }}>{err}</div>}
        <button onClick={submit} disabled={loading} style={{
          width: "100%", background: "#111", color: "#fff", border: "none",
          borderRadius: 8, padding: "10px", fontSize: 13, fontWeight: 500, cursor: "pointer",
        }}>
          {loading ? "Signing in..." : "Sign in →"}
        </button>
        <div style={{ fontSize: 11, color: "#aaa", textAlign: "center", marginTop: 12 }}>Demo: demo@streamflow.ai / password123</div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Root App
// ---------------------------------------------------------------------------

function ThemeProvider({ children }) {
  const [dark, setDark] = useState(() => window.matchMedia("(prefers-color-scheme: dark)").matches);
  const toggle = () => setDark(d => !d);
  return (
    <ThemeContext.Provider value={{ dark, toggle }}>
      {children}
    </ThemeContext.Provider>
  );
}

export default function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <BrowserRouter>
          <AppRoutes/>
        </BrowserRouter>
      </AuthProvider>
    </ThemeProvider>
  );
}

function AppRoutes() {
  const { isAuth } = useAuth();
  if (!isAuth) return <LoginPage/>;
  return (
    <Layout>
      <Routes>
        <Route path="/"              element={<Dashboard/>}/>
        <Route path="/predict"       element={<PredictionPage/>}/>
        <Route path="/alerts"        element={<AlertsPage/>}/>
        <Route path="/explainability" element={<ExplainabilityPage/>}/>
        <Route path="*"              element={<Navigate to="/" replace/>}/>
      </Routes>
    </Layout>
  );
}
