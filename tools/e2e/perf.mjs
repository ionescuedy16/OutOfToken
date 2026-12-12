// Separates JS cost from (software) GPU cost: tiny viewport vs normal viewport, plus a JS frame-time probe.
import { chromium } from 'playwright-core';

const browser = await chromium.launch({
  executablePath: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  headless: true,
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist'],
});
for (const [w, h] of [[640, 400], [1680, 960]]) {
  const page = await browser.newPage({ viewport: { width: w, height: h } });
  await page.goto('http://localhost:5173/', { waitUntil: 'networkidle' });
  await page.waitForSelector('canvas');
  await page.evaluate(() => window.__crowdos.setState({ graphics: 'low' }));
  await page.waitForTimeout(7000);
  await page.evaluate(() => window.__crowdos.setState({ playing: true, speed: 2 }));
  await page.waitForTimeout(4000);
  const r = await page.evaluate(() => new Promise((res) => {
    const t0 = performance.now(); let n = 0; let longest = 0; let last = t0;
    const f = () => { const t = performance.now(); longest = Math.max(longest, t - last); last = t; if (++n < 40) requestAnimationFrame(f); else res({ fps: (n / (t - t0)) * 1000, longest }); };
    requestAnimationFrame(f);
  }));
  console.log(`${w}x${h}`, JSON.stringify(r));
  await page.close();
}
await browser.close();
const t = Date.now();
const res = await fetch('http://127.0.0.1:8000/api/optimize', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ performanceId: 'p4' }) });
const j = await res.json();
console.log('optimize', res.status, `${Date.now() - t} ms`, j.candidates?.length, JSON.stringify(j.candidates?.slice(0, 3)));
