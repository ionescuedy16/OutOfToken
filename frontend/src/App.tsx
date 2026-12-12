import { Activity, AudioLines, BookOpen, CalendarRange, LayoutDashboard, Network, Radar, RotateCcw, Ticket, Waves } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { getFestival, request, send, updateStage } from "./api";
import { ArtistResearch, ImportHistory } from "./ArtistResearch";
import { DigitalTwin, Optimizer } from "./CrowdSimulation";
import type { Comparison, RunSimulation } from "./CrowdSimulation";
import { Copilot } from "./Copilot";
import type { Applied, ScheduleContext } from "./Copilot";
import type { FestivalConfiguration, HistoricalEvent, StageConfiguration } from "./contracts";
import type { ForecastArtist, ForecastComparison, ForecastDefaults } from "./forecastContracts";
import { count, pct, TicketForecast } from "./TicketForecast";
import type { ForecastInput } from "./TicketForecast";

const pages = [
  ["overview","Overview",LayoutDashboard],["artists","Artist Intelligence",AudioLines],["audience","Audience Graph",Network],
  ["ticket-forecast","Ticket Forecast",Ticket],["optimizer","Lineup Optimizer",CalendarRange],["simulation","Crowd Simulation",Waves],
  ["sources","Data Sources",BookOpen],
  ["copilot","AI Copilot",Radar],
] as const;
type Page = typeof pages[number][0];
const readPage = ():Page => pages.find(([id])=>id===location.hash.slice(1))?.[0]??"overview";
const errorText=(error:unknown)=>error instanceof Error?error.message:"The request could not be completed.";

function Stat({label,value,detail}:{label:string;value:string;detail:string}){
  return <article className="stat"><span>{label}</span><strong>{value}</strong><small>{detail}</small></article>;
}

function Overview({festival,result,simulation,input,loading,simulationError,onSim}:{festival:FestivalConfiguration;result:ForecastComparison|null;simulation:Comparison|null;input:ForecastInput;loading:boolean;simulationError:string;onSim:()=>void}){
  const scenario=result?.scenarios.find(item=>item.name===simulation?.lineup)??result?.scenarios[0];
  const metrics=simulation?.optimized.metrics;
  const n=(v:number|null|undefined)=>v==null?"—":count.format(v);
  return <div className="stack">
    <div className="hero"><div><p className="eyebrow">{input.market.location} · {input.market.country}</p><h1>{festival.name}</h1><p>Experience your festival before it happens.</p></div><div className="hero-date"><CalendarRange size={20}/><span>Festival dates</span><strong>{input.market.starts_on} → {input.market.ends_on}</strong></div></div>
    <div className="stats">
      <Stat label="Already sold" value={n(festival.tickets_sold.value)} detail={`${n(festival.ticket_inventory.value)} ticket inventory`}/>
      <Stat label="Forecast final sales" value={n(scenario?.base.estimated_total_ticket_sales)} detail={scenario?.name??"Awaiting forecast"}/>
      <Stat label="Incremental demand" value={n(scenario?.base.additional_lineup_demand)} detail="Above baseline demand"/>
      <Stat label="Evidence completeness" value={result?.diagnostics.mean_pair_feature_completeness==null?"—":pct.format(result.diagnostics.mean_pair_feature_completeness)} detail="Mean coverage across artist pairs"/>
    </div>
    <div className="overview-grid">
      {simulation?<DigitalTwin data={simulation} preview/>:<section className="panel preview-empty"><Waves/><h2>Simulation preview</h2><p>{loading?"Calculating the festival simulation.":simulationError||"Generate a schedule to populate the map."}</p>
        {input.lineups.some(lineup=>lineup.artist_ids.length)?<button disabled={loading} onClick={onSim}>Run simulation</button>:<a href="#ticket-forecast">Add artists to a lineup</a>}
      </section>}
      <div className="stack">
        <section className="panel"><div className="panel-head"><h2>Selected artists</h2><a href="#ticket-forecast">Edit lineup</a></div>
          {scenario?.artist_ids.length?<ul className="metric-list">{scenario.artist_ids.map(id=><li key={id}><b>{result?.affinity.artists.find(a=>a.id===id)?.name??id}</b></li>)}</ul>:<p className="muted">No forecast artist selection yet.</p>}
        </section>
        <section className="panel"><h2>Schedule metrics</h2><ul className="metric-list"><li>Peak simultaneous attendance <b>{n(metrics?.peak_simultaneous_attendance)}</b></li><li>Preferred performance visits <b>{n(metrics?.preferred_performances_attended)}</b></li><li>Modeled satisfaction <b>{metrics?pct.format(metrics.audience_satisfaction):"—"}</b></li></ul></section>
      </div>
    </div>
    <section className="panel"><div className="panel-head"><h2>Estimated attendee profile</h2><span className="pill">{n(scenario?.base.estimated_attendees)} attendees</span></div>
      {scenario?<div className="fields">{Object.entries(scenario.demographics.age_counts).map(([label,v])=><div className="age" key={label}><span>{label} · {n(v)}</span><meter min={0} max={Math.max(1,scenario.base.estimated_attendees)} value={v}/></div>)}</div>:<p className="muted">Attendee estimates will appear after a forecast.</p>}
    </section>
  </div>;
}

function Audience({result}:{result:ForecastComparison|null}){
  const [picked,setPicked]=useState(0);
  if(!result||!result.affinity.artists.length)return <p className="notice">Compare a populated lineup to see its affinity graph.</p>;
  const {artists,matrix}=result.affinity;
  const selected=artists[Math.min(picked,artists.length-1)];
  const points=artists.map((a,i)=>({id:a.id,x:360+235*Math.cos(-Math.PI/2+i*2*Math.PI/artists.length),y:190+125*Math.sin(-Math.PI/2+i*2*Math.PI/artists.length)}));
  return <div className="stack"><section className="panel"><h2>Artist affinity heatmap</h2><p className="muted">Similarity scores from 0 to 1. Confidence describes evidence quality. These scores represent modeled similarity.</p>
    <div className="table-scroll"><table className="affinity"><thead><tr><th>Artist</th>{artists.map(a=><th key={a.id} title={a.context??undefined}>{a.name}</th>)}</tr></thead><tbody>
      {matrix.map((row,i)=><tr key={artists[i].id}><th>{artists[i].name}<small>{artists[i].context}</small></th>{row.map((cell,j)=><td key={artists[j].id} title={`Evidence confidence ${pct.format(cell.confidence)}`} style={cell.score==null?undefined:{background:`rgba(102,95,238,${.16+.63*cell.score})`}}>{cell.score?.toFixed(2)??"N/A"}</td>)}</tr>)}
    </tbody></table></div></section>
    <section className="panel"><div className="panel-head"><h2>Affinity network</h2><label>Focus artist<select value={selected.id} onChange={e=>setPicked(artists.findIndex(a=>a.id===e.target.value))}>{artists.map(a=><option key={a.id} value={a.id}>{a.name} · {a.context}</option>)}</select></label></div>
      <svg viewBox="0 0 720 380" className="network" role="img" aria-label="Artist similarity network">
        {points.flatMap((p,i)=>points.slice(i+1).map((q,k)=>{
          const score=matrix[i][i+1+k].score;
          return score?<line key={p.id+q.id} x1={p.x} x2={q.x} y1={p.y} y2={q.y} stroke={p.id===selected.id||q.id===selected.id?"#51e5d6":"#675c9c"} strokeWidth={1+score*7} opacity={Math.max(.24,score)}/>:null;
        }))}
        {points.map((p,i)=><g key={p.id} onClick={()=>setPicked(i)} className="network-node"><circle cx={p.x} cy={p.y} r={18} fill={p.id===selected.id?"#62ebde":"#8374ec"}/><text x={p.x} y={p.y+39} textAnchor="middle" fill="#e1efff">{artists[i].name}</text></g>)}
      </svg>
    </section>
  </div>;
}

function StageSettings({stage,onSaved}:{stage:StageConfiguration;onSaved:(festival:FestivalConfiguration)=>void}){
  const [status,setStatus]=useState("");
  const [busy,setBusy]=useState(false);
  async function save(e:React.FormEvent<HTMLFormElement>){
    e.preventDefault();const f=new FormData(e.currentTarget);setBusy(true);setStatus("");
    try{onSaved(await updateStage(stage.id,{name:String(f.get("name")).trim(),capacity:Number(f.get("capacity")),map_x:Number(f.get("x")),map_y:Number(f.get("y"))}));setStatus("Stage saved.");}
    catch(e){setStatus(errorText(e));}finally{setBusy(false);}
  }
  return <form className="inset" onSubmit={save}><fieldset disabled={busy} className="stack">
    <b>{stage.name}</b><label>Stage name<input name="name" defaultValue={stage.name} required maxLength={80}/></label>
    <div className="fields"><label>Capacity<input type="number" name="capacity" defaultValue={stage.capacity.value??0} min={0} required/></label>
    <label>Map X<input type="number" name="x" defaultValue={stage.map_x.value??0} min={0} max={1} step="any" required/></label>
    <label>Map Y<input type="number" name="y" defaultValue={stage.map_y.value??0} min={0} max={1} step="any" required/></label></div>
    <div><button type="submit">{busy?"Saving…":"Save stage"}</button></div>{status&&<span role="status">{status}</span>}
  </fieldset></form>;
}

function Sources({festival,onSaved}:{festival:FestivalConfiguration;onSaved:(festival:FestivalConfiguration)=>void}){
  const [events,setEvents]=useState<HistoricalEvent[]|null>(null);
  const [error,setError]=useState("");
  function refresh(){setError("");return request<HistoricalEvent[]>("/api/historical-events").then(setEvents).catch(e=>setError(errorText(e)));}
  useEffect(()=>{void refresh();},[]);
  const providers=[
    ["MusicBrainz","Identity and identifiers","https://musicbrainz.org/doc/MusicBrainz_API"],["Last.fm","Platform listeners and tags · configured access","https://www.last.fm/api"],["Ticketmaster","Venue and event listings · configured access","https://developer.ticketmaster.com/products-and-docs/apis/discovery-api/v2/"]
  ];
  return <div className="stack"><section className="panel"><h2>Evidence and provenance</h2><ul className="metric-list">{providers.map(([name,detail,url])=><li key={name}><a href={url} target="_blank" rel="noreferrer">{name}</a><span>{detail}</span></li>)}</ul>
    <div className="pill-row">{["VERIFIED","USER_PROVIDED","ESTIMATED","DEMO","UNAVAILABLE"].map(s=><span className="pill" key={s}>{s}</span>)}</div>
    {festival.assumptions.map(a=><p className="muted" key={a}>{a}</p>)}</section>
    <ImportHistory onImported={refresh}/>
    <section className="panel"><div className="panel-head"><h2>Historical events</h2><button onClick={()=>void refresh()}>Refresh events</button></div>
      {error?<p role="alert">{error}</p>:events===null?<p role="status">Loading events.</p>:events.length?<ul className="metric-list">{events.map(event=><li key={event.id}><b>{event.name}</b><span>{event.starts_at.slice(0,10)} · {event.location??"Location unavailable"} {event.sources.find(s=>s.url)?.url&&<a href={event.sources.find(s=>s.url)?.url??undefined}>Source</a>}</span></li>)}</ul>:<p className="muted">No historical events imported.</p>}
    </section>
    <section className="panel"><h2>Venue configuration</h2><div className="fields">{festival.stages.map(stage=><StageSettings key={stage.id} stage={stage} onSaved={onSaved}/>)}</div></section>
  </div>;
}

export function App(){
  const [page,setPage]=useState<Page>(readPage);
  const [festival,setFestival]=useState<FestivalConfiguration|null>(null);
  const [defaults,setDefaults]=useState<ForecastDefaults|null>(null);
  const [input,setInput]=useState<ForecastInput|null>(null);
  const [used,setUsed]=useState<ForecastInput|null>(null);
  const [result,setResult]=useState<ForecastComparison|null>(null);
  const [simulation,setSimulation]=useState<Comparison|null>(null);
  const [scheduleContext,setScheduleContext]=useState<ScheduleContext|undefined>();
  const [artists,setArtists]=useState<ForecastArtist[]>([]);
  const [busy,setBusy]=useState(false);
  const [simBusy,setSimBusy]=useState(false);
  const [resetting,setResetting]=useState(false);
  const [creating,setCreating]=useState(false);
  const [festivalName,setFestivalName]=useState("");
  const [error,setError]=useState("");
  const [simError,setSimError]=useState("");
  const [loadError,setLoadError]=useState("");
  const [draftKey,setDraftKey]=useState(0);
  const [attempt,setAttempt]=useState(0);
  const simulationRequest=useRef<AbortController|null>(null);

  useEffect(()=>{const listener=()=>setPage(readPage());window.addEventListener("hashchange",listener);return()=>window.removeEventListener("hashchange",listener);},[]);
  useEffect(()=>{
    const c=new AbortController();setLoadError("");
    Promise.all([getFestival(c.signal),request<ForecastDefaults>("/api/forecast/defaults",{signal:c.signal})]).then(([venue,d])=>{
      if(c.signal.aborted)return;
      setFestival(venue);setDefaults(d);
      const initial={market:d.market,lineups:d.lineups,settings:d.settings};
      setInput(initial);void compare(initial,venue,c.signal);
    }).catch(e=>{if(!c.signal.aborted)setLoadError(errorText(e));});
    return ()=>{c.abort();simulationRequest.current?.abort();};
  },[attempt]);

  function stopSimulation(){
    simulationRequest.current?.abort();setSimBusy(false);setSimulation(null);setScheduleContext(undefined);setSimError("");
  }
  async function runSimulation(forecast:ForecastInput,index:number,crowd:{agent_count:number;seed:number},plan?:unknown){
    simulationRequest.current?.abort();
    const c=new AbortController();simulationRequest.current=c;
    setSimBusy(true);setSimError("");setSimulation(null);setScheduleContext(undefined);
    try{const data=await send<Comparison>("/api/simulation/compare",{forecast,lineup_index:index,crowd,plan},"POST",c.signal);
      if(!c.signal.aborted){setSimulation(data);setScheduleContext({lineup_index:index,crowd,plan});}
    }catch(e){if(!c.signal.aborted)setSimError(errorText(e));}
    finally{if(!c.signal.aborted)setSimBusy(false);}
  }
  function defaultSimulation(value:ForecastInput){
    const first=value.lineups.findIndex(l=>l.artist_ids.length);
    if(first>=0)void runSimulation(value,first,{agent_count:2000,seed:42});
  }
  async function compare(value:ForecastInput,venue:FestivalConfiguration,signal?:AbortSignal){
    stopSimulation();setBusy(true);setError("");setResult(null);setUsed(null);
    try{const data=await send<ForecastComparison>("/api/forecast/compare",value,"POST",signal);
      if(signal?.aborted)return;
      setFestival(venue);setUsed(value);setResult(data);defaultSimulation(value);
    }catch(e){if(!signal?.aborted)setError(errorText(e));}
    finally{if(!signal?.aborted)setBusy(false);}
  }
  async function runForecast(value:ForecastInput,sold:number,inventory:number){
    if(!festival||sold>inventory||sold>value.market.population){setError("Sold tickets must fit within inventory and the modeled market population.");return;}
    setBusy(true);setError("");
    try{
      const changed=sold!==festival.tickets_sold.value||inventory!==festival.ticket_inventory.value;
      const venue=changed?await send<FestivalConfiguration>("/api/festival/tickets",{tickets_sold:sold,ticket_inventory:inventory},"PUT"):festival;
      setFestival(venue);await compare(value,venue);
    }catch(e){setError(errorText(e));setBusy(false);}
  }
  async function reset(name?:string){
    if(!defaults)return;
    setResetting(true);setLoadError("");
    try{
      const venue=name===undefined?await send<FestivalConfiguration>("/api/festival/reset-demo"):
        await send<FestivalConfiguration>("/api/festival/demo",{name});
      setCreating(false);
      const initial={market:defaults.market,lineups:defaults.lineups,settings:defaults.settings};
      setFestival(venue);setInput(initial);setArtists([]);setDraftKey(v=>v+1);location.hash="overview";
      await compare(initial,venue);
    }catch(e){setLoadError(errorText(e));}finally{setResetting(false);}
  }
  const active=pages.find(([id])=>id===page)!;
  const PageIcon=active[2];
  const onOptimize:RunSimulation=(i,crowd,plan)=>{if(used)void runSimulation(used,i,crowd,plan);};
  function applyCopilot(result:Applied){
    setInput(current=>current&&({...current,lineups:current.lineups.map((row,index)=>
      index===result.lineup_index?{...row,artist_ids:result.artist_ids}:row)}));
    setArtists(current=>[...new Map([...current,...result.artists].map(a=>[a.id,a])).values()]);
    location.hash="ticket-forecast";
  }
  return <div className="shell">
    <aside><a className="brand" href="#overview"><span className="brandmark"><AudioLines size={22}/></span>CROWDOS</a>
      <div className="workspace"><span className="workspace-icon"><Activity size={17}/></span><div><b>OutOfToken</b><small>Festival workspace</small></div></div>
      <nav aria-label="Workspace">{pages.map(([id,label,Icon])=><a href={`#${id}`} aria-current={page===id?"page":undefined} key={id}><Icon size={17}/><span>{label}</span></a>)}</nav>
    </aside>
    <div className="workspace-main"><header><div className="breadcrumb">Workspace <span>/</span> <b>{active[1]}</b></div><div className="toolbar"><a href="#copilot">Open Copilot</a><span className="pill">{festival?.configuration_status??"CONNECTING"}</span><button disabled={!defaults||resetting||busy} onClick={()=>void reset()}><RotateCcw size={14}/>{resetting?"Resetting…":"Reset demo"}</button></div></header>
      <main>
        {page==="overview"&&festival&&<div className="toolbar mb-3">
          <button type="button" disabled={busy||resetting} onClick={()=>setCreating(v=>!v)}>{creating?"Close festival setup":"Create demo festival"}</button>
        </div>}
        {page==="overview"&&creating&&festival&&<form className="panel stack mb-3" onSubmit={e=>{e.preventDefault();if(festivalName.trim())void reset(festivalName.trim());}}>
          <label>Festival name<input required maxLength={100} value={festivalName} onChange={e=>setFestivalName(e.target.value)}/></label>
          <p className="muted">Start this workspace with the demo inventory and stage layout. This replaces the current festival settings.</p>
          <div><button className="primary" type="submit" disabled={!festivalName.trim()||resetting||busy}>Create festival</button></div>
        </form>}
        {page!=="overview"&&<div className="page-title"><PageIcon/><h1>{active[1]}</h1></div>}
        {loadError&&<p role="alert" className="notice">{loadError} <button onClick={()=>setAttempt(a=>a+1)}>Retry connection</button></p>}
        {(!festival||!input||!defaults)&&!loadError&&<p role="status" className="panel">Loading festival workspace…</p>}
        {festival&&input&&defaults&&<>
          {page==="overview"&&<>{error&&<p role="alert" className="notice">{error}</p>}<Overview festival={festival} input={used??input} result={result} simulation={simulation} loading={busy||simBusy} simulationError={simError} onSim={()=>used?defaultSimulation(used):void compare(input,festival)}/></>}
          <div hidden={page!=="artists"}><ArtistResearch key={draftKey} festivalCountry={input.market.country}
              impactContext={input.lineups[0]?{market:input.market,settings:input.settings,lineup:input.lineups[0]}:null}
              onCompareLineup={ids=>{setInput(current=>current&&({...current,lineups:[current.lineups[0],{...(current.lineups[1]??current.lineups[0]),name:`${current.lineups[0].name} + artist`,artist_ids:ids},...current.lineups.slice(2)]}));location.hash="ticket-forecast";}}
              onForecastArtist={a=>setArtists(current=>[...current.filter(c=>c.id!==a.id),a])}/></div>
          {page==="audience"&&<Audience result={result}/>}
          <div hidden={page!=="ticket-forecast"}>
            {result&&input!==used&&<p className="notice">Results reflect the last comparison. Run the forecast to apply draft changes.</p>}
            <TicketForecast key={draftKey} input={input} defaults={defaults} festival={festival} artists={artists} onChange={setInput} onRun={(v,s,i)=>void runForecast(v,s,i)} busy={busy||resetting} result={result} error={error}/>
          </div>
          {page==="optimizer"&&(used&&used.lineups.some(l=>l.artist_ids.length)?<Optimizer input={used} data={simulation} onRun={onOptimize} busy={simBusy} error={simError}/>:<p className="notice"><a href="#ticket-forecast">Compare a populated lineup</a> to generate its schedule.</p>)}
          {page==="simulation"&&(simulation?<DigitalTwin data={simulation}/>:<p className="notice" role="status">{simBusy?"Simulation is running.":simError||"Generate a schedule to start playback."} <a href="#optimizer">Open Lineup Optimizer</a></p>)}
          {page==="sources"&&<Sources key={draftKey} festival={festival} onSaved={v=>{setFestival(v);stopSimulation();if(used)defaultSimulation(used);}}/>}
          {page==="copilot"&&<Copilot key={draftKey} forecast={input} schedule={input===used?scheduleContext:undefined}
            candidateIds={artists.map(a=>a.id).slice(0,16)} onApply={applyCopilot} venueBusy={resetting||busy}/>}
        </>}
      </main>
    </div>
  </div>;
}
