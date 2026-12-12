import { useState } from 'react';
import { Check, Minus, X } from 'lucide-react';
import report from '../../canvasgate-bundleforge/RAPORT_GEMMA_CANVASGATE.md?raw';

const CASES_HEADING = '## Rezultate pe caz';
const COMMON_VERDICTS = new Set(['merge_existing', 'create_bundle', 'pending', 'rejected']);

const results = (report.split(CASES_HEADING)[1] ?? '')
  .split(/^## /m)[0]
  .split(/\r?\n/)
  .filter((line) => line.startsWith('|'))
  .slice(2)
  .flatMap((line) => {
    const cells = line
      .split('|')
      .slice(1, -1)
      .map((cell) => cell.trim());
    if (cells.length !== 7) return [];
    const [idea, scenario, expected, gemma, canvasGate, gate, seconds] = cells;
    return [{ idea, scenario, expected, gemma, canvasGate, gate, seconds }];
  });

const ideas = [...new Set(results.map(({ idea }) => idea))];
const completeResults = results.filter(
  ({ gemma, canvasGate }) => gemma !== '—' && canvasGate !== '—'
);
const commonResults = completeResults.filter(({ expected }) =>
  COMMON_VERDICTS.has(expected)
);
const correct = (rows: typeof results, key: 'gemma' | 'canvasGate') =>
  rows.filter((row) => row[key] === row.expected).length;

function Verdict({ actual, expected }: { actual: string; expected: string }) {
  const missing = actual === '—';
  const matches = actual === expected;
  const Icon = missing ? Minus : matches ? Check : X;
  const badgeStyle = missing
    ? 'border-[#E7E6E0] bg-[#FAFAF7] text-[#8A8983]'
    : matches
      ? 'border-[#C7E6D1] bg-[#EDF7F0] text-[#166534]'
      : 'border-[#F5C7C7] bg-[#FEF0F0] text-[#991B1B]';
  return (
    <span
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border px-2 py-0.5 ${badgeStyle}`}
    >
      <Icon aria-hidden="true" className="h-3 w-3 shrink-0" />
      <span className="sr-only">
        {missing ? 'Nerulat' : matches ? 'Corect' : 'Diferă de așteptat'}
      </span>
      <code className="text-[11.5px] font-medium">{actual}</code>
    </span>
  );
}

export function TestsTab({ searchQuery = '' }: { searchQuery?: string }) {
  const [selectedIdea, setSelectedIdea] = useState('');
  const q = searchQuery.trim().toLowerCase();

  const shown = results.filter((row) => {
    if (selectedIdea && row.idea !== selectedIdea) return false;
    if (!q) return true;
    return (
      row.idea.toLowerCase().includes(q) ||
      row.scenario.toLowerCase().includes(q) ||
      row.expected.toLowerCase().includes(q) ||
      row.gate.toLowerCase().includes(q)
    );
  });

  return (
    <section className="space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[20px] font-semibold tracking-[-0.02em] text-[#141414]">
            Teste Gemma 4 + CanvasGate
          </h1>
          <p className="mt-1 max-w-2xl text-[13.5px] leading-relaxed text-[#62625E]">
            Rezultate salvate pentru {results.length} de cazuri pe {ideas.length} idei de test.
            Gemma a rulat prin LM Studio, iar CanvasGate a aplicat regulile tipizate pe fapte
            confirmate.
          </p>
        </div>
      </header>

      <dl className="grid gap-3.5 sm:grid-cols-3">
        <div className="rounded-2xl border border-[#E7E6E0] bg-white p-4">
          <dt className="text-xs font-medium text-[#7A7973]">Gemma 4 (singură)</dt>
          <dd className="mt-1.5 text-2xl font-semibold tracking-[-0.02em] tabular-nums text-[#141414]">
            {correct(completeResults, 'gemma')}/{completeResults.length} corecte
          </dd>
        </div>
        <div className="rounded-2xl border border-[#171717] bg-[#171717] p-4 text-white">
          <dt className="text-xs font-medium text-zinc-400">Gemma 4 + CanvasGate</dt>
          <dd className="mt-1.5 text-2xl font-semibold tracking-[-0.02em] tabular-nums text-white">
            {correct(completeResults, 'canvasGate')}/{completeResults.length} corecte
          </dd>
        </div>
        <div className="rounded-2xl border border-[#E7E6E0] bg-white p-4">
          <dt className="text-xs font-medium text-[#7A7973]">Verdicte comune</dt>
          <dd className="mt-1.5 text-2xl font-semibold tracking-[-0.02em] tabular-nums text-[#141414]">
            {correct(commonResults, 'gemma')}/{commonResults.length} →{' '}
            {correct(commonResults, 'canvasGate')}/{commonResults.length}
          </dd>
        </div>
      </dl>

      <div className="flex flex-wrap items-end justify-between gap-3">
        <label className="block min-w-0 max-w-full text-xs font-medium text-[#4A4A46]">
          Filtrează după idee
          <select
            value={selectedIdea}
            onChange={(event) => setSelectedIdea(event.target.value)}
            className="mt-1 block w-full max-w-full rounded-xl border border-[#DFDED7] bg-white px-3.5 py-2 text-sm text-[#141414] focus:border-[#141414] focus:outline-none"
          >
            <option value="">Toate ideile</option>
            {ideas.map((idea) => (
              <option key={idea} value={idea}>
                {idea}
              </option>
            ))}
          </select>
        </label>
        <p role="status" className="text-xs font-medium tabular-nums text-[#7A7973]">
          {shown.length} din {results.length} cazuri
        </p>
      </div>

      <div
        className="overflow-x-auto rounded-2xl border border-[#E7E6E0] bg-white"
        role="region"
        aria-label="Rezultatele testelor"
        tabIndex={0}
      >
        <table className="w-full min-w-[880px] text-left text-sm">
          <caption className="sr-only">
            Verdictul așteptat și rezultatele efective pentru fiecare caz
          </caption>
          <thead className="border-b border-[#EAEAE4] bg-[#F6F5EF] text-xs font-semibold text-[#52524E]">
            <tr>
              {[
                'Idee',
                'Caz',
                'Așteptat',
                'Gemma 4',
                'Gemma + CanvasGate',
                'Regula decisivă',
                'Timp Gemma (s)',
              ].map((column) => (
                <th scope="col" key={column} className="whitespace-nowrap px-4 py-3">
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-[#EFECE6] text-[13px] text-[#52524E]">
            {shown.map((row) => (
              <tr
                key={row.idea + row.scenario}
                className="transition hover:bg-[#FAFAF7]"
              >
                <th
                  scope="row"
                  className="min-w-40 px-4 py-3 text-left font-medium text-[#141414]"
                >
                  {row.idea}
                </th>
                <td className="min-w-32 px-4 py-3">{row.scenario}</td>
                <td className="px-4 py-3">
                  <code className="rounded bg-[#F4F3EE] px-1.5 py-0.5 text-[11.5px] text-[#141414]">
                    {row.expected}
                  </code>
                </td>
                <td className="px-4 py-3">
                  <Verdict actual={row.gemma} expected={row.expected} />
                </td>
                <td className="px-4 py-3">
                  <Verdict actual={row.canvasGate} expected={row.expected} />
                </td>
                <td className="px-4 py-3">
                  <code className="text-[11.5px] text-[#7A7973]">{row.gate}</code>
                </td>
                <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-[#52524E]">
                  {row.seconds}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
