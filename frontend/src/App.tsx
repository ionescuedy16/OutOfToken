import { useEffect, useRef, useState } from "react";
import { createStage, deleteStage, getFestival, request, send, updateStage } from "./api";
import { ArtistResearch, ImportHistory } from "./ArtistResearch";
import { DigitalTwin } from "./CrowdSimulation";
import type { Comparison } from "./CrowdSimulation";
import { Copilot } from "./Copilot";
import type { Applied, ScheduleContext } from "./Copilot";
import type { FestivalConfiguration, HistoricalEvent, StageConfiguration } from "./contracts";
import type { ForecastArtist, ForecastComparison, ForecastDefaults } from "./forecastContracts";
import { count, pct, TicketForecast } from "./TicketForecast";
import type { ForecastInput } from "./TicketForecast";
import { ParetoOptimizer } from "./ParetoOptimizer";
import { ResearchLab } from "./ResearchLab";

const pages = [
  ["overview", "Overview"],
  ["artists", "Artists"],
  ["optimizer", "Lineup Optimizer"],
  ["audience", "Audience Graph"],
  ["ticket-forecast", "Ticket Forecast"],
  ["simulation", "Crowd Simulation"],
  ["sources", "Data Sources"],
  ["copilot", "Schedule Copilot"],
  ["lab", "Research Lab"],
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
  const n=(v:number|null|undefined)=>v==null?"Not set":count.format(v);
  const obs=(o:{value:number|null;status:string})=>o.status==="UNAVAILABLE"||o.value==null?"Not set":count.format(o.value);
  return <div className="stack">
    <div className="hero"><div><p className="eyebrow">{input.market.location} / {input.market.country}</p><h1>{festival.name}</h1><p>Festival schedule, attendance forecast, and stage capacity model.</p></div><div className="hero-date"><span>Festival dates</span><strong>{input.market.starts_on} to {input.market.ends_on}</strong></div></div>
    <div className="stats">
      <Stat label="Already sold" value={obs(festival.tickets_sold)} detail={festival.ticket_inventory.status==="UNAVAILABLE"?"Inventory not configured":`${obs(festival.ticket_inventory)} ticket inventory`}/>
      <Stat label="Forecast final sales" value={n(scenario?.base.estimated_total_ticket_sales)} detail={scenario?.name??"Run forecast to calculate"}/>
      <Stat label="Incremental demand" value={n(scenario?.base.additional_lineup_demand)} detail={scenario?"Above baseline demand":"No lineup forecast yet"}/>
      <Stat label="Evidence completeness" value={result?.diagnostics.mean_pair_feature_completeness==null?"N/A":pct.format(result.diagnostics.mean_pair_feature_completeness)} detail="Mean coverage across artist pairs"/>
    </div>
    <div className="overview-grid">
      {simulation?<DigitalTwin data={simulation} preview/>:<section className="preview-empty"><h2>Simulation preview</h2><p>{loading?"Calculating the festival simulation.":simulationError||"Run the optimization engine or a lineup forecast to populate the map."}</p>
        {input.lineups.some(lineup=>lineup.artist_ids.length)?<button disabled={loading} onClick={onSim}>Run simulation</button>:<a href="#artists">Add artists to start building your festival</a>}
      </section>}
      <div className="stack">
        <section className="panel"><div className="panel-head"><h2>Selected artists</h2><a href="#optimizer">Open optimizer</a></div>
          {scenario?.artist_ids.length?<ul className="metric-list">{scenario.artist_ids.map(id=><li key={id}><b>{result?.affinity.artists.find(a=>a.id===id)?.name??id}</b></li>)}</ul>:<p className="muted">Add artists to start building your festival.</p>}
        </section>
        <section className="panel"><h2>Schedule metrics</h2><ul className="metric-list"><li>Peak simultaneous attendance <b>{n(metrics?.peak_simultaneous_attendance)}</b></li><li>Preferred performance visits <b>{n(metrics?.preferred_performances_attended)}</b></li><li>Modeled satisfaction <b>{metrics?pct.format(metrics.audience_satisfaction):"N/A"}</b></li></ul></section>
      </div>
    </div>
    <section className="panel"><div className="panel-head"><h2>Estimated attendee profile</h2><span className="pill">{scenario?`${n(scenario.base.estimated_attendees)} attendees`:"No forecast"}</span></div>
      {scenario?<div className="fields">{Object.entries(scenario.demographics.age_counts).map(([label,v])=><div className="age" key={label}><span>{label} · {n(v)}</span><meter min={0} max={Math.max(1,scenario.base.estimated_attendees)} value={v}/></div>)}</div>:<p className="muted">No forecast data yet. Research artists and run a lineup comparison to generate modeled estimates.</p>}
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
      {matrix.map((row,i)=><tr key={artists[i].id}><th>{artists[i].name}<small>{artists[i].context}</small></th>{row.map((cell,j)=><td key={artists[j].id} title={`Evidence confidence ${pct.format(cell.confidence)}`} style={cell.score==null?undefined:{background:`rgba(31,74,66,${0.08+0.42*cell.score})`,color:cell.score>0.55?"#ffffff":"#161614"}}>{cell.score?.toFixed(2)??"N/A"}</td>)}</tr>)}
    </tbody></table></div></section>
    <section className="panel"><div className="panel-head"><h2>Affinity network</h2><label>Focus artist<select value={selected.id} onChange={e=>setPicked(artists.findIndex(a=>a.id===e.target.value))}>{artists.map(a=><option key={a.id} value={a.id}>{a.name} ({a.context})</option>)}</select></label></div>
      <svg viewBox="0 0 720 380" className="network" role="img" aria-label="Artist similarity network">
        {points.flatMap((p,i)=>points.slice(i+1).map((q,k)=>{
          const score=matrix[i][i+1+k].score;
          return score?<line key={p.id+q.id} x1={p.x} x2={q.x} y1={p.y} y2={q.y} stroke={p.id===selected.id||q.id===selected.id?"#c23b26":"#8a8478"} strokeWidth={1+score*6} opacity={Math.max(0.28,score)}/>:null;
        }))}
        {points.map((p,i)=><g key={p.id} onClick={()=>setPicked(i)} className="network-node"><circle cx={p.x} cy={p.y} r={16} fill={p.id===selected.id?"#c23b26":"#1f4a42"}/><text x={p.x} y={p.y+36} textAnchor="middle" fill="#161614">{artists[i].name}</text></g>)}
      </svg>
    </section>
  </div>;
}

function StageSettings({stage,canDelete,onSaved}:{stage:StageConfiguration;canDelete:boolean;onSaved:(festival:FestivalConfiguration)=>void}){
  const [status,setStatus]=useState("");
  const [busy,setBusy]=useState(false);
  async function save(e:React.FormEvent<HTMLFormElement>){
    e.preventDefault();const f=new FormData(e.currentTarget);setBusy(true);setStatus("");
    try{onSaved(await updateStage(stage.id,{name:String(f.get("name")).trim(),capacity:Number(f.get("capacity")),map_x:Number(f.get("x")),map_y:Number(f.get("y"))}));setStatus("Stage saved.");}
    catch(e){setStatus(errorText(e));}finally{setBusy(false);}
  }
  async function remove(){
    setBusy(true);setStatus("");
    try{onSaved(await deleteStage(stage.id));}
    catch(e){setStatus(errorText(e));setBusy(false);}
  }
  return <form className="inset" onSubmit={save}><fieldset disabled={busy} className="stack">
    <b>{stage.name}</b><label>Stage name<input name="name" defaultValue={stage.name} required maxLength={80}/></label>
    <div className="fields"><label>Capacity<input type="number" name="capacity" defaultValue={stage.capacity.value??0} min={0} required/></label>
    <label>Map X<input type="number" name="x" defaultValue={stage.map_x.value??0} min={0} max={1} step="any" required/></label>
    <label>Map Y<input type="number" name="y" defaultValue={stage.map_y.value??0} min={0} max={1} step="any" required/></label></div>
    <div style={{display:"flex",gap:"8px",alignItems:"center"}}>
      <button type="submit">{busy?"Saving...":"Save stage"}</button>
      {canDelete&&<button type="button" onClick={()=>void remove()}>Remove</button>}
    </div>
    {status&&<span role="status">{status}</span>}
  </fieldset></form>;
}

function AddStageForm({onSaved}:{onSaved:(festival:FestivalConfiguration)=>void}){
  const [name,setName]=useState("");
  const [capacity,setCapacity]=useState("15000");
  const [x,setX]=useState("0.5");
  const [y,setY]=useState("0.5");
  const [status,setStatus]=useState("");
  const [busy,setBusy]=useState(false);
  async function submit(e:React.FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(!name.trim())return;
    setBusy(true);setStatus("");
    try{
      onSaved(await createStage({name:name.trim(),capacity:Number(capacity),map_x:Number(x),map_y:Number(y)}));
      setName("");setStatus("Stage added.");
    }catch(e){setStatus(errorText(e));}finally{setBusy(false);}
  }
  return <form className="inset" onSubmit={submit}><fieldset disabled={busy} className="stack">
    <b>Add a new stage</b>
    <label>Stage name<input value={name} onChange={e=>setName(e.target.value)} placeholder="e.g. Secondary Stage, Electronic Tent" required maxLength={80}/></label>
    <div className="fields">
      <label>Capacity<input type="number" value={capacity} onChange={e=>setCapacity(e.target.value)} min={0} required/></label>
      <label>Map X<input type="number" value={x} onChange={e=>setX(e.target.value)} min={0} max={1} step="any" required/></label>
      <label>Map Y<input type="number" value={y} onChange={e=>setY(e.target.value)} min={0} max={1} step="any" required/></label>
    </div>
    <div><button type="submit" className="primary">{busy?"Adding...":"Add stage"}</button></div>
    {status&&<span role="status">{status}</span>}
  </fieldset></form>;
}

function VenueTicketsForm({festival,onSaved}:{festival:FestivalConfiguration;onSaved:(festival:FestivalConfiguration)=>void}){
  const [sold,setSold]=useState(String(festival.tickets_sold.value??0));
  const [inventory,setInventory]=useState(String(festival.ticket_inventory.value??0));
  const [status,setStatus]=useState("");
  const [busy,setBusy]=useState(false);
  async function submit(e:React.FormEvent<HTMLFormElement>){
    e.preventDefault();
    const soldNum = Number(sold), invNum = Number(inventory);
    if (soldNum > invNum) {
      setStatus("Tickets already sold cannot exceed maximum ticket inventory.");
      return;
    }
    setBusy(true);setStatus("");
    try{
      onSaved(await send<FestivalConfiguration>("/api/festival/tickets",{tickets_sold:soldNum,ticket_inventory:invNum},"PUT"));
      setStatus("Ticket inventory saved.");
    }catch(e){setStatus(errorText(e));}finally{setBusy(false);}
  }
  return <form className="inset" onSubmit={submit} style={{marginBottom:"14px"}}><fieldset disabled={busy} className="stack">
    <b>Festival ticket capacity</b>
    <div className="fields">
      <label>Tickets already sold<input type="number" value={sold} onChange={e=>setSold(e.target.value)} min={0} required/></label>
      <label>Maximum ticket inventory<input type="number" value={inventory} onChange={e=>setInventory(e.target.value)} min={0} required/></label>
    </div>
    <div><button type="submit">{busy?"Saving...":"Save ticket capacity"}</button></div>
    {status&&<span role="status">{status}</span>}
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
    <div className="pill-row">{["VERIFIED","USER_PROVIDED","ESTIMATED","UNAVAILABLE"].map(s=><span className="pill" key={s}>{s}</span>)}</div>
    {festival.assumptions.map(a=><p className="muted" key={a}>{a}</p>)}</section>
    <ImportHistory onImported={refresh}/>
    <section className="panel"><div className="panel-head"><h2>Historical events</h2><button onClick={()=>void refresh()}>Refresh events</button></div>
      {error?<p role="alert">{error}</p>:events===null?<p role="status">Loading events.</p>:events.length?<ul className="metric-list">{events.map(event=><li key={event.id}><b>{event.name}</b><span>{event.starts_at.slice(0,10)} · {event.location??"Location unavailable"} {event.sources.find(s=>s.url)?.url&&<a href={event.sources.find(s=>s.url)?.url??undefined} target="_blank" rel="noreferrer">Source</a>}</span></li>)}</ul>:<p className="muted">No historical events imported.</p>}
    </section>
    <section className="panel">
      <h2>Venue configuration</h2>
      <VenueTicketsForm festival={festival} onSaved={onSaved}/>
      <div className="fields">
        {festival.stages.map(stage=><StageSettings key={stage.id} stage={stage} canDelete={festival.stages.length>1} onSaved={onSaved}/>)}
        <AddStageForm onSaved={onSaved}/>
      </div>
    </section>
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
      setInput(initial);
      if(initial.lineups.some(l=>l.artist_ids.length)){void compare(initial,venue,c.signal);}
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
  async function createFestival(name:string){
    if(!defaults)return;
    setResetting(true);setLoadError("");
    try{
      const venue=await send<FestivalConfiguration>("/api/festival",{name});
      setCreating(false);setFestivalName("");
      const initial={market:defaults.market,lineups:defaults.lineups,settings:defaults.settings};
      stopSimulation();setResult(null);setUsed(null);setError("");
      setFestival(venue);setInput(initial);setArtists([]);setDraftKey(v=>v+1);location.hash="overview";
    }catch(e){setLoadError(errorText(e));}finally{setResetting(false);}
  }
  const active=pages.find(([id])=>id===page)!;
  function applyCopilot(result:Applied){
    setInput(current=>current&&({...current,lineups:current.lineups.map((row,index)=>
      index===result.lineup_index?{...row,artist_ids:result.artist_ids}:row)}));
    setArtists(current=>[...new Map([...current,...result.artists].map(a=>[a.id,a])).values()]);
    location.hash="ticket-forecast";
  }
  return <div className="shell">
    <header className="topbar">
      <div className="topbar-left">
        <a className="brand" href="#overview">CROWDOS</a>
        <span className="workspace-tag">{festival?.name ?? "Festival workspace"}</span>
      </div>
      <div className="topbar-right" style={{display:"flex",gap:"10px",alignItems:"center"}}>
        <a href={page==="lab"?"#overview":"#lab"} className="pill" style={{textDecoration:"none"}}>
          {page==="lab"?"Back to CROWDOS":"Open Research Lab"}
        </a>
        <span className="status-label">{festival?.configuration_status === "UNAVAILABLE" ? "UNCONFIGURED" : (festival?.configuration_status ?? "CONNECTING")}</span>
      </div>
    </header>
    {page==="lab"?<ResearchLab/>:<>
    <nav className="subnav" aria-label="Workspace">
      {pages.filter(([id])=>id!=="lab").map(([id, label]) => (
        <a href={`#${id}`} aria-current={page === id ? "page" : undefined} key={id}>
          {label}
        </a>
      ))}
    </nav>
    <main>
      {page==="overview"&&festival&&<div className="toolbar" style={{marginBottom:14}}>
        <button type="button" disabled={busy||resetting} onClick={()=>setCreating(v=>!v)}>{creating?"Close festival setup":"New festival"}</button>
      </div>}
      {page==="overview"&&creating&&festival&&<form className="panel stack" style={{marginBottom:16}} onSubmit={e=>{e.preventDefault();if(festivalName.trim())void createFestival(festivalName.trim());}}>
        <label>Festival name<input required maxLength={100} value={festivalName} onChange={e=>setFestivalName(e.target.value)}/></label>
        <p className="muted">Creates a clean workspace with unconfigured ticket inventory and stage capacities. Configure real venue numbers in Data Sources.</p>
        <div><button className="primary" type="submit" disabled={!festivalName.trim()||resetting||busy}>Create festival</button></div>
      </form>}
      {page!=="overview"&&<div className="page-title"><h1>{active[1]}</h1><small>{input?.market.location ?? "Workspace"} / {input?.market.country ?? ""}</small></div>}
      {loadError&&<p role="alert" className="notice">{loadError} <button onClick={()=>setAttempt(a=>a+1)}>Retry connection</button></p>}
      {(!festival||!input||!defaults)&&!loadError&&<p role="status" className="panel">Loading festival workspace…</p>}
      {festival&&input&&defaults&&<>
        {page==="overview"&&<>{error&&<p role="alert" className="notice">{error}</p>}<Overview festival={festival} input={used??input} result={result} simulation={simulation} loading={busy||simBusy} simulationError={simError} onSim={()=>used?defaultSimulation(used):void compare(input,festival)}/></>}
        <div hidden={page!=="artists"}><ArtistResearch key={draftKey} onForecastArtist={a=>setArtists(current=>[...current.filter(c=>c.id!==a.id),a])}/></div>
        {page==="audience"&&<Audience result={result}/>}
        <div hidden={page!=="ticket-forecast"}>
          {result&&input!==used&&<p className="notice">Results reflect the last comparison. Run the forecast to apply draft changes.</p>}
          <TicketForecast key={draftKey} input={input} defaults={defaults} festival={festival} artists={artists} onChange={setInput} onRun={(v,s,i)=>void runForecast(v,s,i)} busy={busy||resetting} result={result} error={error}/>
        </div>
        <div hidden={page!=="optimizer"}><ParetoOptimizer key={draftKey} input={used??input} festival={festival}/></div>
        {page==="simulation"&&(simulation?<DigitalTwin data={simulation}/>:<p className="notice" role="status">{simBusy?"Simulation is running.":simError||"Generate a schedule to start playback."} <a href="#optimizer">Open Lineup Optimizer</a></p>)}
        {page==="sources"&&<Sources key={draftKey} festival={festival} onSaved={v=>{setFestival(v);stopSimulation();if(used)defaultSimulation(used);}}/>}
        {page==="copilot"&&<Copilot key={draftKey} forecast={input} schedule={input===used?scheduleContext:undefined}
          candidateIds={artists.map(a=>a.id).slice(0,16)} onApply={applyCopilot} venueBusy={resetting||busy}/>}
      </>}
    </main>
    </>}
  </div>;
}
