import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { ArrowRight, Check, Radar } from "lucide-react";
import { send } from "./api";
import type { DataSource, DataStatus } from "./contracts";
import type { ForecastArtist } from "./forecastContracts";
import { count, signed } from "./TicketForecast";
import type { ForecastInput } from "./TicketForecast";

export interface ScheduleContext { lineup_index:number; plan?:unknown; crowd:{agent_count:number;seed:number} }
export interface Applied { lineup_index:number; artist_ids:string[]; artists:ForecastArtist[] }
interface Context { forecast:ForecastInput; lineup_index:number; candidate_ids:string[]; schedule?:ScheduleContext }
interface Evidence { id:string; kind:"observed"|"calculated"|"assumption"|"limitation"; title:string; detail:string; status:DataStatus|null; sources:DataSource[] }
interface Card { id:string; label:string; artists:string[]; low:number; base:number; high:number; incremental_demand:number; sales_delta:number|null; demand_delta:number|null; status:DataStatus }
interface Proposal { token:string; lineup_name:string; baseline:Card; alternative:Card }
interface Result { mode:"responses_api"|"deterministic_fallback"; summary:string; evidence:Evidence[]; scenarios:Card[]; proposal:Proposal|null; notice:string|null }
type Progress={tool:string;state:"working"|"done"|"limited"};
type Event=({type:"progress"}&Progress)|{type:"result";data:Result}|{type:"error";message:string};
const labels:Record<Evidence["kind"],string>={observed:"Workspace facts and sources",calculated:"Calculated outputs",assumption:"Model assumptions",limitation:"Evidence limits"};

function Scenario({ card }: {card:Card}) {
  return <article className="inset">
    <div className="panel-head"><b>{card.label}</b><span className="pill">{card.status}</span></div>
    <p>{card.artists.join(" · ") || "Empty lineup"}</p>
    <ul className="metric-list">
      <li><span>Low / Base / High sales</span><b>{[card.low,card.base,card.high].map(v=>count.format(v)).join(" / ")}</b></li>
      <li><span>Lineup-attributable demand</span><b>{count.format(card.incremental_demand)}</b></li>
      {card.sales_delta!==null&&<li><span>Sales change</span><b>{signed.format(card.sales_delta)}</b></li>}
      {card.demand_delta!==null&&<li><span>Demand change</span><b>{signed.format(card.demand_delta)}</b></li>}
    </ul>
  </article>;
}

export function Copilot({ forecast, candidateIds, schedule, onApply, venueBusy }: {
  forecast:ForecastInput;candidateIds:string[];schedule?:ScheduleContext;onApply:(value:Applied)=>void;venueBusy:boolean;
}) {
  const [lineup,setLineup]=useState(schedule?.lineup_index??0);
  const [question,setQuestion]=useState("");
  const [result,setResult]=useState<Result|null>(null);
  const [progress,setProgress]=useState<Progress[]>([]);
  const [busy,setBusy]=useState(false);
  const [applying,setApplying]=useState(false);
  const [confirmed,setConfirmed]=useState(false);
  const [review,setReview]=useState(false);
  const [error,setError]=useState("");
  const [savedContext,setSavedContext]=useState<Context|null>(null);
  const active=useRef<AbortController|null>(null);
  const selected=forecast.lineups[lineup]??forecast.lineups[0];
  const current:Context={forecast,lineup_index:forecast.lineups[lineup]?lineup:0,candidate_ids:candidateIds,schedule};
  const signature=JSON.stringify(current);
  const currentSignature=useRef(signature);
  currentSignature.current=signature;
  const stale=savedContext!==null&&JSON.stringify(savedContext)!==signature;
  const suggestions=[
    ["Find strongest addition","Which artist could attract the most additional ticket buyers?"],
    ["Compare lineup drafts","Compare the lineup drafts for this festival."],
    ["Find complementary artists","Find three artists that complement our current audience."],
    ...(selected.artist_ids.length?[["Preview an artist cancellation",`What happens if ${selected.artist_ids[0]} cancels?`]]:[]),
    [schedule?"Explain optimization moves":"Analyze schedule placement","Why did the optimizer move the performances?"],
    ["Compare crowd pressure","Compare crowd simulation results for the current lineup."],
  ];
  useEffect(()=>()=>active.current?.abort(),[]);

  async function ask(value:string) {
    if(!value.trim()||busy)return;
    const c=new AbortController();active.current=c;
    setQuestion(value);setResult(null);setBusy(true);setError("");setProgress([]);
    setReview(false);setConfirmed(false);setSavedContext(current);
    try {
      const response=await fetch("/api/copilot/stream",{
        method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({...current,question:value}),signal:c.signal,
      });
      if(!response.ok||!response.body)throw new Error("The planning request could not be opened.");
      const reader=response.body.getReader(),decoder=new TextDecoder();
      let buffer="",received=false;
      function receive(line:string) {
        if(!line.trim())return;
        const event=JSON.parse(line) as Event;
        if(event.type==="result"){received=true;setResult(event.data);}
        if(event.type==="error")throw new Error(event.message);
        if(event.type==="progress")setProgress(previous=>{
          const next=[...previous],last=next.at(-1),step={tool:event.tool,state:event.state};
          if(last?.tool===event.tool&&last.state==="working"&&event.state!=="working")next[next.length-1]=step;
          else next.push(step);
          return next;
        });
      }
      while(true){
        const {value:chunk,done}=await reader.read();
        if(done)break;
        buffer+=decoder.decode(chunk,{stream:true});
        const lines=buffer.split("\n");buffer=lines.pop()??"";
        for(const line of lines)receive(line);
      }
      receive(buffer+decoder.decode());
      if(!received)throw new Error("No grounded planning result was returned.");
    } catch (problem) {
      if(!c.signal.aborted)setError(problem instanceof Error?problem.message:"The planning request failed.");
    } finally {if(!c.signal.aborted)setBusy(false);}
  }

  async function apply() {
    if(!result?.proposal||!confirmed||stale||!savedContext||venueBusy)return;
    setApplying(true);setError("");
    try {
      const approved=await send<Applied>("/api/copilot/apply",{...savedContext,token:result.proposal.token,confirmed:true});
      if(currentSignature.current!==signature){
        setError("The workspace changed during approval. Review a new scenario.");
        return;
      }
      onApply(approved);
    } catch (problem) {
      setError(problem instanceof Error?problem.message:"The scenario could not be applied.");
    } finally {setApplying(false);setConfirmed(false);}
  }

  function submit(e:FormEvent<HTMLFormElement>) {e.preventDefault();void ask(question);}
  return <div className="stack copilot">
    <section className="panel stack">
      <div className="panel-head"><h2><Radar size={18}/> Ask about this festival</h2></div>
      <label>Lineup context<select value={current.lineup_index} disabled={busy||applying} onChange={e=>{setLineup(+e.target.value);setReview(false);setConfirmed(false);}}>
        {forecast.lineups.map((item,index)=><option value={index} key={item.name}>{item.name}</option>)}
      </select></label>
      <div className="copilot-suggestions">{suggestions.map(([label,value])=><button type="button" disabled={busy||applying||venueBusy} key={label}
        onClick={()=>void ask(value)}>{label}<ArrowRight size={14}/></button>)}</div>
      <form className="stack" onSubmit={submit}><label>Planning question
        <textarea value={question} onChange={e=>setQuestion(e.target.value)} maxLength={700} required
          placeholder="Would replacing one artist increase expected ticket sales?" disabled={busy||applying}/>
      </label><div><button className="primary" disabled={busy||applying||venueBusy||!question.trim()}>{busy?"Analyzing…":"Analyze scenario"}</button></div></form>
    </section>
    {error&&<p role="alert" className="notice">{error}</p>}
    {(busy||progress.length>0)&&<details className="panel" open={busy}><summary>Planning tool progress</summary>
      <ul className="metric-list" role="status">{progress.map((item,index)=><li key={index}><span>{item.tool.replaceAll("_"," ")}</span>
        <span className="pill">{item.state==="working"?"IN PROGRESS":item.state==="done"?"COMPLETE":"LIMITED"}</span></li>)}
      {busy&&!progress.length&&<li>Preparing workspace context…</li>}</ul>
    </details>}
    {result&&<>
      <section className="panel"><div className="panel-head"><h2>Planning brief</h2>
        <span className="pill">{result.mode==="responses_api"?"OPENAI TOOL ROUTING":"DETERMINISTIC FALLBACK"}</span></div>
        <p>{result.summary}</p>{result.notice&&<p className="muted">{result.notice}</p>}
        {stale&&<p className="notice">This result is for the prior workspace context. Run a new analysis to apply changes.</p>}
      </section>
      {result.scenarios.length>0&&<div className="two">{result.scenarios.map(card=><Scenario key={card.id} card={card}/>)}</div>}
      {result.proposal&&<section className="panel stack"><div className="panel-head"><h2>Proposed lineup change</h2>
        <button onClick={()=>{setReview(!review);setConfirmed(false);}} disabled={stale||applying}>{review?"Close preview":"Preview lineup change"}</button></div>
        {review&&<><div className="two"><Scenario card={result.proposal.baseline}/><Scenario card={result.proposal.alternative}/></div>
          <label className="check"><input type="checkbox" checked={confirmed} disabled={stale||applying} onChange={e=>setConfirmed(e.target.checked)}/>
            Apply this alternative to the {result.proposal.lineup_name} draft</label>
          <div><button className="primary" onClick={()=>void apply()} disabled={!confirmed||stale||applying||venueBusy}><Check size={16}/>{applying?"Applying…":"Apply scenario"}</button></div>
        </>}
      </section>}
      {(Object.keys(labels) as Evidence["kind"][]).map(kind=>{
        const items=result.evidence.filter(item=>item.kind===kind);
        return items.length>0&&<section className="panel" key={kind}><h2>{labels[kind]}</h2><ul className="copilot-evidence">
          {items.map(item=><li key={item.id}><b>{item.title}</b>{item.status&&<span className="pill">{item.status}</span>}
            <p>{item.detail}</p><div className="toolbar">{item.sources.map((source,index)=>source.url?
              <a key={index} href={source.url} target="_blank" rel="noreferrer">{source.label||source.platform}</a>:
              <small key={index}>{source.label||source.platform}</small>)}</div></li>)}
        </ul></section>;
      })}
    </>}
  </div>;
}
