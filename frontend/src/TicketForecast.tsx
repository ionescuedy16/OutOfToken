import type { FormEvent } from "react";
import type { FestivalConfiguration } from "./contracts";
import type { ForecastArtist, ForecastComparison, ForecastDefaults, ForecastLineup, ForecastSettings, FestivalMarket } from "./forecastContracts";

export type ForecastInput = { market: FestivalMarket; lineups: ForecastLineup[]; settings: ForecastSettings };
export const count = new Intl.NumberFormat("en", { maximumFractionDigits: 0 });
export const pct = new Intl.NumberFormat("en", { style: "percent", maximumFractionDigits: 1 });
export const signed = new Intl.NumberFormat("en", { maximumFractionDigits: 0, signDisplay: "exceptZero" });

export function ForecastResults({ result }: { result: ForecastComparison }) {
  const names = Object.fromEntries(result.affinity.artists.map(a => [a.id, a.name + (a.context ? ` · ${a.context}` : "")]));
  const rows = [
    ["Baseline demand", "baseline_future_demand"], ["Incremental demand", "additional_lineup_demand"],
    ["Unconstrained total ticket demand", "total_ticket_demand"],
    ["Inventory-constrained ticket sales", "estimated_total_ticket_sales"],
    ["Unmet demand", "unmet_demand"], ["Estimated attendees", "estimated_attendees"],
  ] as const;
  return <div className="stack">
    <section className="panel"><div className="panel-head"><h2>Sales outlook</h2><span className="pill">{result.diagnostics.status} · HEURISTIC</span></div>
      <div className="outlook" aria-label="Sales range relative to ticket inventory">{result.scenarios.map(s=>{
        const low=s.low.estimated_total_ticket_sales, base=s.base.estimated_total_ticket_sales, high=s.high.estimated_total_ticket_sales;
        const scale=(value:number)=>Math.min(100,value/Math.max(1,result.maximum_inventory)*100);
        return <div key={s.name}><div className="range-label"><b>{s.name}</b><span>{count.format(s.base.total_ticket_demand)} demand · {count.format(base)} sales</span></div>
          <div className="range-track"><span className="range-sold" style={{width:`${scale(result.already_sold)}%`}}/><span className="range-band" style={{left:`${scale(low)}%`,width:`${Math.max(0,scale(high)-scale(low))}%`}}/><span className="range-base" style={{left:`${scale(base)}%`}}/></div>
        </div>;
      })}<small>Cyan fill · Already sold  /  Purple band · Low to high  /  White marker · Base</small></div>
      <div className="table-scroll"><table><thead><tr><th>Base case</th>{result.scenarios.map(s => <th key={s.name}>{s.name}</th>)}</tr></thead>
      <tbody>{rows.map(([label, key]) => <tr key={key}><th>{label}</th>{result.scenarios.map(s => <td key={s.name}>{count.format(s.base[key])}</td>)}</tr>)}
      <tr><th>Low / Base / High demand</th>{result.scenarios.map(s => <td key={s.name}>{[s.low, s.base, s.high].map(v=>count.format(v.total_ticket_demand)).join(" / ")}</td>)}</tr>
      <tr><th>Low / Base / High sales</th>{result.scenarios.map(s => <td key={s.name}>{[s.low, s.base, s.high].map(v=>count.format(v.estimated_total_ticket_sales)).join(" / ")}</td>)}</tr></tbody></table></div>
    </section>
    <div className="two">{result.scenarios.map(s => <section className="panel" key={s.name}><h2>{s.name} · Artist contribution</h2>
      <p className="muted">Demand and sales lost when each artist is removed. Artist contributions can overlap.</p>
      <ul className="metric-list">{s.contributions.map(a => <li key={a.artist_id}><span>{names[a.artist_id]}</span><b>{count.format(a.demand_lost_without_artist)} demand · {count.format(a.sales_lost_without_artist)} sales</b></li>)}</ul>
      <p className="muted">Affinity adjustment reduced demand by {count.format(s.demand_reduction_from_overlap)}.</p>
    </section>)}</div>
    {result.comparisons.map(d => <section className="panel" key={d.compared}><h2>{d.compared} compared with {d.reference}</h2>
      <p>Unconstrained demand {signed.format(d.unconstrained_demand_delta)} · Sales {signed.format(d.total_sales_delta)} · Overlap reduction {signed.format(d.overlap_reduction_delta)}</p>
      <p className="muted">Added {d.added.map(id=>names[id]).join(", ") || "none"} · Removed {d.removed.map(id=>names[id]).join(", ") || "none"}</p>
      <p className="muted">{d.largest_segment_deltas.map(row=>`${row.segment_id} ${signed.format(row.incremental_demand_delta)}`).join(" · ")}</p>
    </section>)}
    {!!result.local_reach.length && <section className="panel"><h2>Forecast reach inputs</h2>
      <ul className="metric-list">{result.local_reach.map(reach => <li key={reach.artist_id}>
        <span>{names[reach.artist_id]}</span>
        <span>{reach.estimated_local_listeners === null ? "" : `${count.format(reach.estimated_local_listeners)} listeners · `}{reach.explanation}</span>
      </li>)}</ul>
    </section>}
  </div>;
}

export function TicketForecast({ input, defaults, festival, artists, onChange, onRun, busy, result, error }: {
  input: ForecastInput; defaults: ForecastDefaults; festival: FestivalConfiguration; artists: ForecastArtist[];
  onChange: (input: ForecastInput) => void; onRun: (input: ForecastInput, sold: number, inventory: number) => void;
  busy:boolean; result:ForecastComparison|null; error:string;
}) {
  const setMarket = (key: keyof FestivalMarket, value: string|number) => onChange({...input, market:{...input.market,[key]:value}});
  const setSetting = (key: keyof ForecastSettings, value: string|number) => onChange({...input, settings:{...input.settings,[key]:value}});
  const toggle = (index:number, id:string) => onChange({...input,lineups: input.lineups.map((row,i)=>i===index? {...row,artist_ids:row.artist_ids.includes(id)?row.artist_ids.filter(a=>a!==id):[...row.artist_ids,id]}:row)});
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data=new FormData(e.currentTarget);
    onRun(input, Number(data.get("sold")), Number(data.get("inventory")));
  }
  return <div className="stack">
    <form className="panel" onSubmit={submit}><fieldset disabled={busy} className="stack">
      <div className="panel-head"><h2>Forecast inputs</h2><button className="primary" type="submit">{busy?"Calculating…":"Compare lineups"}</button></div>
      <div className="fields">
        <label>Already sold tickets<input key={`sold-${festival.tickets_sold.value}`} name="sold" type="number" min={0} required defaultValue={festival.tickets_sold.value ?? 0}/></label>
        <label>Ticket inventory<input key={`inventory-${festival.ticket_inventory.value}`} name="inventory" type="number" min={0} required defaultValue={festival.ticket_inventory.value ?? 0}/></label>
        <label>Synthetic market population<input type="number" min={1} required value={input.market.population || ""} onChange={e=>setMarket("population",e.target.valueAsNumber || 0)} /></label>
        <label>Festival country<input required pattern="[A-Za-z]{2}" maxLength={2} value={input.market.country} onChange={e=>setMarket("country",e.target.value.toUpperCase())}/></label>
        <label>Location<input required value={input.market.location} onChange={e=>setMarket("location",e.target.value)}/></label>
        {(["forecast_date","starts_on","ends_on"] as const).map((key,i)=><label key={key}>{["Forecast date","Festival start","Festival end"][i]}<input required type="date" value={input.market[key]} onChange={e=>setMarket(key,e.target.value)}/></label>)}
      </div>
      <div className="two">{input.lineups.map((row,i)=><fieldset className="inset" key={row.name}><legend>{row.name}</legend>
        {[...new Map([...defaults.artists,...artists].map(a=>[a.id,a])).values()].map(a=><label className="check" key={a.id}><input type="checkbox" checked={row.artist_ids.includes(a.id)} onChange={()=>toggle(i,a.id)}/><span><b>{a.name}</b><small>{a.context} · {a.status}</small></span></label>)}
      </fieldset>)}</div>
      <details><summary>Audience and conversion assumptions</summary><div className="fields">
        <label>Assumed local share of worldwide listeners (%)<input type="number" min={0} max={100} step="any"
          value={Number(((input.settings.assumed_market_listener_share ?? 0.0025) * 100).toFixed(4))}
          onChange={event => setSetting("assumed_market_listener_share", Number(event.target.value) / 100)}/></label>
        {(["baseline_interest","baseline_conversion","artist_conversion","show_up_rate","overlap_strength","scenario_spread"] as const).map(key=><label key={key}>{key.replaceAll("_"," ")} (%)<input type="number" min={0} max={100} step="any" value={Number((input.settings[key]*100).toFixed(4))} onChange={e=>setSetting(key,Number(e.target.value)/100)}/></label>)}
        <label>Interest model<select value={input.settings.interest_model} onChange={e=>setSetting("interest_model",e.target.value)}><option value="affinity_adjusted">Affinity adjusted</option><option value="independent">Conditional independence</option></select></label>
      </div></details>
    </fieldset></form>
    {error && <p className="notice" role="alert">{error}</p>}
    {result ? <ForecastResults result={result}/> : <p className="muted" role="status">{busy?"Calculating forecasts.":"Compare lineups to update the forecast."}</p>}
  </div>;
}
