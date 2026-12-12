import { useEffect, useMemo, useReducer, useRef } from "react";
import { initialPlayback, playback } from "./playback";
import { count } from "./TicketForecast";

interface Zone {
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

interface CrowdFrame {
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


const clock = (minute:number) => `${String(Math.floor(minute/60)%24).padStart(2,"0")}:${String(Math.floor(minute%60)).padStart(2,"0")}${minute>=1440?" +1d":""}`;

function CanvasMap({ data, frames, minute, heat, mode }: {data:Comparison; frames:CrowdFrame[]; minute:number;heat:boolean;mode:"original"|"optimized"}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(()=>{
    const canvas=ref.current, ctx=canvas?.getContext("2d");
    if(!canvas||!ctx||!frames.length)return;
    const W=canvas.width,H=canvas.height;
    const index=Math.max(0,frames.findLastIndex(f=>f.minute<=minute));
    const a=frames[index], b=frames[Math.min(index+1,frames.length-1)];
    const mix=b.minute===a.minute?0:Math.min(1,(minute-a.minute)/(b.minute-a.minute));
    const project=(x:number,y:number)=>[125+660*x+100*(1-y),85+400*y+32*x] as const;
    const zones=new Map(data.zones.map(z=>[z.id,z]));
    const artists=new Map(data[mode].schedule.map(s=>[s.performance_id,s.artist_name]));
    const next=new Map(b.points.map(p=>[p.id,p]));
    ctx.fillStyle="#ede9e0";ctx.fillRect(0,0,W,H);
    ctx.strokeStyle="#d6d0c3";ctx.lineWidth=1;
    for(let i=0;i<=12;i++){
      const n=i/12;
      for(const line of [[project(0,n),project(1,n)],[project(n,0),project(n,1)]]){
        ctx.beginPath();ctx.moveTo(...line[0]);ctx.lineTo(...line[1]);ctx.stroke();
      }
    }
    for(const path of data.paths){
      const start=zones.get(path.start_zone),end=zones.get(path.end_zone);
      if(!start||!end)continue;
      ctx.strokeStyle="#8b8579";ctx.lineWidth=5;ctx.beginPath();ctx.moveTo(...project(start.x,start.y));ctx.lineTo(...project(end.x,end.y));ctx.stroke();
    }
    for(const zone of data.zones){
      const [x,y]=project(zone.x,zone.y);const pop=a.zone_population[zone.id]??0;
      const ratio=zone.modeled_capacity?pop/zone.modeled_capacity:0;
      if(heat && pop>0){
        const radius=30+Math.min(88,Math.sqrt(pop)*.6);
        const glow=ctx.createRadialGradient(x,y,0,x,y,radius);
        glow.addColorStop(0,ratio>1?"rgba(194,59,38,0.45)":"rgba(31,74,66,0.38)");glow.addColorStop(1,"rgba(31,74,66,0)");
        ctx.fillStyle=glow;ctx.fillRect(x-radius,y-radius,2*radius,2*radius);
      }
    }
    ctx.fillStyle="#1f4a42";
    const onEdge = (p:{x:number;y:number}, q:{x:number;y:number}, s:Zone, t:Zone) => {
      const dx=t.x-s.x,dy=t.y-s.y,len=dx*dx+dy*dy;
      if(len<1e-10)return false;
      return [p,q].every(v=>{
        const f=((v.x-s.x)*dx+(v.y-s.y)*dy)/len;
        return f>=-.001&&f<=1.001&&Math.hypot(s.x+f*dx-v.x,s.y+f*dy-v.y)<.001;
      });
    };
    for(const p of a.points){
      const q=next.get(p.id);
      const sameEdge=q&&(p.moving||q.moving)&&data.paths.some(edge=>{
        const s=zones.get(edge.start_zone),t=zones.get(edge.end_zone);
        return s&&t&&onEdge(p,q,s,t);
      });
      const [x,y]=project(q&&sameEdge?p.x+(q.x-p.x)*mix:p.x,q&&sameEdge?p.y+(q.y-p.y)*mix:p.y);
      ctx.beginPath();ctx.arc(x,y,p.moving?3:2,0,Math.PI*2);ctx.fill();
    }
    for(const z of [...data.zones].sort((a,b)=>a.y-b.y)){
      const [x,y]=project(z.x,z.y);const live=artists.get(a.active_performances[z.id]);const stage=z.kind==="stage";
      const pop=a.zone_population[z.id]??0;const ratio=z.modeled_capacity?pop/z.modeled_capacity:0;
      if(stage){
        ctx.fillStyle="#242420";ctx.fillRect(x-25,y-22,50,24);
        ctx.fillStyle="#3a3934";ctx.beginPath();ctx.moveTo(x-25,y-22);ctx.lineTo(x-13,y-36);ctx.lineTo(x+37,y-36);ctx.lineTo(x+25,y-22);ctx.closePath();ctx.fill();
        ctx.strokeStyle=live?"#c23b26":"#6b6860";ctx.lineWidth=2;ctx.strokeRect(x-25,y-22,50,24);
        ctx.fillStyle="#d4cec0";ctx.fillRect(x-25,y+7,50,4);
        ctx.fillStyle=ratio>1?"#c23b26":"#1f4a42";ctx.fillRect(x-25,y+7,50*Math.min(1,ratio),4);
      }else{
        ctx.fillStyle="#ffffff";ctx.fillRect(x-10,y-10,20,20);
        ctx.strokeStyle="#4e4c46";ctx.lineWidth=1.5;ctx.strokeRect(x-10,y-10,20,20);
      }
      ctx.textAlign="center";ctx.font="700 14px 'Segoe UI', system-ui";ctx.fillStyle="#161614";ctx.fillText(z.name,x,y+30);
      ctx.font="600 12.5px 'Segoe UI', system-ui";ctx.fillStyle=live?"#c23b26":"#4e4c46";ctx.fillText(live??count.format(pop),x,y+48,175);
    }
  },[data,frames,minute,heat,mode]);
  return <canvas ref={ref} width={1000} height={590} className="venue-map" role="img" aria-label="Festival digital twin with live artist names and sampled backend agent positions"/>;
}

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
    <CanvasMap data={data} frames={frames} minute={minute} heat={heat} mode={mode}/>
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
