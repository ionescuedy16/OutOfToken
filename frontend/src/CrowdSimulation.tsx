import { useEffect, useMemo, useReducer, useState } from "react";
import { initialPlayback, playback } from "./playback";
import type { FormEvent } from "react";
import { count } from "./TicketForecast";
import type { ForecastInput } from "./TicketForecast";
import { VenueMap3D } from "./VenueMap3D";

export interface Zone {
  id: string;
  name: string;
  kind: "stage" | "entrance" | "food" | "rest" | "toilets";
  x: number;
  y: number;
  modeled_capacity: number;
}

interface Walkway { start_zone: string; end_zone: string; meters: number }

interface Slot {
  performance_id: string;
  day: number;
  stage_id: string;
  artist_name: string;
  start_minute: number;
  end_minute: number;
  fixed: boolean;
}

export interface CrowdFrame {
  day: number;
  minute: number;
  zone_population: Record<string, number>;
  on_paths: number;
  waiting_to_arrive: number;
  departed: number;
  onsite: number;
  active_performances: Record<string, string>;
  stage_capacity_excess: Record<string, number>;
  points: { id: number; x: number; y: number; destination: string; moving: boolean }[];
}

interface Metrics {
  daily: { day: number; date: string; attendance: number; peak_simultaneous_attendance: number }[];
  peak_simultaneous_attendance: number;
  preferred_performances_attended: number;
  audience_satisfaction: number;
  mean_walking_minutes: number;
  stage_utilization: Record<string, number | null>;
  stage_peak_population: Record<string, number>;
  stage_capacity_pressure_person_minutes: number;
}

interface Simulation {
  schedule: Slot[];
  score: { objective_cost: number; affinity_conflict: number };
  metrics: Metrics;
  frames: CrowdFrame[];
}

export interface Comparison {
  lineup: string;
  status: string;
  estimated_total_ticket_sales: number;
  estimated_unique_attendees: number;
  zones: Zone[];
  paths: Walkway[];
  original: Simulation;
  optimized: Simulation;
}


const decimal = new Intl.NumberFormat("en", {maximumFractionDigits:2});
const clock = (minute:number) => `${String(Math.floor(minute/60)%24).padStart(2,"0")}:${String(Math.floor(minute%60)).padStart(2,"0")}${minute>=1440?" +1d":""}`;
export type RunSimulation = (index:number, crowd:{agent_count:number;seed:number}, plan?:unknown) => void;

export function DigitalTwin({ data, preview=false }: {data:Comparison;preview?:boolean}) {
  const [{mode,day,playing,position,speed,heat},dispatch]=useReducer(playback,initialPlayback);
  const frames=useMemo(()=>data[mode].frames.filter(f=>f.day===day),[data,mode,day]);
  const start=frames[0]?.minute??0,last=frames.at(-1)?.minute??start;
  const previewFrame=preview?frames.reduce<CrowdFrame|undefined>((best, frame)=>
    Object.keys(frame.active_performances).length&&(!best||frame.onsite>best.onsite)?frame:best,undefined):undefined;
  const minute=Math.min(last,position??previewFrame?.minute??start);
  const frame=frames.findLast(f=>f.minute<=minute);
  useEffect(()=>{
    if(!playing)return;
    let id=0, previous=0;
    const tick=(time:number)=>{
      if(previous)dispatch({type:"tick",elapsed:time-previous,start,end:last});
      previous=time;id=requestAnimationFrame(tick);
    };
    id=requestAnimationFrame(tick);
    return ()=>cancelAnimationFrame(id);
  },[playing,start,last]);
  const daily=data[mode].metrics.daily.find(d=>d.day===day);
  return <section className="panel twin"><div className="panel-head"><h2>{preview?"Simulation preview":"Festival digital twin"}</h2><span className="clock">{clock(minute)}</span></div>
    {!preview&&<p className="muted">Illustrative crowd model · {data.lineup} · {data.status}</p>}
    <VenueMap3D data={data} frames={frames} minute={minute} heat={heat} mode={mode} preview={preview}/>
    {frame&&<div className="twin-stats"><span><strong>{count.format(frame.onsite)}</strong> on site</span><span><strong>{count.format(frame.on_paths)}</strong> walking</span><span><strong>{count.format(daily?.attendance??0)}</strong> daily attendance</span></div>}
    {!preview&&<><div className="toolbar">
      <button className="primary" onClick={()=>dispatch({type:"toggle",start,end:last})}>{playing?"Pause":"Play"}</button>
      <button onClick={()=>dispatch({type:"seek",minute:start})}>Restart</button>
      <label>Schedule<select value={mode} onChange={e=>dispatch({type:"mode",mode:e.target.value as typeof mode})}><option value="original">Original</option><option value="optimized">Optimized</option></select></label>
      <label>Day<select value={day} onChange={e=>dispatch({type:"day",day:+e.target.value})}>{data[mode].metrics.daily.map(d=><option key={d.day} value={d.day}>{d.date}</option>)}</select></label>
      <label>Speed<select value={speed} onChange={e=>dispatch({type:"speed",speed:+e.target.value})}>{[.5,1,2,4].map(v=><option key={v} value={v}>{v}×</option>)}</select></label>
      <label className="check"><input type="checkbox" checked={heat} onChange={e=>dispatch({type:"heat",heat:e.target.checked})}/>Heatmap</label>
    </div><label>Timeline<input type="range" min={start} max={last} step="any" value={minute} onChange={e=>dispatch({type:"seek",minute:+e.target.value})}/></label>
    {frame&&<div className="fields">{data.zones.map(z=><div className="inset" key={z.id}><b>{z.name}</b><p>{count.format(frame.zone_population[z.id]??0)} people · {count.format(z.modeled_capacity)} nominal capacity</p></div>)}</div>}</>}
  </section>;
}

export function Optimizer({ data, input, onRun, busy,error }: {data:Comparison|null;input:ForecastInput;onRun:RunSimulation;busy:boolean;error:string}) {
  const [mode,setMode]=useState<"original"|"optimized">("optimized");
  const [day,setDay]=useState(1);
  const [picked,setPicked]=useState<string|null>(null);
  const variant=data?.[mode], days=variant?.metrics.daily??[];
  const activeDay=days.some(d=>d.day===day)?day:1;
  const slots=variant?.schedule.filter(s=>s.day===activeDay)??[];
  const comparedSlots=data?[...data.original.schedule,...data.optimized.schedule].filter(s=>s.day===activeDay):[];
  const first=comparedSlots.length?Math.floor(Math.min(...comparedSlots.map(s=>s.start_minute))/60)*60:900;
  const last=comparedSlots.length?Math.ceil(Math.max(...comparedSlots.map(s=>s.end_minute))/60)*60:1320;
  const ticks=Array.from({length:Math.max(1,(last-first)/60)+1},(_,i)=>first+60*i);
  const chosen=slots.find(s=>s.performance_id===picked);
  const dayCount=Math.min(7,1+Math.round((Date.parse(input.market.ends_on)-Date.parse(input.market.starts_on))/86400000));
  function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();const f=new FormData(e.currentTarget);
    const idx=Number(f.get("lineup")),duration=Number(f.get("duration"));
    const minutes=(value:FormDataEntryValue|null)=>{const [h,m]=String(value).split(":").map(Number);return h*60+m;};
    onRun(idx,{agent_count:Number(f.get("agents")),seed:Number(f.get("seed"))},{
      day_count:dayCount,operating_hours:Array.from({length:dayCount},(_,i)=>({day:i+1,start_minute:minutes(f.get("open")),end_minute:minutes(f.get("close"))})),
      performances:input.lineups[idx].artist_ids.map(id=>({id,artist_id:id,duration_minutes:duration})),
    });
  }
  return <div className="stack"><form className="panel" onSubmit={submit}><fieldset disabled={busy} className="stack">
    <div className="panel-head"><h2>Schedule inputs</h2><button className="primary" type="submit">{busy?"Optimizing…":"Regenerate schedule"}</button></div>
    <div className="fields"><label>Lineup<select name="lineup" required>{input.lineups.map((l,i)=>l.artist_ids.length?<option value={i} key={l.name}>{l.name}</option>:null)}</select></label>
    <label>Seed<input name="seed" type="number" defaultValue={42} min={0} max={4294967295} required/></label>
    <label>Representative agents<input name="agents" type="number" defaultValue={2000} min={1000} max={5000} required/></label>
    <label>Opens<input name="open" type="time" defaultValue="15:00" required/></label>
    <label>Closes<input name="close" type="time" defaultValue="22:00" required/></label>
    <label>Set length (minutes)<input name="duration" type="number" min={1} max={240} defaultValue={50} required/></label></div>
  </fieldset></form>
  {error&&<p role="alert" className="notice">{error}</p>}
  {data&&<><section className="panel"><div className="panel-head"><h2>Stage timetable · {data.lineup}</h2>
    <div className="toolbar"><select value={mode} aria-label="Timetable schedule" onChange={e=>{setMode(e.target.value as typeof mode);setPicked(null);}}><option value="original">Original</option><option value="optimized">Optimized</option></select>
    <select value={activeDay} aria-label="Timetable day" onChange={e=>{setDay(+e.target.value);setPicked(null);}}>{days.map(d=><option key={d.day} value={d.day}>{d.date}</option>)}</select></div></div>
    <div className="table-scroll"><div className="timetable"><div className="timeline-row"><b>Stage</b><div className="ticks">{ticks.map(t=><span key={t}>{clock(t)}</span>)}</div></div>
    {data.zones.filter(z=>z.kind==="stage").map(z=><div className="timeline-row" key={z.id}><b>{z.name}</b><div className="track">
      {slots.filter(s=>s.stage_id===z.id).map(s=><button type="button" className={picked===s.performance_id?"set selected":"set"} key={s.performance_id} title={s.artist_name}
        style={{left:`${(s.start_minute-first)/(last-first)*100}%`,width:`${(s.end_minute-s.start_minute)/(last-first)*100}%`}} onClick={()=>setPicked(s.performance_id)}>{s.artist_name}</button>)}
    </div></div>)}</div></div>
    {!slots.length&&<p className="muted">No performances on this day.</p>}
    {chosen&&<p className="inset">{chosen.artist_name} · {clock(chosen.start_minute)}–{clock(chosen.end_minute)}{chosen.fixed?" · Fixed":""}</p>}
  </section><section className="panel"><h2>Calculated schedule differences</h2><table><thead><tr><th>Metric</th><th>Original</th><th>Optimized</th><th>Change</th></tr></thead><tbody>
    {([
      ["Objective cost",data.original.score.objective_cost,data.optimized.score.objective_cost,decimal],
      ["Affinity conflict",data.original.score.affinity_conflict,data.optimized.score.affinity_conflict,decimal],
      ["Preferred performance visits",data.original.metrics.preferred_performances_attended,data.optimized.metrics.preferred_performances_attended,count],
      ["Modeled satisfaction (%)",data.original.metrics.audience_satisfaction*100,data.optimized.metrics.audience_satisfaction*100,decimal],
      ["Walking minutes per attendee",data.original.metrics.mean_walking_minutes,data.optimized.metrics.mean_walking_minutes,decimal],
      ["Capacity pressure (person-minutes)",data.original.metrics.stage_capacity_pressure_person_minutes,data.optimized.metrics.stage_capacity_pressure_person_minutes,count],
    ] as const).map(([label,a,b,f])=><tr key={label}><th>{label}</th><td>{f.format(a)}</td><td>{f.format(b)}</td><td>{b>a?"+":""}{f.format(b-a)}</td></tr>)}</tbody></table></section></>}
  </div>;
}
