import { useState } from 'react';
import {
  X,
  Activity,
  LoaderCircle,
  CheckCircle2,
  Circle,
  RotateCcw,
  ShieldCheck,
} from 'lucide-react';
import type { MobileIdeaRun } from '../types';
import { ACTION_LABELS } from '../pipeline';

interface MonitorSheetProps {
  isOpen: boolean;
  runs: MobileIdeaRun[];
  onClose: () => void;
  onReplay: (run: MobileIdeaRun) => Promise<void>;
  onConfirmFacts: (run: MobileIdeaRun) => Promise<void>;
}

const timeFmt = new Intl.DateTimeFormat('ro-RO', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

export function MonitorSheet({
  isOpen,
  runs,
  onClose,
  onReplay,
  onConfirmFacts,
}: MonitorSheetProps) {
  const [selectedId, setSelectedId] = useState<string>('');
  const [busyId, setBusyId] = useState<string | null>(null);

  if (!isOpen) return null;

  const activeRun = runs.find((r) => r.id === selectedId) ?? runs[0];

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/35 backdrop-blur-[2px] sm:items-center sm:p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Monitor în timp real"
        className="flex max-h-[88vh] w-full max-w-[440px] flex-col rounded-t-3xl border border-[#E7E6E0] bg-white shadow-2xl sm:rounded-3xl"
      >
        {/* Sheet Handle & Header */}
        <div className="flex flex-col items-center border-b border-[#EAEAE4] px-5 pb-3.5 pt-2.5">
          <div className="mb-2.5 h-1 w-10 rounded-full bg-[#DFDED7] sm:hidden" />
          <div className="flex w-full items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#141414] text-white">
                <Activity className="h-4 w-4" />
              </span>
              <div>
                <h2 className="text-[15px] font-semibold leading-tight text-[#141414]">
                  Monitor Live
                </h2>
                <p className="text-[11px] text-[#7A7973]">
                  Ce se întâmplă în timp real cu ideile tale
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Închide monitorul"
              className="rounded-xl p-2 text-[#62625E] transition hover:bg-[#F4F3EE] hover:text-[#141414]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {!activeRun ? (
            <div className="rounded-2xl border border-dashed border-[#DFDED7] bg-[#FAFAF7] p-8 text-center">
              <Activity className="mx-auto h-6 w-6 text-[#8A8983]" />
              <p className="mt-2.5 text-sm font-medium text-[#141414]">
                Nicio idee trimisă încă
              </p>
              <p className="mt-1 text-xs text-[#7A7973]">
                Trimite o idee din ecranul principal și urmărește aici pas cu pas evaluarea Gemma 4
                și verdictul CanvasGate.
              </p>
            </div>
          ) : (
            <>
              {/* Horizontal run selector pills if multiple runs */}
              {runs.length > 1 && (
                <div className="flex gap-2 overflow-x-auto pb-1">
                  {runs.map((run) => {
                    const selected = run.id === activeRun.id;
                    return (
                      <button
                        key={run.id}
                        type="button"
                        onClick={() => setSelectedId(run.id)}
                        className={`shrink-0 rounded-full border px-3 py-1.5 text-xs font-medium transition ${
                          selected
                            ? 'border-[#141414] bg-[#141414] text-white'
                            : 'border-[#E7E6E0] bg-[#FAFAF7] text-[#52524E]'
                        }`}
                      >
                        {run.idea.length > 26 ? `${run.idea.slice(0, 26)}…` : run.idea}
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Active Run Summary Card */}
              <div className="rounded-2xl border border-[#171717] bg-[#171717] p-4 text-white">
                <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-400">
                  <span>{activeRun.workspaceName}</span>
                  <span className="font-mono">{timeFmt.format(activeRun.createdAt)}</span>
                </div>
                <p className="mt-1.5 text-[14px] font-semibold leading-snug text-white">
                  &ldquo;{activeRun.idea}&rdquo;
                </p>

                <div className="mt-3 grid grid-cols-2 gap-2">
                  <div className="rounded-xl bg-white/8 px-3 py-2">
                    <span className="block text-[10px] uppercase tracking-wider text-zinc-400">
                      {activeRun.provider || 'Evaluator'}
                    </span>
                    <span className="mt-0.5 block text-xs font-semibold text-white">
                      {activeRun.action ? ACTION_LABELS[activeRun.action] : 'În curs…'}
                    </span>
                  </div>
                  <div className="rounded-xl bg-white/8 px-3 py-2">
                    <span className="block text-[10px] uppercase tracking-wider text-zinc-400">
                      CanvasGate
                    </span>
                    <span className="mt-0.5 block text-xs font-semibold text-white">
                      {activeRun.gateVerdict ? ACTION_LABELS[activeRun.gateVerdict] : 'În așteptare'}
                    </span>
                  </div>
                </div>

                {activeRun.gateRule && (
                  <p className="mt-2.5 font-mono text-[11px] text-zinc-400">
                    Regulă: {activeRun.gateRule}
                    {activeRun.gateRunId ? ` · run ${activeRun.gateRunId.slice(-6)}` : ''}
                  </p>
                )}
              </div>

              {/* Action buttons: Confirm Facts (if needs_input) & Replay Offline */}
              {!activeRun.active && (
                <div className="flex flex-wrap gap-2">
                  {activeRun.gateVerdict === 'needs_input' && (
                    <button
                      type="button"
                      disabled={busyId === activeRun.id}
                      onClick={async () => {
                        setBusyId(activeRun.id);
                        await onConfirmFacts(activeRun);
                        setBusyId(null);
                      }}
                      className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#141414] px-3.5 py-2.5 text-xs font-semibold text-white transition hover:bg-[#2A2A2A] disabled:opacity-60"
                    >
                      <ShieldCheck className="h-3.5 w-3.5" />
                      Confirmă faptele (Approve)
                    </button>
                  )}

                  {activeRun.gateRunId && (
                    <button
                      type="button"
                      disabled={busyId === activeRun.id}
                      onClick={async () => {
                        setBusyId(activeRun.id);
                        await onReplay(activeRun);
                        setBusyId(null);
                      }}
                      className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#DFDED7] bg-[#F6F5EF] px-3.5 py-2.5 text-xs font-semibold text-[#141414] transition hover:border-[#141414] disabled:opacity-60"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Replay offline
                    </button>
                  )}
                </div>
              )}

              {activeRun.reasoning && (
                <p className="rounded-xl border border-[#EAEAE4] bg-[#FAFAF7] px-3.5 py-2.5 text-xs leading-relaxed text-[#52524E]">
                  <strong className="text-[#141414]">Analiză AI:</strong> {activeRun.reasoning}
                </p>
              )}

              {/* Step-by-Step Real-Time Timeline */}
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[#7A7973]">
                  Cronologie live
                </h3>
                <ol className="mt-3 space-y-3">
                  {activeRun.events.map((ev, idx) => {
                    const isLastActive = activeRun.active && idx === activeRun.events.length - 1;
                    return (
                      <li
                        key={ev.id}
                        className="flex items-start gap-3 border-l border-[#DFDED7] pl-3.5"
                      >
                        {isLastActive ? (
                          <LoaderCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin text-[#141414]" />
                        ) : ev.step === 'done' || ev.step === 'gate_done' || ev.step === 'replayed' ? (
                          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#166534]" />
                        ) : (
                          <Circle className="mt-1 h-2.5 w-2.5 shrink-0 fill-[#141414] text-[#141414]" />
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-[#141414]">
                              {ev.label}
                            </span>
                            <time className="font-mono text-[10.5px] text-[#8A8983]">
                              {timeFmt.format(ev.at)}
                            </time>
                          </div>
                          <p className="mt-0.5 text-[11.5px] leading-snug text-[#62625E]">
                            {ev.detail}
                          </p>
                        </div>
                      </li>
                    );
                  })}
                </ol>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
