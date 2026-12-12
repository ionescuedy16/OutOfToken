import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { BookOpen, Check, Copy, Plug, RefreshCw, Terminal } from "lucide-react";
import { request, send } from "./api";
import type { DataSource, DataStatus } from "./contracts";
import type { ForecastArtist } from "./forecastContracts";
import { count, signed } from "./TicketForecast";
import type { ForecastInput } from "./TicketForecast";

export interface ScheduleContext { lineup_index: number; plan?: unknown; crowd: { agent_count: number; seed: number } }
export interface Applied { lineup_index: number; artist_ids: string[]; artists: ForecastArtist[] }
interface Context { forecast: ForecastInput; lineup_index: number; candidate_ids: string[]; schedule?: ScheduleContext }
interface Evidence { id: string; kind: "observed" | "calculated" | "assumption" | "limitation"; title: string; detail: string; status: DataStatus | null; sources: DataSource[] }
interface Card { id: string; label: string; artists: string[]; low: number; base: number; high: number; incremental_demand: number; sales_delta: number | null; demand_delta: number | null; status: DataStatus }
interface Proposal { token: string; lineup_name: string; baseline: Card; alternative: Card }

interface CommandSpec {
  command: string;
  syntax: string;
  tool: string;
  category: string;
  description: string;
  example: string;
  mutates_festival: boolean;
}

interface McpInfo {
  name: string;
  version: string;
  protocol_version: string;
  http_url: string;
  rpc_url: string;
  instructions_path: string;
  tool_count: number;
  commands: CommandSpec[];
  stdio_config: Record<string, unknown>;
}

interface McpInstructionsResponse {
  path: string;
  content: string;
  commands: CommandSpec[];
}

interface McpEvent {
  id: string;
  timestamp: string;
  source: "console" | "external_mcp";
  kind: string;
  name: string;
  input: string;
  arguments: Record<string, unknown>;
  status: "ok" | "error";
  summary: string;
  mutates_festival: boolean;
}

interface ConsoleResponse {
  kind: "command" | "prompt";
  command: string | null;
  tool: string;
  status: "ok" | "error";
  summary: string;
  notice?: string | null;
  data: Record<string, unknown>;
  evidence: Evidence[];
  scenarios: Card[];
  proposal: Proposal | null;
  mutates_festival: boolean;
}

interface ConsoleEntry {
  id: string;
  timestamp: string;
  input: string;
  contextSnapshot: Context;
  response: ConsoleResponse;
}

type Tab = "console" | "external" | "instructions";

const evidenceLabels: Record<Evidence["kind"], string> = {
  observed: "Workspace facts and sources",
  calculated: "Calculated outputs",
  assumption: "Model assumptions",
  limitation: "Evidence limits",
};

function Scenario({ card }: { card: Card }) {
  return (
    <article className="inset">
      <div className="panel-head">
        <b>{card.label}</b>
        <span className="pill">{card.status}</span>
      </div>
      <p>{card.artists.join(" · ") || "Empty lineup"}</p>
      <ul className="metric-list">
        <li><span>Low / Base / High sales</span><b>{[card.low, card.base, card.high].map((v) => count.format(v)).join(" / ")}</b></li>
        <li><span>Lineup-attributable demand</span><b>{count.format(card.incremental_demand)}</b></li>
        {card.sales_delta !== null && <li><span>Sales change</span><b>{signed.format(card.sales_delta)}</b></li>}
        {card.demand_delta !== null && <li><span>Demand change</span><b>{signed.format(card.demand_delta)}</b></li>}
      </ul>
    </article>
  );
}

export function Copilot({ forecast, candidateIds, schedule, onApply, onRefreshFestival, venueBusy }: {
  forecast: ForecastInput;
  candidateIds: string[];
  schedule?: ScheduleContext;
  onApply: (value: Applied) => void;
  onRefreshFestival?: () => void;
  venueBusy: boolean;
}) {
  const [tab, setTab] = useState<Tab>("console");
  const [lineup, setLineup] = useState(schedule?.lineup_index ?? 0);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [entries, setEntries] = useState<ConsoleEntry[]>([]);
  const [mcpInfo, setMcpInfo] = useState<McpInfo | null>(null);
  const [instructions, setInstructions] = useState<McpInstructionsResponse | null>(null);
  const [events, setEvents] = useState<McpEvent[]>([]);
  const [copiedKey, setCopiedKey] = useState("");

  // Proposal review state
  const [applying, setApplying] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [reviewEntryId, setReviewEntryId] = useState<string | null>(null);

  const selected = forecast.lineups[lineup] ?? forecast.lineups[0];
  const current: Context = {
    forecast,
    lineup_index: forecast.lineups[lineup] ? lineup : 0,
    candidate_ids: candidateIds,
    schedule,
  };
  const signature = JSON.stringify(current);
  const currentSignature = useRef(signature);
  currentSignature.current = signature;

  // Load MCP server metadata & MCP_INSTRUCTIONS.md on mount
  useEffect(() => {
    void request<McpInfo>("/api/mcp/info").then(setMcpInfo).catch(() => {});
    void request<McpInstructionsResponse>("/api/mcp/instructions").then(setInstructions).catch(() => {});
  }, []);

  // Sync active workspace context to MCP server so external AI agents see live lineup drafts
  useEffect(() => {
    void send("/api/mcp/context", current).catch(() => {});
  }, [signature]);

  // Poll live MCP events when External AI Agent tab is open
  async function refreshEvents() {
    try {
      const res = await request<{ events: McpEvent[] }>("/api/mcp/events?limit=40");
      setEvents(res.events);
    } catch {
      // Ignore transient poll errors
    }
  }

  useEffect(() => {
    if (tab !== "external") return;
    void refreshEvents();
    const timer = window.setInterval(() => void refreshEvents(), 3000);
    return () => window.clearInterval(timer);
  }, [tab]);

  function copyText(key: string, value: string) {
    void navigator.clipboard?.writeText(value);
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey((prev) => (prev === key ? "" : prev)), 1800);
  }

  async function runConsole(raw: string) {
    const trimmed = raw.trim();
    if (!trimmed || busy) return;
    const snapshot = current;
    const snapshotSig = signature;
    setBusy(true);
    setError("");
    setReviewEntryId(null);
    setConfirmed(false);
    try {
      const response = await send<ConsoleResponse>("/api/mcp/console", {
        ...snapshot,
        input: trimmed,
      });
      const entry: ConsoleEntry = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        timestamp: new Date().toLocaleTimeString(),
        input: trimmed,
        contextSnapshot: snapshot,
        response,
      };
      setEntries((prev) => [entry, ...prev]);
      setInput("");
      if (response.mutates_festival && onRefreshFestival) {
        onRefreshFestival();
      }
      if (currentSignature.current !== snapshotSig) {
        setError("Workspace changed while command was running.");
      }
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "MCP command failed.");
    } finally {
      setBusy(false);
    }
  }

  async function applyProposal(entry: ConsoleEntry) {
    const proposal = entry.response.proposal;
    if (!proposal || !confirmed || venueBusy) return;
    const stale = JSON.stringify(entry.contextSnapshot) !== signature;
    if (stale) return;
    setApplying(true);
    setError("");
    try {
      const approved = await send<Applied>("/api/copilot/apply", {
        ...entry.contextSnapshot,
        token: proposal.token,
        confirmed: true,
      });
      onApply(approved);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "The scenario could not be applied.");
    } finally {
      setApplying(false);
      setConfirmed(false);
    }
  }

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    void runConsole(input);
  }

  const commands = mcpInfo?.commands ?? instructions?.commands ?? [];
  const typedCmd = input.trim().startsWith("/") ? input.trim().split(/\s+/)[0].toLowerCase() : "";
  const matchingCommands = typedCmd
    ? commands.filter((c) => c.command.startsWith(typedCmd)).slice(0, 6)
    : [];

  const quickCommands: [string, string][] = [
    ["/festival", "/festival"],
    ["/lineup", "/lineup"],
    ["/forecast", "/forecast"],
    ["/increment", "/increment"],
    ...(selected.artist_ids.length ? [[`/cancel ${selected.artist_ids[0]}`, `/cancel ${selected.artist_ids[0]}`] as [string, string]] : []),
    ["/optimize", "/optimize"],
    ["/simulate", "/simulate"],
    ["/sources", "/sources"],
    ["/help", "/help"],
  ];

  const stdioConfigText = mcpInfo ? JSON.stringify(mcpInfo.stdio_config, null, 2) : "";

  return (
    <div className="stack copilot">
      <section className="panel stack">
        <div className="panel-head">
          <div className="mcp-tabs" role="tablist" aria-label="MCP Workspace Mode">
            <button
              type="button"
              role="tab"
              aria-selected={tab === "console"}
              className={tab === "console" ? "primary" : ""}
              onClick={() => setTab("console")}
            >
              <Terminal size={15} /> MCP Console
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "external"}
              className={tab === "external" ? "primary" : ""}
              onClick={() => setTab("external")}
            >
              <Plug size={15} /> External AI Agent
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "instructions"}
              className={tab === "instructions" ? "primary" : ""}
              onClick={() => setTab("instructions")}
            >
              <BookOpen size={15} /> Instructions (.md)
            </button>
          </div>
          <span className="pill">
            {mcpInfo ? `MCP ONLINE · ${mcpInfo.tool_count} TOOLS` : "MCP CONNECTING"}
          </span>
        </div>

        {tab === "console" && (
          <div className="stack">
            <p className="muted">
              Run exact <code>/commands</code> for 100% deterministic precision, or type any natural-language prompt.
              All commands are documented in <code>MCP_INSTRUCTIONS.md</code>.
            </p>
            <label>
              Lineup context
              <select
                value={current.lineup_index}
                disabled={busy || applying}
                onChange={(e) => {
                  setLineup(+e.target.value);
                  setReviewEntryId(null);
                  setConfirmed(false);
                }}
              >
                {forecast.lineups.map((item, index) => (
                  <option value={index} key={item.name}>{item.name}</option>
                ))}
              </select>
            </label>

            <div className="copilot-suggestions">
              {quickCommands.map(([label, cmd]) => (
                <button
                  type="button"
                  key={label}
                  disabled={busy || applying || venueBusy}
                  onClick={() => void runConsole(cmd)}
                >
                  <code>{label}</code>
                </button>
              ))}
            </div>

            <form className="stack" onSubmit={submit}>
              <div className="mcp-input-row">
                <span className="mcp-prompt-sigil" aria-hidden="true">&gt;</span>
                <input
                  type="text"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  maxLength={700}
                  disabled={busy || applying}
                  placeholder="/forecast, /cancel demo:neon-tide, /tickets 35000 100000, or ask a question..."
                  aria-label="MCP console input"
                />
                <button className="primary" type="submit" disabled={busy || applying || venueBusy || !input.trim()}>
                  {busy ? "Running…" : "Execute"}
                </button>
              </div>
              {matchingCommands.length > 0 && (
                <div className="mcp-hints">
                  {matchingCommands.map((spec) => (
                    <button
                      type="button"
                      key={spec.command}
                      className="mcp-hint-chip"
                      onClick={() => setInput(spec.example)}
                      title={spec.description}
                    >
                      <code>{spec.syntax}</code>
                      <span>→ {spec.tool}</span>
                    </button>
                  ))}
                </div>
              )}
            </form>
          </div>
        )}

        {tab === "external" && (
          <div className="stack">
            <p className="muted">
              Connect any external MCP-compatible AI agent directly to CROWDOS. The agent reads{" "}
              <code>MCP_INSTRUCTIONS.md</code> via <code>crowdos://instructions</code> and executes exact tools against
              your synced workspace.
            </p>
            <div className="two">
              <div className="inset stack">
                <div className="panel-head">
                  <b>Streamable HTTP / JSON-RPC 2.0</b>
                  <button
                    type="button"
                    onClick={() => copyText("http", mcpInfo?.http_url ?? "http://127.0.0.1:8000/mcp")}
                  >
                    <Copy size={14} /> {copiedKey === "http" ? "Copied" : "Copy URL"}
                  </button>
                </div>
                <pre className="mcp-code">{mcpInfo?.http_url ?? "http://127.0.0.1:8000/mcp"}</pre>
                <small>Alias: {mcpInfo?.rpc_url ?? "http://127.0.0.1:8000/api/mcp/rpc"}</small>
              </div>

              <div className="inset stack">
                <div className="panel-head">
                  <b>Stdio MCP Config (mcpServers)</b>
                  <button
                    type="button"
                    disabled={!stdioConfigText}
                    onClick={() => copyText("stdio", stdioConfigText)}
                  >
                    <Copy size={14} /> {copiedKey === "stdio" ? "Copied" : "Copy JSON"}
                  </button>
                </div>
                <pre className="mcp-code">{stdioConfigText || "Loading configuration…"}</pre>
              </div>
            </div>

            <div className="inset stack">
              <div className="panel-head">
                <b>Live Agent &amp; Console Activity</b>
                <button type="button" onClick={() => void refreshEvents()}>
                  <RefreshCw size={14} /> Refresh
                </button>
              </div>
              {events.length === 0 ? (
                <p className="muted">No MCP activity recorded yet. Run a command or connect an external AI agent.</p>
              ) : (
                <ul className="copilot-evidence">
                  {events.map((evt) => (
                    <li key={evt.id}>
                      <div className="panel-head">
                        <div>
                          <b>{evt.name}</b>
                          <span className="pill">{evt.source === "external_mcp" ? "EXTERNAL AGENT" : "CONSOLE"}</span>
                          <span className="pill">{evt.status.toUpperCase()}</span>
                        </div>
                        <small>{evt.timestamp}</small>
                      </div>
                      <p>{evt.summary}</p>
                      <small><code>{evt.input}</code></small>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}

        {tab === "instructions" && (
          <div className="stack">
            <div className="panel-head">
              <div>
                <b>{instructions?.path ?? "MCP_INSTRUCTIONS.md"}</b>
                <small>Every instruction below has an exact deterministic command for 100% precision.</small>
              </div>
              <button
                type="button"
                disabled={!instructions?.content}
                onClick={() => instructions && copyText("md", instructions.content)}
              >
                <Copy size={14} /> {copiedKey === "md" ? "Copied .md" : "Copy Markdown"}
              </button>
            </div>

            <div className="table-scroll">
              <table className="mcp-cmd-table">
                <thead>
                  <tr>
                    <th>Exact Command</th>
                    <th>MCP Tool</th>
                    <th>Description</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {commands.map((spec) => (
                    <tr key={spec.command}>
                      <td><code>{spec.syntax}</code></td>
                      <td><code>{spec.tool}</code></td>
                      <td>{spec.description}</td>
                      <td>
                        <button
                          type="button"
                          onClick={() => {
                            setInput(spec.example);
                            setTab("console");
                          }}
                        >
                          Use
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <details className="inset">
              <summary>View raw MCP_INSTRUCTIONS.md</summary>
              <pre className="mcp-code">{instructions?.content ?? "Loading MCP_INSTRUCTIONS.md…"}</pre>
            </details>
          </div>
        )}
      </section>

      {error && <p role="alert" className="notice">{error}</p>}

      {tab === "console" && entries.length > 0 && (
        <div className="mcp-console-log stack">
          {entries.map((entry) => {
            const { response } = entry;
            const stale = JSON.stringify(entry.contextSnapshot) !== signature;
            const reviewing = reviewEntryId === entry.id;
            return (
              <section className="panel stack mcp-entry" key={entry.id}>
                <div className="panel-head">
                  <div className="toolbar">
                    <code>{entry.input}</code>
                    <span className="pill">
                      {response.kind === "command" ? "EXACT COMMAND · 100%" : "AI PROMPT"}
                    </span>
                    <span className="pill">{response.tool}</span>
                  </div>
                  <small>{entry.timestamp}</small>
                </div>

                <p>{response.summary}</p>
                {response.notice && <p className="muted">{response.notice}</p>}
                {stale && response.proposal && (
                  <p className="notice">This result is for a prior workspace context. Re-run the command to apply changes.</p>
                )}

                {response.scenarios.length > 0 && (
                  <div className="two">
                    {response.scenarios.map((card) => <Scenario key={card.id} card={card} />)}
                  </div>
                )}

                {response.proposal && (
                  <div className="inset stack">
                    <div className="panel-head">
                      <b>Proposed lineup change ({response.proposal.lineup_name})</b>
                      <button
                        type="button"
                        disabled={stale || applying}
                        onClick={() => {
                          setReviewEntryId(reviewing ? null : entry.id);
                          setConfirmed(false);
                        }}
                      >
                        {reviewing ? "Close preview" : "Preview lineup change"}
                      </button>
                    </div>
                    {reviewing && (
                      <>
                        <div className="two">
                          <Scenario card={response.proposal.baseline} />
                          <Scenario card={response.proposal.alternative} />
                        </div>
                        <label className="check">
                          <input
                            type="checkbox"
                            checked={confirmed}
                            disabled={stale || applying}
                            onChange={(e) => setConfirmed(e.target.checked)}
                          />
                          Apply this alternative to the {response.proposal.lineup_name} draft
                        </label>
                        <div>
                          <button
                            type="button"
                            className="primary"
                            disabled={!confirmed || stale || applying || venueBusy}
                            onClick={() => void applyProposal(entry)}
                          >
                            <Check size={16} /> {applying ? "Applying…" : "Apply scenario"}
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                )}

                {(Object.keys(evidenceLabels) as Evidence["kind"][]).map((kind) => {
                  const items = response.evidence.filter((item) => item.kind === kind);
                  if (!items.length) return null;
                  return (
                    <details className="inset" key={kind} open={kind === "calculated" || kind === "limitation"}>
                      <summary>{evidenceLabels[kind]} ({items.length})</summary>
                      <ul className="copilot-evidence">
                        {items.map((item) => (
                          <li key={item.id}>
                            <b>{item.title}</b>
                            {item.status && <span className="pill">{item.status}</span>}
                            <p>{item.detail}</p>
                            <div className="toolbar">
                              {item.sources.map((source, index) =>
                                source.url ? (
                                  <a key={index} href={source.url} target="_blank" rel="noreferrer">
                                    {source.label || source.platform}
                                  </a>
                                ) : (
                                  <small key={index}>{source.label || source.platform}</small>
                                )
                              )}
                            </div>
                          </li>
                        ))}
                      </ul>
                    </details>
                  );
                })}

                <details className="inset">
                  <summary>Raw MCP JSON payload</summary>
                  <pre className="mcp-code">{JSON.stringify(response.data, null, 2)}</pre>
                </details>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
