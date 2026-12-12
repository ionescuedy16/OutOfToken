// Acceptance flows: scenario comparison, optimiser, lineup change, editor, graphics presets.
import { chromium } from 'playwright-core';

const URL = process.env.URL ?? 'http://localhost:5173/';
const out = process.argv[2] ?? 'flows';
const browser = await chromium.launch({
  executablePath: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  headless: true,
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist'],
});
const page = await browser.newPage({ viewport: { width: 1680, height: 960 } });
const errors = [];
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto(URL, { waitUntil: 'networkidle' });
await page.waitForSelector('canvas');
await page.waitForTimeout(6000);
const S = (fn, a) => page.evaluate(fn, a);
const ok = (name, cond, extra = '') => console.log(`${cond ? 'PASS' : 'FAIL'} ${name} ${extra}`);

// 1. popularity change affects demand (via the real UI flow: lineup editor -> re-simulate)
const before = await S(() => window.__crowdos.getState().sim.summary.performances.find((p) => p.id === 'p3').meanAttendance);
await S(() => { const s = window.__crowdos.getState(); window.__crowdos.setState({ lineup: { ...s.lineup, performances: s.lineup.performances.map((p) => p.id === 'p3' ? { ...p, popularity: 15 } : p) }, lineupDirty: true }); });
await page.click('button:has-text("Scenarios")');
await page.click('button:has-text("Apply changes & re-simulate")');
await page.waitForFunction(() => !window.__crowdos.getState().simBusy && !window.__crowdos.getState().lineupDirty, null, { timeout: 30000 });
const after = await S(() => window.__crowdos.getState().sim.summary.performances.find((p) => p.id === 'p3').meanAttendance);
ok('popularity 85->15 lowers Luna Vega attendance', after < before * 0.7, `${before} -> ${after}`);
await S(() => { const s = window.__crowdos.getState(); window.__crowdos.setState({ lineup: { ...s.lineup, performances: s.lineup.performances.map((p) => p.id === 'p3' ? { ...p, popularity: 85 } : p) } }); });
await S(() => window.__crowdos.getState().runSimulation());

// 2. schedule change + comparison (Nova Pulse 21:00 vs 23:00 is the default B change)
await page.click('button:has-text("Compare & optimise")');
await page.click('button:has-text("Run comparison")');
await page.waitForFunction(() => !!window.__crowdos.getState().compare, null, { timeout: 60000 });
const cmp = await S(() => { const c = window.__crowdos.getState().compare; const ai = c.a.zones.findIndex((z) => z.id === 'arena'); return { a: c.a.frames.occ[285][ai], b: c.b.frames.occ[285][ai], diff: c.diff, consA: c.a.conservationOk, consB: c.b.conservationOk }; });
ok('moving Nova Pulse to 23:00 lowers arena at 21:45', cmp.b < cmp.a, `${cmp.a} -> ${cmp.b}`);
ok('both scenarios conserve population', cmp.consA && cmp.consB);
console.log('diff', JSON.stringify(cmp.diff));
await page.click('button:has-text("Difference map")');
await S(() => { const s = window.__crowdos.getState(); s.setTime(285); s.requestCamera({ kind: 'top' }); });
await page.waitForTimeout(3500);
await page.screenshot({ path: `${out}-compare.png` });

// 3. optimiser
await page.click('button:has-text("Find best slot")');
await page.waitForSelector('.card:has-text("Lineup optimiser") tbody tr', { timeout: 90000 });
const rows = await page.locator('.card:has-text("Lineup optimiser") tbody tr').count();
ok('optimiser returns ranked slots', rows > 0, `${rows} rows`);
await page.click('button:has-text("Exit")');

// 4. editor: unlock, add temp attraction, move a zone, re-simulate
await page.click('button:has-text("Edit Map")');
await page.fill('input[placeholder="Editor token"]', 'demo-editor-token');
await page.click('button:has-text("Unlock")');
await page.waitForSelector('button:has-text("Re-simulate with this layout")', { timeout: 10000 });
await S(() => { const s = window.__crowdos.getState(); s.select('lidl_store'); });
await page.waitForTimeout(300);
await page.click('button[title="Delete temporary attraction"]').catch(() => {});
const z0 = await S(() => window.__crowdos.getState().layout.zones.find((z) => z.id === 'lidl_store').polygon[0][0]);
await page.locator('.card .icon').nth(3).click(); // move right
const z1 = await S(() => window.__crowdos.getState().layout.zones.find((z) => z.id === 'lidl_store').polygon[0][0]);
ok('editor moves zone', z1 === z0 + 8, `${z0} -> ${z1}`);
await page.click('.seg button:has-text("Add")');
const box = await page.locator('.viewport canvas').boundingBox();
await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
await page.waitForTimeout(500);
const temp = await S(() => window.__crowdos.getState().layout.zones.filter((z) => z.temporary).length);
ok('editor adds temporary attraction', temp === 1);
await page.click('button:has-text("Re-simulate with this layout")');
await page.waitForFunction(() => !window.__crowdos.getState().simBusy, null, { timeout: 30000 });
const simHasTemp = await S(() => window.__crowdos.getState().sim.zones.some((z) => z.id.startsWith('temp_')));
ok('simulation includes temporary attraction', simHasTemp);
await page.fill('input[value="my-scenario-layout"]', 'e2e-layout');
await page.click('button:has-text("Save layout")');
await page.waitForSelector('text=Saved', { timeout: 10000 }).catch(() => {});
const saved = await (await fetch('http://127.0.0.1:8000/api/layouts')).json();
ok('layout saved via API', saved.some((l) => l.id === 'e2e-layout'));
await page.screenshot({ path: `${out}-editor.png` });
await page.click('button:has-text("Reset to reference")');
const ref = await S(() => window.__crowdos.getState().layout.zones.some((z) => z.temporary));
ok('reset to reference removes edits', !ref);
await fetch('http://127.0.0.1:8000/api/layouts/e2e-layout', { method: 'DELETE', headers: { 'X-CrowdOS-Editor-Token': 'demo-editor-token' } });
await page.click('button:has-text("Edit Map")');

// 5. graphics presets change agent count
for (const p of ['low', 'ultra']) {
  await S((pp) => window.__crowdos.setState({ graphics: pp }), p);
  await page.waitForTimeout(6000);
  const st = await S(() => ({ ratio: document.querySelector('.metrics')?.textContent?.match(/1 agent ≈ ([\d.]+)/)?.[1], fps: document.querySelector('.fps')?.textContent }));
  console.log('preset', p, JSON.stringify(st));
}
await page.screenshot({ path: `${out}-ultra.png` });
console.log('ERRORS', errors.length ? [...new Set(errors)].slice(0, 10).join('\n') : 'none');
await browser.close();
