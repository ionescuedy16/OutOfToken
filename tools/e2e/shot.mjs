// Headless acceptance run: loads the digital twin in Microsoft Edge, drives it through the
// dev-only store handle (window.__crowdos), records console errors and takes screenshots.
import { chromium } from 'playwright-core';

const URL = process.env.URL ?? 'http://localhost:5173/';
const out = process.argv[2] ?? 'shots';
const only = process.argv[3] ?? 'all';
const browser = await chromium.launch({
  executablePath: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  headless: true,
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist'],
});
const page = await browser.newPage({ viewport: { width: 1680, height: 960 } });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(`[${m.type()}] ${m.text()}`); });
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
await page.goto(URL, { waitUntil: 'networkidle' });
await page.waitForSelector('canvas', { timeout: 30000 });
await page.waitForTimeout(8000);
const S = (fn, arg) => page.evaluate(fn, arg);
const log = (...a) => console.log(...a);

const state = () => S(() => { const s = window.__crowdos.getState(); return { time: s.time, agents: s.agentStats, src: s.simSource, sel: s.selected, panel: s.rightPanel }; });

if (only === 'all' || only === 'iso') {
  await page.screenshot({ path: `${out}-1-iso.png` });
  log('initial', JSON.stringify(await state()));
}
if (only === 'all' || only === 'play') {
  await S(() => window.__crowdos.setState({ speed: 5, playing: true }));
  await page.waitForTimeout(5000);
  await S(() => window.__crowdos.setState({ playing: false }));
  log('after play', JSON.stringify(await state()));
}
if (only === 'all' || only === 'night') {
  await S(() => { const s = window.__crowdos.getState(); s.setTime(300); window.__crowdos.setState({ dayMode: 'night' }); s.requestCamera({ kind: 'focus', zoneId: 'arena' }); });
  await page.waitForTimeout(4000);
  await page.screenshot({ path: `${out}-2-night-arena.png` });
}
if (only === 'all' || only === 'zone') {
  await page.fill('.search input', 'roata');
  await page.waitForTimeout(300);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(3500);
  await S(() => window.__crowdos.setState({ dayMode: 'day' }));
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `${out}-3-zone-panel.png` });
  log('after search', JSON.stringify(await state()));
  log('panel', (await page.locator('.right').textContent().catch(() => '')).slice(0, 700));
}
if (only === 'all' || only === 'top') {
  await S(() => { const s = window.__crowdos.getState(); s.select(null); window.__crowdos.setState({ layers: { ...s.layers, density: true, congestion: true, utilization: true, movement: true } }); s.requestCamera({ kind: 'top' }); });
  await page.waitForTimeout(4000);
  await page.screenshot({ path: `${out}-4-top.png` });
}
if (only === 'all' || only === 'ground') {
  await S(() => { const s = window.__crowdos.getState(); window.__crowdos.setState({ dayMode: 'night' }); s.requestCamera({ kind: 'ground', zoneId: 'center_stage' }); s.setTime(330); });
  await page.waitForTimeout(4500);
  await page.screenshot({ path: `${out}-5-ground.png` });
}
log('FPS', await page.locator('.fps').textContent().catch(() => '?'));
log('ERRORS', errors.length ? [...new Set(errors)].slice(0, 15).join('\n') : 'none');
await browser.close();
