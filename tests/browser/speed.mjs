// How much there is to load, how long it takes and how much work a level is, on a processor slowed down six times.
import path from 'node:path';
import { chromium } from 'playwright';
import { serve } from './serve.mjs';

const root = path.join(import.meta.dirname, '../..');
const site = await serve(path.join(root, 'dist'), path.join(root, 'server/Caddyfile.example'));
const browser = await chromium.launch();
const SLOW = 6;

async function fresh(options) {
  const context = await browser.newContext(options);
  const page = await context.newPage(), cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: SLOW });
  return { page, cdp, context };
}

{
  const { page, cdp, context } = await fresh({ viewport: { width: 390, height: 760 }, deviceScaleFactor: 3 });
  // A slow mobile connection.
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: 1.6e6 / 8, uploadThroughput: 75e4 / 8 });
  let bytes = 0;
  cdp.on('Network.loadingFinished', e => { bytes += e.encodedDataLength; });
  const start = Date.now();
  await page.goto(`http://localhost:${site.port}/game/`);
  await page.waitForFunction(() => window.kye && kye.store && kye.store.imported && document.getElementById('level-name').textContent);
  console.log(`load: ${(bytes / 1000).toFixed(0)} kB, ready to play after ${Date.now() - start} ms (1.6 Mbit/s, 150 ms, processor ${SLOW} times slower)`);
  await context.close();
}

for (const [name, options] of [['phone 390 × 760 at 3×', { viewport: { width: 390, height: 760 }, deviceScaleFactor: 3 }], ['screen 1920 × 1080', { viewport: { width: 1920, height: 1080 } }]]) {
  const { page, cdp, context } = await fresh(options);
  await page.goto(`http://localhost:${site.port}/game/`);
  await page.waitForFunction(() => window.kye && kye.store && kye.store.imported && document.getElementById('level-name').textContent);
  // The levels with the most that moves.
  const busy = await page.evaluate(() => kye.keys.map(k => [k, (kye.levels[k].match(/[TEC~[LRUDAF#%]/g) || []).length]).sort((a, b) => b[1] - a[1]).slice(0, 2).map(x => x[0]));
  await cdp.send('Performance.enable');
  for (const key of ['first', ...busy]) {
    await page.evaluate(k => kye.playKey(k), key);
    await page.waitForTimeout(500);
    const read = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m => [m.name, m.value]));
    const before = await read();
    const r = await page.evaluate(() => new Promise(done => {
      const gaps = [], from = performance.now(), steps = kye.world().elapsed;
      let last = from;
      requestAnimationFrame(function next(now) {
        gaps.push(now - last);
        last = now;
        if (now - from < 5000) requestAnimationFrame(next);
        else done({ frames: gaps.length, gap: gaps.slice(1).sort((a, b) => a - b)[Math.floor(gaps.length * 0.99) - 1], steps: kye.world().elapsed - steps, time: now - from, over: kye.world().state });
      });
    }));
    const after = await read(), wall = after.Timestamp - before.Timestamp;
    console.log(`${name}, ${key}: ${(r.frames / r.time * 1000).toFixed(1)} frames/s, 99% within ${r.gap.toFixed(1)} ms, main thread busy ${((after.TaskDuration - before.TaskDuration) / wall * 100).toFixed(0)}%, ${(r.steps / r.time * 1000).toFixed(1)} steps/s${r.over === 'playing' ? '' : ' (' + r.over + ')'}`);
  }
  await context.close();
}
await browser.close();
site.close();
process.exit();
