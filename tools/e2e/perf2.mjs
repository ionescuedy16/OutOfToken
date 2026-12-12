// Frame-cost breakdown: measures fps (small viewport, so software-GPU fill cost is minor) as layers are switched off.
import { chromium } from 'playwright-core';

const browser = await chromium.launch({
  executablePath: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  headless: true,
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist'],
});
const page = await browser.newPage({ viewport: { width: 480, height: 320 } });
await page.goto('http://localhost:5173/', { waitUntil: 'networkidle' });
await page.waitForSelector('canvas');
await page.evaluate(() => window.__crowdos.setState({ graphics: 'low' }));
await page.waitForTimeout(7000);
const measure = () => page.evaluate(() => new Promise((res) => {
  const t0 = performance.now(); let n = 0;
  const f = () => { if (++n < 30) requestAnimationFrame(f); else res(Math.round((n / (performance.now() - t0)) * 10000) / 10); };
  requestAnimationFrame(f);
}));
const off = { density: false, occupancy: false, movement: false, waiting: false, stageDemand: false, utilization: false, congestion: false, poi: false };
const steps = [
  ['baseline (default layers)', () => {}],
  ['all layers off', () => window.__crowdos.setState({ layers: { density: false, occupancy: false, movement: false, waiting: false, stageDemand: false, utilization: false, congestion: false, poi: false } })],
  ['camera far (top)', () => window.__crowdos.getState().requestCamera({ kind: 'top' })],
];
for (const [name, fn] of steps) {
  await page.evaluate(fn);
  await page.waitForTimeout(2500);
  console.log(name, await measure());
}
const prof = await page.evaluate(() => {
  const r = window.__r3fStats; return r ?? null;
});
console.log('stats', prof, JSON.stringify(off).length);
await browser.close();
