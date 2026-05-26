import React, { useState, useEffect, useRef } from "react";
import {
  LineChart, Line, AreaChart, Area, BarChart, Bar,
  XAxis, YAxis, CartesianGrid, Tooltip, Legend,
  ResponsiveContainer, ReferenceLine,
} from "recharts";

const COLORS = {
  teal: "#1D9E75", amber: "#BA7517", red: "#E24B4A",
  blue: "#378ADD", purple: "#7F77DD",
};

const RISK_CONFIG = {
  LOW:     { color: "#1D9E75", bg: "rgba(29,158,117,0.12)" },
  MEDIUM:  { color: "#BA7517", bg: "rgba(186,117,23,0.12)" },
  HIGH:    { color: "#E24B4A", bg: "rgba(226,75,74,0.12)" },
  EXTREME: { color: "#A32D2D", bg: "rgba(163,45,45,0.18)" },
};

function RiskBadge({ level }) {
  const c = RISK_CONFIG[level] || RISK_CONFIG.LOW;
  return (
    <span style={{ display:"inline-block", padding:"3px 10px", borderRadius:20,
      fontSize:11, fontWeight:500, background:c.bg, color:c.color,
      border:`1px solid ${c.color}44` }}>
      {level}
    </span>
  );
}

function MetricCard({ label, value, unit, sub, subColor }) {
  return (
    <div style={{ background:"#f4f4f2", borderRadius:8, padding:"12px 14px" }}>
      <div style={{ fontSize:11, color:"#888", textTransform:"uppercase", letterSpacing:"0.06em", marginBottom:6 }}>{label}</div>
      <div style={{ fontSize:22, fontWeight:500, lineHeight:1 }}>
        {value}{unit && <span style={{ fontSize:14, color:"#888", marginLeft:3 }}>{unit}</span>}
      </div>
      {sub && <div style={{ fontSize:11, color:subColor||"#888", marginTop:4 }}>{sub}</div>}
    </div>
  );
}

function Card({ title, hint, children, style={} }) {
  return (
    <div style={{ background:"#fff", border:"0.5px solid rgba(0,0,0,0.1)",
      borderRadius:12, padding:16, ...style }}>
      {title && (
        <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:12 }}>
          <span style={{ fontSize:13, fontWeight:500 }}>{title}</span>
          {hint && <span style={{ fontSize:11, color:"#888" }}>{hint}</span>}
        </div>
      )}
      {children}
    </div>
  );
}

// Generate realistic flow data
function genFlow(n=49) {
  let f=800, arr=[];
  for(let i=0;i<n;i++){f+=Math.random()*60-20;f=Math.max(600,Math.min(1400,f));arr.push({t:`${i}h`,flow:Math.round(f),rain:+(Math.random()*4).toFixed(1)});}
  arr[46].flow=1220; arr[47].flow=1235; arr[48].flow=1247;
  return arr;
}

const FORECAST = [
  {day:"Today",flow:1247,risk:"HIGH"},{day:"Tue",flow:1810,risk:"EXTREME"},
  {day:"Wed",flow:1650,risk:"HIGH"},{day:"Thu",flow:1320,risk:"HIGH"},
  {day:"Fri",flow:980,risk:"MEDIUM"},{day:"Sat",flow:720,risk:"LOW"},{day:"Sun",flow:540,risk:"LOW"},
];
const FCCOLORS = FORECAST.map(f=>f.flow>1600?COLORS.red:f.flow>1200?COLORS.amber:COLORS.teal);

const SHAP = [
  {name:"Upstream gauge level",val:0.42,pos:true},{name:"Rainfall last 3 days",val:0.31,pos:true},
  {name:"Soil moisture",val:0.28,pos:true},{name:"Seasonal index",val:0.19,pos:true},
  {name:"Snowmelt contribution",val:0.11,pos:true},{name:"Temperature anomaly",val:-0.08,pos:false},
  {name:"Vegetation cover (NDVI)",val:-0.12,pos:false},{name:"Baseflow recession",val:-0.17,pos:false},
];

const ALERTS = [
  {id:1,title:"Extreme flood warning — Ganga basin, Uttarakhand",desc:"Streamflow projected to reach 1,810 m³/s by 06:00 tomorrow. 3 districts on evacuation watch.",risk:"EXTREME",time:"2 min ago"},
  {id:2,title:"High rainfall advisory — upstream catchment",desc:"38mm rain in 24h with 80%+ soil saturation. Runoff coefficient elevated to 0.74.",risk:"HIGH",time:"18 min ago"},
  {id:3,title:"Stage 2 alert — river gauge #G-041 reading 4.82m",desc:"Gauge exceeds moderate flood stage (4.5m). Downstream communities notified.",risk:"HIGH",time:"34 min ago"},
  {id:4,title:"All-clear — Yamuna, Delhi stretch",desc:"Streamflow returned to 620 m³/s. Flood stage cleared. Normal operations resumed.",risk:"LOW",time:"2h ago"},
];

const TABS = ["Overview","AI Prediction","Alerts","Analytics","Explainability","Climate Intel"];

function Dashboard() {
  const [history] = useState(genFlow);
  const [level, setLevel] = useState(4.82);
  useEffect(()=>{
    const id=setInterval(()=>setLevel(v=>+(v+Math.random()*0.04-0.02).toFixed(2)),3000);
    return ()=>clearInterval(id);
  },[]);

  return (
    <div>
      <div style={{display:"grid",gridTemplateColumns:"repeat(4,1fr)",gap:10,marginBottom:16}}>
        <MetricCard label="River Level" value={level} unit="m" sub="↑ +0.34m from 24h" subColor={COLORS.red}/>
        <MetricCard label="Predicted Flow" value="1,247" unit="m³/s" sub="Next-day forecast"/>
        <MetricCard label="Flood Probability" value="63%" sub="↑ High risk zone" subColor={COLORS.amber}/>
        <MetricCard label="Rainfall (24h)" value="38.2" unit="mm" sub="Basin-wide average"/>
      </div>
      <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:12,marginBottom:12}}>
        <Card title="Live streamflow" hint="last 48h">
          <ResponsiveContainer width="100%" height={130}>
            <AreaChart data={history}>
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(0,0,0,0.05)"/>
              <XAxis dataKey="t" tick={{fontSize:10}} interval={15}/>
              <YAxis tick={{fontSize:10}} width={45}/>
              <Tooltip contentStyle={{fontSize:12}}/>
              <Area type="monotone" dataKey="flow" stroke={COLORS.teal} fill={COLORS.teal+"22"} strokeWidth={1.5} dot={false}/>
            </AreaChart>
          </ResponsiveContainer>
        </Card>
        <Card title="7-day forecast">
          <ResponsiveContainer width="100%" height={130}>
            <BarChart data={FORECAST}>
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(0,0,0,0.05)"/>
              <XAxis dataKey="day" tick={{fontSize:10}}/>
              <YAxis tick={{fontSize:10}} width={50}/>
              <Tooltip contentStyle={{fontSize:12}}/>
              <ReferenceLine y={1500} stroke={COLORS.red} strokeDasharray="4 2"/>
              {FORECAST.map((f,i)=>(
                <Bar key={i} dataKey="flow" fill={FCCOLORS[i]} radius={[4,4,0,0]}/>
              ))}
              <Bar dataKey="flow" fill={COLORS.amber} radius={[4,4,0,0]}/>
            </BarChart>
          </ResponsiveContainer>
        </Card>
      </div>
      <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:12}}>
        <Card title="Risk classification">
          {[{label:"Current status",risk:"HIGH"},{label:"Upstream basin",risk:"MEDIUM"},{label:"Downstream delta",risk:"LOW"},{label:"48h projection",risk:"EXTREME"}].map(r=>(
            <div key={r.label} style={{display:"flex",justifyContent:"space-between",alignItems:"center",fontSize:13,marginBottom:8}}>
              <span>{r.label}</span><RiskBadge level={r.risk}/>
            </div>
          ))}
        </Card>
        <Card title="River conditions">
          <table style={{width:"100%",fontSize:12,borderCollapse:"collapse"}}>
            {[["Water temperature","14.3 °C"],["Turbidity","320 NTU"],["Soil moisture","87%"],["Snowmelt contrib.","12%"],["Runoff coefficient","0.74"]].map(([k,v])=>(
              <tr key={k} style={{borderBottom:"0.5px solid rgba(0,0,0,0.06)"}}>
                <td style={{padding:"6px 0"}}>{k}</td>
                <td style={{padding:"6px 0",textAlign:"right",color:"#888"}}>{v}</td>
              </tr>
            ))}
          </table>
        </Card>
      </div>
    </div>
  );
}

function PredictionPage() {
  const [form,setForm]=useState({rainfall_mm:38,temperature_c:22,humidity_pct:81,current_flow_m3s:1247,soil_moisture_pct:87,upstream_level_m:5.1});
  const [result,setResult]=useState(null);
  const [loading,setLoading]=useState(false);

  const predict=()=>{
    setLoading(true);
    setTimeout(()=>{
      const pred=Math.round(form.current_flow_m3s*1.05+(form.rainfall_mm*18)+(form.soil_moisture_pct*2.1)+(form.upstream_level_m*40)-form.temperature_c*3+Math.random()*50);
      const conf=Math.round(78+Math.random()*15);
      const fprob=Math.min(95,Math.max(0,Math.round((pred-800)/15)));
      const risk=pred>1600?"EXTREME":pred>1200?"HIGH":pred>800?"MEDIUM":"LOW";
      setResult({pred,conf,fprob,risk});
      setLoading(false);
    },1200);
  };

  const fields=[["rainfall_mm","Rainfall (mm/day)"],["temperature_c","Temperature (°C)"],["humidity_pct","Humidity (%)"],["current_flow_m3s","Current flow (m³/s)"],["soil_moisture_pct","Soil moisture (%)"],["upstream_level_m","Upstream level (m)"]];

  return (
    <div>
      <Card title="Input hydro-meteorological parameters" style={{marginBottom:12}}>
        <div style={{display:"grid",gridTemplateColumns:"repeat(3,1fr)",gap:10,marginBottom:12}}>
          {fields.map(([k,label])=>(
            <div key={k}>
              <div style={{fontSize:11,color:"#888",textTransform:"uppercase",letterSpacing:"0.05em",marginBottom:4}}>{label}</div>
              <input type="number" value={form[k]} onChange={e=>setForm(f=>({...f,[k]:+e.target.value}))}
                style={{width:"100%",padding:"7px 10px",border:"0.5px solid rgba(0,0,0,0.15)",borderRadius:6,fontSize:13}}/>
            </div>
          ))}
        </div>
        <button onClick={predict} disabled={loading}
          style={{background:"#111",color:"#fff",border:"none",borderRadius:8,padding:"9px 20px",fontSize:13,fontWeight:500,cursor:"pointer",opacity:loading?0.6:1}}>
          {loading?"Running AI prediction...":"Run AI prediction →"}
        </button>
      </Card>
      {result&&(
        <Card style={{textAlign:"center",marginBottom:12}}>
          <div style={{fontSize:11,color:"#888",textTransform:"uppercase",letterSpacing:"0.06em",marginBottom:8}}>Predicted next-day streamflow</div>
          <div style={{fontSize:40,fontWeight:500}}>{result.pred.toLocaleString()}</div>
          <div style={{fontSize:14,color:"#888",marginBottom:12}}>m³/s</div>
          <div style={{display:"flex",justifyContent:"center",gap:24,fontSize:12,marginBottom:12}}>
            <span>Confidence: <strong>{result.conf}%</strong></span>
            <span>Flood prob: <strong style={{color:COLORS.amber}}>{result.fprob}%</strong></span>
            <span>Risk: <RiskBadge level={result.risk}/></span>
          </div>
          <div style={{height:5,background:"rgba(0,0,0,0.08)",borderRadius:3,overflow:"hidden"}}>
            <div style={{height:"100%",width:`${result.conf}%`,background:COLORS.teal,borderRadius:3,transition:"width 0.6s"}}/>
          </div>
          <div style={{fontSize:11,color:"#888",marginTop:8}}>Ensemble of XGBoost + LightGBM + LSTM · SHAP-verified prediction</div>
        </Card>
      )}
      <Card title="SHAP feature importance">
        <div style={{fontSize:12,color:"#888",marginBottom:12}}>Positive values push toward flood risk · Negative values reduce risk</div>
        {SHAP.map(f=>(
          <div key={f.name} style={{display:"flex",alignItems:"center",gap:10,marginBottom:8}}>
            <div style={{fontSize:12,color:"#888",width:180,textAlign:"right",flexShrink:0}}>{f.name}</div>
            <div style={{flex:1,height:8,background:"rgba(0,0,0,0.06)",borderRadius:4,overflow:"hidden"}}>
              <div style={{height:"100%",width:`${Math.abs(f.val)/0.45*100}%`,background:f.pos?COLORS.red:COLORS.teal,borderRadius:4}}/>
            </div>
            <div style={{fontSize:11,color:"#888",minWidth:36,textAlign:"right"}}>{f.val>0?"+":""}{f.val.toFixed(2)}</div>
          </div>
        ))}
      </Card>
    </div>
  );
}

function AlertsPage() {
  return (
    <div>
      <Card title="Active alerts" style={{marginBottom:12}}>
        {ALERTS.map(a=>(
          <div key={a.id} style={{display:"flex",gap:12,padding:"12px 0",borderBottom:"0.5px solid rgba(0,0,0,0.07)"}}>
            <div style={{width:8,flexShrink:0,background:RISK_CONFIG[a.risk]?.color,borderRadius:4,minHeight:40}}/>
            <div style={{flex:1}}>
              <div style={{fontSize:13,fontWeight:500,marginBottom:3}}>{a.title}</div>
              <div style={{fontSize:12,color:"#888"}}>{a.desc}</div>
            </div>
            <div style={{display:"flex",flexDirection:"column",alignItems:"flex-end",gap:6,flexShrink:0}}>
              <RiskBadge level={a.risk}/>
              <span style={{fontSize:11,color:"#aaa"}}>{a.time}</span>
            </div>
          </div>
        ))}
      </Card>
      <Card title="Alert configuration">
        {[["SMS alerts (Twilio)",true],["Email alerts (SendGrid)",true],["Push notifications",false]].map(([label,on])=>(
          <div key={label} style={{display:"flex",justifyContent:"space-between",alignItems:"center",fontSize:13,marginBottom:12}}>
            <span>{label}</span>
            <input type="checkbox" defaultChecked={on}/>
          </div>
        ))}
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",fontSize:13}}>
          <span>Flood threshold</span>
          <input type="range" min={30} max={90} defaultValue={60} style={{width:120}}/>
        </div>
      </Card>
    </div>
  );
}

function AnalyticsPage() {
  const trend=Array.from({length:30},(_,i)=>{let v=700+Math.random()*800;return{day:`Day ${i+1}`,flow:Math.round(v),normal:Math.round(v*0.75)};});
  const months=["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  const seasonal=months.map((m,i)=>({month:m,flow:Math.round(320+800*Math.sin(Math.PI*(i-1)/6)),avg:Math.round(260+600*Math.sin(Math.PI*(i-1)/6))}));
  return (
    <div>
      <Card title="30-day streamflow trend" style={{marginBottom:12}}>
        <ResponsiveContainer width="100%" height={130}>
          <AreaChart data={trend}>
            <CartesianGrid strokeDasharray="3 3" stroke="rgba(0,0,0,0.05)"/>
            <XAxis dataKey="day" tick={{fontSize:10}} interval={4}/>
            <YAxis tick={{fontSize:10}} width={50}/>
            <Tooltip contentStyle={{fontSize:12}}/>
            <Area type="monotone" dataKey="flow" stroke={COLORS.teal} fill={COLORS.teal+"22"} strokeWidth={1.5} dot={false} name="Observed"/>
            <Line type="monotone" dataKey="normal" stroke={COLORS.blue} strokeDasharray="4 2" dot={false} name="Normal"/>
          </AreaChart>
        </ResponsiveContainer>
      </Card>
      <Card title="Seasonal analysis — Ganga basin">
        <ResponsiveContainer width="100%" height={130}>
          <AreaChart data={seasonal}>
            <CartesianGrid strokeDasharray="3 3" stroke="rgba(0,0,0,0.05)"/>
            <XAxis dataKey="month" tick={{fontSize:10}}/>
            <YAxis tick={{fontSize:10}} width={50}/>
            <Tooltip contentStyle={{fontSize:12}}/>
            <Area type="monotone" dataKey="flow" stroke={COLORS.teal} fill={COLORS.teal+"22"} strokeWidth={1.5} dot={false} name="2025"/>
            <Area type="monotone" dataKey="avg" stroke={COLORS.blue} fill={COLORS.blue+"11"} strokeWidth={1} dot={false} name="5yr avg" strokeDasharray="4 2"/>
          </AreaChart>
        </ResponsiveContainer>
      </Card>
    </div>
  );
}

function ExplainabilityPage() {
  return (
    <div>
      <Card title="SHAP feature importance" style={{marginBottom:12}}>
        <div style={{fontSize:12,color:"#888",marginBottom:14}}>Positive = pushes toward flood · Negative = reduces risk · Bar length = magnitude</div>
        {SHAP.map(f=>(
          <div key={f.name} style={{display:"flex",alignItems:"center",gap:10,marginBottom:10}}>
            <div style={{fontSize:12,color:"#888",width:190,textAlign:"right",flexShrink:0}}>{f.name}</div>
            <div style={{flex:1,height:8,background:"rgba(0,0,0,0.06)",borderRadius:4,overflow:"hidden"}}>
              <div style={{height:"100%",width:`${Math.abs(f.val)/0.45*100}%`,background:f.pos?COLORS.red:COLORS.teal,borderRadius:4}}/>
            </div>
            <div style={{fontSize:11,color:"#888",minWidth:36,textAlign:"right"}}>{f.val>0?"+":""}{f.val.toFixed(2)}</div>
          </div>
        ))}
      </Card>
      <Card title="Model transparency report">
        <table style={{width:"100%",fontSize:12,borderCollapse:"collapse"}}>
          {[["Model type","Ensemble (XGBoost 40% + LightGBM 35% + LSTM 25%)"],["Training samples","18,250 days (50 years)"],["Validation RMSE","47.3 m³/s"],["Nash-Sutcliffe Efficiency","0.923"],["Flood detection AUC-ROC","0.967"],["Feature count","34 engineered features"],["Last retrained","Today 03:00 UTC"]].map(([k,v])=>(
            <tr key={k} style={{borderBottom:"0.5px solid rgba(0,0,0,0.06)"}}>
              <td style={{padding:"7px 0",fontWeight:500}}>{k}</td>
              <td style={{padding:"7px 0",textAlign:"right",color:"#888"}}>{v}</td>
            </tr>
          ))}
        </table>
      </Card>
    </div>
  );
}

function ClimateIntelPage() {
  const years=Array.from({length:10},(_,i)=>({year:`${2015+i}`,events:Math.round(5+i*1.1+Math.random()*2)}));
  return (
    <div>
      <div style={{display:"grid",gridTemplateColumns:"repeat(4,1fr)",gap:10,marginBottom:16}}>
        <MetricCard label="Monsoon onset" value="Jun 8" sub="+4 days early"/>
        <MetricCard label="Seasonal rainfall" value="+22%" sub="above 30yr normal"/>
        <MetricCard label="Flood events YTD" value="14" sub="vs 9 last year" subColor={COLORS.red}/>
        <MetricCard label="Basin snow cover" value="68%" sub="melting accelerated"/>
      </div>
      <Card title="Flood frequency trend 2015–2024" style={{marginBottom:12}}>
        <ResponsiveContainer width="100%" height={120}>
          <BarChart data={years}>
            <CartesianGrid strokeDasharray="3 3" stroke="rgba(0,0,0,0.05)"/>
            <XAxis dataKey="year" tick={{fontSize:10}}/>
            <YAxis tick={{fontSize:10}} width={30}/>
            <Tooltip contentStyle={{fontSize:12}}/>
            <Bar dataKey="events" fill={COLORS.amber} radius={[4,4,0,0]} name="Flood events"/>
          </BarChart>
        </ResponsiveContainer>
      </Card>
      <Card title="Climate intelligence insights">
        {[
          {color:COLORS.red,bg:"rgba(226,75,74,0.08)",text:"Extreme event risk elevated: 2025 monsoon season 22% above normal. Model detects 3 potential flash flood windows in next 14 days."},
          {color:COLORS.amber,bg:"rgba(186,117,23,0.08)",text:"Snowmelt acceleration: Himalayan snowpack melting 18 days earlier than 1990s average. Adds 12% to base flow through August."},
          {color:COLORS.blue,bg:"rgba(55,138,221,0.08)",text:"Long-term trend: 10-year rolling mean of annual peak discharge increased 31% since 2010. High confidence attribution to intensified monsoon cycles."},
        ].map((item,i)=>(
          <div key={i} style={{padding:12,background:item.bg,borderRadius:8,fontSize:12,color:item.color,marginBottom:8,borderLeft:`3px solid ${item.color}`}}>
            {item.text}
          </div>
        ))}
      </Card>
    </div>
  );
}

export default function App() {
  const [tab, setTab] = useState(0);
  const [time, setTime] = useState(new Date().toLocaleTimeString());
  useEffect(()=>{const id=setInterval(()=>setTime(new Date().toLocaleTimeString()),1000);return()=>clearInterval(id);},[]);

  const pages = [<Dashboard/>,<PredictionPage/>,<AlertsPage/>,<AnalyticsPage/>,<ExplainabilityPage/>,<ClimateIntelPage/>];

  return (
    <div style={{minHeight:"100vh",background:"#f8f7f4",fontFamily:"-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif",color:"#222"}}>
      {/* Navbar */}
      <nav style={{borderBottom:"0.5px solid rgba(0,0,0,0.1)",padding:"0 24px",display:"flex",alignItems:"center",height:52,background:"#fff",position:"sticky",top:0,zIndex:100}}>
        <span style={{fontWeight:500,fontSize:15,display:"flex",alignItems:"center",gap:8,marginRight:28}}>
          <span style={{width:10,height:10,borderRadius:"50%",background:COLORS.teal,display:"inline-block"}}/>
          StreamFlow AI
        </span>
        <div style={{display:"flex",gap:2,flex:1,overflowX:"auto"}}>
          {TABS.map((t,i)=>(
            <button key={i} onClick={()=>setTab(i)} style={{
              fontSize:12,padding:"5px 12px",borderRadius:6,border:"none",cursor:"pointer",whiteSpace:"nowrap",
              color:tab===i?"#111":"#666",background:tab===i?"rgba(0,0,0,0.06)":"transparent",fontWeight:tab===i?500:400
            }}>{t}</button>
          ))}
        </div>
        <div style={{display:"flex",gap:10,alignItems:"center",flexShrink:0}}>
          <span style={{fontSize:11,color:"#888"}}>{time}</span>
          <span style={{fontSize:11,padding:"2px 8px",background:"rgba(226,75,74,0.1)",color:COLORS.red,borderRadius:20,display:"flex",alignItems:"center",gap:4}}>
            <span style={{width:6,height:6,borderRadius:"50%",background:COLORS.red,display:"inline-block",animation:"pulse 1.2s infinite"}}/>
            LIVE
          </span>
        </div>
      </nav>
      <main style={{maxWidth:960,margin:"0 auto",padding:"20px 24px"}}>
        {pages[tab]}
      </main>
      <style>{`@keyframes pulse{0%,100%{opacity:1}50%{opacity:.3}}`}</style>
    </div>
  );
}
