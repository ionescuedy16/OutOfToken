// Screenshots of the path network (top view, iso view and a close-up of the promenade).
import { chromium } from 'playwright-core';

const URL = process.env.URL ?? 'http://localhost:5173/';
const out = process.argv[2] ?? 'paths';
const browser = await chromium.launch({
  executablePath: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  headless: true,
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 760 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto(URL, { waitUntil: 'networkidle' });
await page.waitForSelector('canvas', { timeout: 30000 });
await page.waitForTimeout(7000);
const S = (fn) => page.evaluate(fn);
await page.screenshot({ path: `${out}-iso.png` });
await S(() => window.__crowdos.getState().requestCamera({ kind: 'top' }));
await page.waitForTimeout(3500);
await page.screenshot({ path: `${out}-top.png` });
await S(() => window.__crowdos.getState().requestCamera({ kind: 'focus', zoneId: 'promenade' }));
await page.waitForTimeout(3500);
await page.screenshot({ path: `${out}-promenade.png` });
console.log('ERRORS', errors.length ? errors.join('\n') : 'none');
await browser.close();
