// 1) API down: map must still load with the cached reference simulation.
// 2) No WebGL: the simplified 2D fallback must render and stay interactive.
import { chromium } from 'playwright-core';

const exe = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const mode = process.argv[2] ?? 'offline';
const args = mode === 'nowebgl'
  ? ['--disable-gpu', '--disable-software-rasterizer', '--disable-webgl', '--disable-3d-apis']
  : ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'];
const browser = await chromium.launch({ executablePath: exe, headless: true, args });
const page = await browser.newPage({ viewport: { width: 1680, height: 960 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto('http://localhost:5173/', { waitUntil: 'networkidle' });
await page.waitForTimeout(8000);
const st = await page.evaluate(() => { const s = window.__crowdos.getState(); return { online: s.backendOnline, src: s.simSource, err: s.simError, agents: s.agentStats, steps: s.sim?.steps }; });
console.log(mode, JSON.stringify(st));
console.log('canvas', await page.locator('canvas').count(), 'fallback2d', await page.locator('.fallback2d').count());
if (mode === 'nowebgl') {
  await page.locator('.fallback2d polygon').nth(12).click({ force: true });
  await page.waitForTimeout(500);
  console.log('selected', await page.evaluate(() => window.__crowdos.getState().selected));
}
await page.screenshot({ path: `${mode}.png` });
console.log('ERRORS', errors.length ? errors.join('\n') : 'none');
await browser.close();
