// The game in real browsers, without a server part. Usage: run.mjs [picture folder or -] [part of the names to run, or ! and part of those not to run]
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as playwright from 'playwright';
import { serve } from './serve.mjs';
import { single } from './single.mjs';
import { toLink, fromLink, toFile } from '../../src/share.js';

const root = path.join(import.meta.dirname, '../..');
const version = fs.readFileSync(path.join(root, 'src/version.txt'), 'utf8').trim();
const shots = process.argv[2] === '-' ? '' : process.argv[2], only = process.argv[3] || '';
let failed = 0, passed = 0;
const browsers = {};
const browser = name => (browsers[name] ||= playwright[name].launch({ args: name === 'chromium' ? ['--autoplay-policy=no-user-gesture-required'] : [] }));

async function part(name, engine, options, run) {
  const started = Date.now();
  const site = await serve(path.join(root, 'dist'), path.join(root, 'server/Caddyfile.example'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kye-new-'));
  const context = await (await browser(engine)).newContext({ viewport: { width: 820, height: 600 }, ...options });
  context.setDefaultTimeout(20000);
  // The game tells nothing in a browser that a program drives; here it is to.
  await context.addInitScript(() => Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false, configurable: true }));
  const errors = [];
  const open = async (hash = '') => {
    const page = await context.newPage();
    page.on('pageerror', e => errors.push(e.stack || e.message));
    page.on('console', m => { if (m.type() === 'error' && !/404|Failed to load resource/.test(m.text())) errors.push(m.text()); });
    await page.goto(`http://localhost:${site.port}/game/${hash}`);
    await page.waitForFunction(() => window.kye && kye.store && kye.store.imported && document.getElementById('level-name').textContent);
    return page;
  };
  try {
    await run({ context, open, site, errors, dir });
    assert.deepEqual(errors, []);
    passed++;
    console.log(`ok   ${engine}: ${name} (${((Date.now() - started) / 1000).toFixed(1)} s)`);
  } catch (e) {
    failed++;
    console.log(`FAIL ${engine}: ${name}\n${e.stack}\n${errors.join('\n')}`);
  }
  await context.close();
  site.close();
  fs.rmSync(dir, { recursive: true, force: true });
}

const board = (...lines) => Array.from({ length: 20 }, (_, y) => (y === 0 || y === 19 ? '5'.repeat(30) : ('5' + (lines[y - 1] || '')).padEnd(29) + '5'));
const play = (page, rows) => page.evaluate(r => kye.play({ name: 'Test', hint: 'hint', message: 'Well done', rows: r }, 'link'), rows);
const top = page => page.evaluate(() => { const all = [...document.querySelectorAll('.screen')].filter(e => !e.hidden); return all.length ? all[all.length - 1].id : 'game'; });
const until = async (page, id) => page.waitForFunction(want => { const all = [...document.querySelectorAll('.screen')].filter(e => !e.hidden); return (all.length ? all[all.length - 1].id : 'game') === want; }, id, { timeout: 20000 });
// A replay of the first level is so short that it may be over by now.
const watching = page => page.waitForFunction(() => ['game', 'replay-over'].includes(([...document.querySelectorAll('.screen')].filter(e => !e.hidden).pop() || { id: 'game' }).id));
const best = page => page.evaluate(() => kye.store.best);
// The first level: the diamond is at the bottom, straight below Kye.
const down = async page => {
  await page.keyboard.down('ArrowDown');
  await page.waitForFunction(() => !kye.world || kye.world().state !== 'playing', null, { timeout: 15000 }).catch(() => {});
  await page.keyboard.up('ArrowDown');
};
const finishFirst = async page => {
  await page.evaluate(() => kye.playKey(kye.keys[0]));
  await page.waitForTimeout(250);
  await down(page);
  await until(page, 'complete');
};

const jobs = [];
for (const engine of ['chromium', 'firefox', 'webkit']) {
  jobs.push(['play, finish, unlock and keep', engine, {}, async ({ open, context }) => {
    const page = await open();
    assert.equal(await top(page), 'menu');
    await page.keyboard.press('Enter');
    await until(page, 'game');
    await finishFirst(page);
    assert.deepEqual(Object.keys(await best(page)), ['first']);
    await page.keyboard.press('Enter');
    await until(page, 'game');
    assert.equal(await page.textContent('#level-name'), 'SECOND');
    await page.keyboard.press('n');
    await page.waitForTimeout(100);
    assert.equal(await page.textContent('#level-name'), 'SECOND', 'the third level is locked');
    await page.keyboard.press('p');
    await page.waitForTimeout(100);
    assert.equal(await page.textContent('#level-name'), 'FIRST');
    await page.keyboard.press('Escape');
    await until(page, 'pause');
    // Either copy alone is enough.
    const time = (await best(page)).first;
    await page.evaluate(() => localStorage.removeItem('kye'));
    await page.close();
    const second = await open();
    assert(Math.abs((await best(second)).first - time) <= 10, 'back from the cookie');
    await context.clearCookies();
    await second.close();
    const third = await open();
    assert(Math.abs((await best(third)).first - time) <= 10, 'back from local storage');
    await third.click('[data-go=levels]');
    assert.equal(await third.locator('.level:not(.locked)').count(), 2);
    assert.equal(await third.locator('.level').count(), 512);
    await third.fill('.search', 'emerald');
    assert.equal(await third.locator('.level:visible').count(), 1);
    await third.fill('.search', '');
    await third.locator('.level.locked button').first().click({ force: true });
    assert.equal(await top(third), 'levels');
  }]);

  jobs.push(['touch: pad, swipe, hold and tap', engine, engine === 'firefox' ? { hasTouch: true } : { hasTouch: true, viewport: { width: 390, height: 760 } }, async ({ open }) => {
    const page = await open();
    await page.evaluate(() => { kye.store.settings.pad = 'always'; kye.applySettings(); });
    await play(page, board('', '', '          K', '', '', '', '', '', '                         *'));
    const kye = () => page.evaluate(() => { const t = window.kye.world(); return [t.kye.x, t.kye.y]; });
    // Events made here belong to no real finger.
    await page.evaluate(() => { Element.prototype.setPointerCapture = () => {}; });
    const send = (type, x, y, id = 5) => page.evaluate(([type, x, y, id]) => {
      const target = document.elementFromPoint(x, y) || document.body;
      target.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: 'touch', clientX: x, clientY: y, bubbles: true, cancelable: true, button: 0 }));
    }, [type, x, y, id]);
    const b = await page.locator('#board').boundingBox(), cx = b.x + b.width / 2, cy = b.y + b.height / 2;
    let [x, y] = await kye();
    // A tap to the right of Kye is one step.
    await send('pointerdown', b.x + b.width * 20.5 / 30, b.y + b.height * 3.5 / 20);
    await send('pointerup', b.x + b.width * 20.5 / 30, b.y + b.height * 3.5 / 20);
    await page.waitForFunction(x => window.kye.world().kye.x !== x, x);
    await page.waitForTimeout(150);
    assert.deepEqual(await kye(), [x + 1, y]);
    // A swipe is one step, held it goes on, and turns without lifting the finger.
    await send('pointerdown', cx, cy);
    await send('pointermove', cx + 60, cy + 5);
    await page.waitForFunction(x => window.kye.world().kye.x >= x + 4, x);
    await send('pointermove', cx + 62, cy + 70);
    await page.waitForTimeout(150);
    await send('pointerup', cx + 62, cy + 70);
    const [x3, y3] = await kye();
    assert(y3 < y, 'turned down');
    await page.waitForTimeout(300);
    assert.deepEqual(await kye(), [x3, y3], 'stops when it is let go');
    const p = await page.locator('#pad').boundingBox();
    await send('pointerdown', p.x + 20, p.y + p.height / 2);
    await page.waitForTimeout(60);
    await send('pointerup', p.x + 20, p.y + p.height / 2);
    await page.waitForTimeout(150);
    assert.deepEqual(await kye(), [x3 - 1, y3]);
    // Real taps, quickly one after the other: each is a step, and the browser does nothing of its own with them.
    await page.evaluate(() => { window.taps = []; addEventListener('touchend', e => window.taps.push(e.defaultPrevented || !e.cancelable)); });
    const right = [b.x + b.width * 26.5 / 30, b.y + b.height * (19.5 - y3) / 20], [x4, y4] = await kye();
    for (let i = 0; i < 4; i++) { await page.touchscreen.tap(...right); await page.waitForTimeout(100); }
    await page.waitForTimeout(200);
    assert.deepEqual(await kye(), [x4 + 4, y4], 'four quick taps');
    for (let i = 0; i < 4; i++) { await page.touchscreen.tap(p.x + 20, p.y + p.height / 2); await page.waitForTimeout(100); }
    await page.waitForTimeout(200);
    assert.deepEqual(await kye(), [x4, y4], 'four quick taps on an arrow');
    const bar = await page.locator('#title').boundingBox();
    await page.touchscreen.tap(bar.x + bar.width / 2, bar.y + 5); // not close to a button, which Chromium would take it for
    await page.touchscreen.tap(p.x - 10, p.y + 10);
    assert.deepEqual(await page.evaluate(() => window.taps), Array(10).fill(true));
    await page.locator('#menu-button').tap();
    await page.waitForFunction(() => document.getElementById('pause'));
    assert.equal(await top(page), 'pause', 'buttons work as ever');
  }]);
}

// Also where the browser lets people zoom whatever the page says in its head, as on an iPhone: there the style and the listeners do it.
for (const head of [true, false]) jobs.push([`no zoom with two fingers${head ? '' : ', by style'}`, 'chromium', { hasTouch: true, isMobile: true, viewport: { width: 390, height: 760 }, locale: 'en', serviceWorkers: 'block' }, async ({ open, context }) => {
  if (!head) await context.route(url => url.pathname === '/game/', async r => {
    const answer = await r.fetch(), body = await answer.text(), without = body.replace(', maximum-scale=1, user-scalable=no', '');
    assert(without.length < body.length);
    await r.fulfill({ response: answer, body: without });
  });
  const page = await open(), cdp = await context.newCDPSession(page);
  const pinch = async () => {
    const touch = (type, k) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: k ? [{ x: 195 - k, y: 380, id: 1 }, { x: 195 + k, y: 380, id: 2 }] : [] });
    await touch('touchStart', 30);
    for (let k = 40; k <= 150; k += 10) { await touch('touchMove', k); await page.waitForTimeout(16); }
    await touch('touchEnd');
    await page.waitForTimeout(150);
    return page.evaluate(() => visualViewport.scale);
  };
  assert.equal(await pinch(), 1, 'main menu');
  for (const to of ['levels', 'settings', 'help']) {
    await page.evaluate(id => document.querySelector(`#menu [data-go=${id}]`).click(), to);
    await page.waitForTimeout(300);
    assert.equal(await pinch(), 1, to);
    await page.evaluate(() => { kye.toMenu(); });
  }
  await page.evaluate(() => { kye.playKey('first'); });
  await page.waitForTimeout(300);
  assert.equal(await pinch(), 1, 'level');
  await page.evaluate(() => { kye.toMenu(); kye.playKey('first'); });
  await page.waitForTimeout(300);
  await page.evaluate(() => { document.getElementById('menu-button').click(); });
  await until(page, 'pause');
  assert.equal(await pinch(), 1, 'pause menu');
  if (head) return;
  // The same pinch does zoom a page that allows it.
  await page.evaluate(() => {
    for (const e of document.querySelectorAll('*')) if (e.style) e.style.setProperty('touch-action', 'auto', 'important');
    addEventListener('touchmove', e => e.stopImmediatePropagation(), true);
  });
  assert(await pinch() > 1.5, 'the test itself');
}]);

for (const engine of ['firefox', 'webkit']) jobs.push(['two fingers are stopped', engine, { hasTouch: true }, async ({ open }) => {
  const page = await open();
  assert.deepEqual(await page.evaluate(() => ['gesturestart', 'gesturechange'].map(type => { const e = new Event(type, { bubbles: true, cancelable: true }); document.querySelector('#menu .tiles').dispatchEvent(e); return e.defaultPrevented; })), [true, true]);
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('body, #menu, #menu button, #game')].map(e => getComputedStyle(e).touchAction).filter(v => !/^pan-x pan-y$|^pan-y pan-x$/.test(v))), []);
}]);

jobs.push(['starts and plays without a network', 'chromium', {}, async ({ open, context, site }) => {
  const page = await open();
  await page.evaluate(() => navigator.serviceWorker.ready);
  await finishFirst(page);
  await page.close();
  await context.setOffline(true);
  site.close();
  const page2 = await open();
  assert.deepEqual(Object.keys(await best(page2)), ['first']);
  await page2.click('[data-go=play]');
  await until(page2, 'game');
  assert.match(await page2.evaluate(() => fetch('legal/NOTICE.txt').then(r => r.text())), /Based on Kye by Geoff Woollams/);
}]);

// The same game with another program and another date, as the site has it after an update.
const newer = (from, to) => {
  fs.cpSync(from, to, { recursive: true });
  const main = fs.readdirSync(path.join(to, 'assets')).find(f => /^main-.*\.js$/.test(f)), next = main.replace(/-\w{10}/, '-0123456789');
  const change = (file, f) => { for (const e of ['.br', '.gz']) fs.rmSync(path.join(to, file + e), { force: true }); fs.writeFileSync(path.join(to, file), f(fs.readFileSync(path.join(to, file), 'utf8'))); };
  fs.renameSync(path.join(to, 'assets', main), path.join(to, 'assets', next));
  change('assets/' + next, s => { assert(s.includes(version)); return s.replaceAll(version, '2099.01.01'); });
  change('index.html', s => s.replace(main, next));
  change('sw.js', s => s.replace(main, next).replace(/kye-web-/, 'kye-web-n'));
  fs.rmSync(path.join(to, 'assets', main + '.br'), { force: true });
  fs.rmSync(path.join(to, 'assets', main + '.gz'), { force: true });
};
const shownVersion = page => page.evaluate(async () => { const src = document.querySelector('script[src^="assets/"]').getAttribute('src'); return src.includes('0123456789') ? 'new' : 'old'; });
const kept = page => page.evaluate(async () => { await navigator.serviceWorker.ready; for (let n = 0; n < 100 && !navigator.serviceWorker.controller; n++) await new Promise(ok => setTimeout(ok, 50)); });
const back = page => page.evaluate(() => { kye.update.asked = 0; document.dispatchEvent(new Event('visibilitychange')); });

for (const engine of ['chromium', 'firefox', 'webkit']) jobs.push(['a new version is played at the next start', engine, {}, async ({ open, site, dir }) => {
  const page = await open();
  await kept(page);
  site.requests.length = 0;
  await page.reload();
  await page.waitForFunction(() => window.kye && kye.update);
  assert.equal(await shownVersion(page), 'old');
  assert.deepEqual(site.requests.filter(r => r.startsWith('/game/assets/')), [], 'nothing is loaded again without a new version');
  newer(path.join(root, 'dist'), dir);
  site.use(dir);
  await page.close();
  const next = await open();
  assert.equal(await shownVersion(next), 'new');
}]);

jobs.push(['a new version that cannot be had, and a slow site', 'chromium', {}, async ({ open, site, dir }) => {
  const page = await open();
  await kept(page);
  await page.close();
  newer(path.join(root, 'dist'), dir);
  const main = path.join(dir, 'assets', fs.readdirSync(path.join(dir, 'assets')).find(f => /^main-.*\.js$/.test(f)));
  fs.renameSync(main, main + '.away');
  fs.renameSync(path.join(dir, 'sw.js'), path.join(dir, 'sw.away'));
  site.use(dir);
  const second = await open();
  assert.equal(await shownVersion(second), 'old', 'without its program');
  await second.close();
  fs.renameSync(main + '.away', main);
  site.slow(3000);
  const started = Date.now(), third = await open();
  assert.equal(await shownVersion(third), 'old', 'a site that takes too long');
  assert(Date.now() - started < 2900, 'waits a second at most');
  await third.close();
  site.slow(0);
  await new Promise(ok => setTimeout(ok, 3000)); // the slow answer is over
  assert.equal(await shownVersion(await open()), 'new');
}]);

for (const engine of ['chromium', 'firefox', 'webkit']) jobs.push(['a new version while the game is open', engine, {}, async ({ open, site, dir }) => {
  const page = await open();
  await kept(page);
  await back(page);
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => kye.update.ready), false, 'the same version');
  await page.evaluate(() => kye.playKey(kye.keys[0]));
  await until(page, 'game');
  newer(path.join(root, 'dist'), dir);
  site.use(dir);
  await back(page);
  await page.waitForFunction(() => kye.update.ready);
  await page.waitForTimeout(300);
  assert.equal(await shownVersion(page), 'old', 'not in the middle of a level');
  assert.equal(await top(page), 'game');
  await down(page);
  await until(page, 'complete');
  assert.equal(await shownVersion(page), 'old', 'the result stays');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('script[src*="0123456789"]') && window.kye && kye.update && document.getElementById('level-name').textContent === 'SECOND');
  await until(page, 'game');
  assert.deepEqual(Object.keys(await best(page)), ['first']);
  // It goes on once only.
  await page.reload();
  await page.waitForFunction(() => window.kye && kye.update);
  assert.equal(await top(page), 'menu');
}]);

jobs.push(['a new version on the main menu, and with a level in the editor', 'chromium', {}, async ({ open, site, dir }) => {
  const page = await open(), other = await open();
  await kept(page);
  await other.click('[data-go=editor]');
  await until(other, 'editor');
  await other.evaluate(() => { const { level } = kye.editor; kye.editor.set({ ...level, name: 'MINE' }); });
  newer(path.join(root, 'dist'), dir);
  site.use(dir);
  await back(page);
  await page.waitForFunction(() => document.querySelector('script[src*="0123456789"]') && window.kye && kye.update);
  assert.equal(await top(page), 'menu');
  await back(other);
  await other.waitForFunction(() => kye.update.ready);
  await other.waitForTimeout(300);
  assert.equal(await shownVersion(other), 'old');
  assert.equal(await other.evaluate(() => kye.editor.level.name), 'MINE');
}]);

jobs.push(['a hidden tab stops the game', 'chromium', {}, async ({ open }) => {
  const page = await open();
  await play(page, board('K', '', '*'));
  await page.waitForTimeout(300);
  await page.evaluate(() => { Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
  assert.equal(await top(page), 'pause');
  const before = await page.evaluate(() => kye.world().elapsed);
  await page.waitForTimeout(500);
  await page.evaluate(() => { Object.defineProperty(document, 'hidden', { value: false, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
  assert.equal(await page.evaluate(() => kye.world().elapsed), before);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(500);
  const steps = await page.evaluate(() => kye.world().elapsed) - before;
  assert(steps > 15 && steps < 60, steps + ' steps in half a second');
}]);

jobs.push(['editor: build, play, link, K64, file', 'chromium', { permissions: ['clipboard-read', 'clipboard-write'], acceptDownloads: true }, async ({ open }) => {
  const page = await open();
  await page.click('[data-go=editor]');
  // Without diamonds it can be played, and that is said.
  await page.click('#editor >> text=Play');
  await until(page, 'game');
  assert.match(await page.textContent('#note'), /not completed/);
  await page.keyboard.press('Escape');
  await page.click('text=Back to the editor');
  assert.equal(await page.textContent('#editor .count'), '0 diamonds');
  const b = await page.locator('#editor .area canvas').boundingBox();
  const at = (x, y) => page.mouse.click(b.x + (x + 0.5) * b.width / 30, b.y + (y + 0.5) * b.height / 20);
  await at(9, 9);
  await at(5, 5); // Kye moves
  await page.click('#items [aria-label=Diamond]');
  await at(6, 5);
  await at(0, 0); // not on the border
  await page.click('#items [aria-label=Tracker]');
  await at(20, 15);
  await page.keyboard.press('Control+z');
  const rows = await page.evaluate(() => kye.editor.level.rows);
  assert.equal(rows.join('').replace(/[ 5]/g, ''), 'K*');
  assert.equal(rows[5].slice(5, 7), 'K*');
  assert.equal(await page.textContent('#editor .count'), '1 diamond');
  await page.click('#editor button:text-is("Level options")');
  await page.getByLabel('Name').fill('Made <b>here</b>');
  await page.getByLabel('Text at the end').fill('Yes!');
  await page.click('text=Copy a link');
  const link = await page.evaluate(() => navigator.clipboard.readText());
  await page.click('text=Copy as K64');
  const k64 = await page.evaluate(() => navigator.clipboard.readText());
  await page.getByLabel('Time limit').fill('90');
  await page.getByLabel('Visible squares').fill('4');
  await page.locator('#level-menu').getByLabel('Lives').selectOption('1');
  await page.click('#level-menu >> text="Done"');
  const save = async what => {
    await page.click('#editor >> text="Save"');
    const [d] = await Promise.all([page.waitForEvent('download'), what ? page.click(`text=${what}`) : page.keyboard.press('Enter')]);
    return d;
  };
  const download = await save();
  assert.equal(download.suggestedFilename(), 'Made bhereb.k64');
  const older = { name: 'older.kye', mimeType: 'text/plain', buffer: Buffer.from(toFile([await page.evaluate(() => kye.editor.level)])) };
  await page.click('#editor >> text="Save"');
  assert.deepEqual(await page.locator('#save button').allTextContents(), ['Save as file', 'Keep in this browser', 'Cancel'], 'no account here');
  await page.click('text=Keep in this browser');
  assert.match(await page.textContent('.screen:not([hidden]) >> text=It can get lost'), /cleared/);
  assert(await page.locator('#editor').isVisible(), 'the editor stays behind both');
  await page.click('.box >> text="Cancel" >> nth=-1');
  assert.deepEqual([await top(page), await page.evaluate(() => kye.store.mine.length)], ['save', 0]);
  await page.click('text=Keep in this browser');
  await page.click('.box .orange:text-is("Keep in this browser")');
  await page.click('#editor >> text="New"');
  assert.equal(await page.textContent('#editor h2'), 'MYLEVEL');
  await page.click('#editor >> text="Open"');
  await page.click('text=My levels');
  await page.waitForFunction(() => document.querySelector('#mine .level canvas.map').width > 0);
  await page.click('#mine .level button');
  assert.deepEqual(await page.evaluate(() => kye.editor.level.options), { time: 90, lives: 1, sight: 4 });
  await page.click('#editor >> text=Play');
  await until(page, 'game');
  await page.keyboard.press('ArrowRight');
  await until(page, 'complete');
  assert.match(await page.textContent('#complete'), /Yes!/);
  await page.click('text=Back to the editor');
  assert.equal(await top(page), 'editor');
  assert.deepEqual(await best(page), {});

  const other = await open(link.slice(link.indexOf('#')));
  await until(other, 'game');
  assert.equal(await other.textContent('#level-name'), 'Made <b>here</b>');
  await other.keyboard.press('Escape');
  await other.click('text=Main menu');
  await other.click('[data-go=levels]');
  await other.click('text="Open"');
  await other.locator('.box input').fill(k64);
  await other.click('.box >> text="Open"');
  await until(other, 'game');
  assert.equal(await other.textContent('#level-name'), 'Made <b>here</b>');
  await other.keyboard.press('Escape');
  await other.click('text=Main menu');
  await other.click('[data-go=levels]');
  await other.click('text="Open"');
  for (const [file, time] of [[await download.path(), '01:30'], [older, '']]) {
    const [chooser] = await Promise.all([other.waitForEvent('filechooser'), other.click('text=Choose a file')]);
    await chooser.setFiles(file);
    await until(other, 'game');
    assert.equal(await other.textContent('#level-name'), 'Made <b>here</b>');
    assert.match(await other.textContent('#time'), time ? /^01:(30|29)$/ : /^00:0\d$/);
    assert.equal(await other.locator('#lives i').count(), time ? 1 : 3);
    await other.keyboard.press('Escape');
    await other.click('text=Main menu');
    await other.click('[data-go=levels]');
    await other.click('text="Open"');
  }
  // Nonsense in a link says so.
  const bad = await open('#level=AAAA');
  assert.match(await bad.textContent('#note'), /does not hold a level/);
}]);

jobs.push(['time limits and lives', 'chromium', {}, async ({ open }) => {
  const page = await open();
  const rules = (options, ...lines) => page.evaluate(([rows, options]) => kye.play({ name: 'Rules', hint: '', message: '', rows, options }, 'link'), [board(...lines), options]);
  const soon = () => page.evaluate(() => { const w = kye.world(); w.elapsed = w.limit - 30; });
  await rules({ time: 65 }, 'K', '', '*');
  assert.match(await page.textContent('#time'), /^01:0[45]$/);
  await soon();
  await page.waitForFunction(() => document.getElementById('time').classList.contains('low'));
  await until(page, 'failed');
  assert.match(await page.textContent('#failed'), /Time ran out!/);
  await page.keyboard.press('Enter');
  await until(page, 'game');
  assert.match(await page.textContent('#time'), /^01:0[45]$/, 'starts again');
  await rules({ time: 65, survive: true, lives: 0 }, 'K');
  assert.doesNotMatch(await page.textContent('#note'), /not completed/);
  assert.equal(await page.textContent('#lives'), '∞');
  await page.evaluate(() => kye.world().kill());
  await soon();
  await until(page, 'complete');
  assert.match(await page.textContent('#complete'), /You survived!/);
  await rules({ lives: 1 }, 'K', '', '*');
  assert.match(await page.textContent('#time'), /^00:0[01]$/, 'goes up without a limit');
  await page.evaluate(() => { kye.world().elapsed = 61 * 60 - 20; });
  await page.waitForFunction(() => document.getElementById('time').textContent === '01:01');
  assert.equal(await page.getAttribute('#time', 'class'), 'up');
  await page.evaluate(() => kye.world().kill());
  await until(page, 'failed');
}]);

for (const engine of ['chromium', 'firefox', 'webkit']) jobs.push(['turning a phone in a level', engine, { viewport: { width: 390, height: 844 } }, async ({ open }) => {
  const page = await open();
  await play(page, board('K', '', '*'));
  const fills = (w, h) => page.waitForFunction(([w, h]) => { const r = document.getElementById('board').getBoundingClientRect(); return innerWidth === w && r.left >= 0 && r.top >= 0 && r.right <= w && r.bottom <= h && Math.max(r.width / w, r.height / h) > 0.8; }, [w, h]);
  await fills(390, 844);
  await page.setViewportSize({ width: 844, height: 390 });
  await fills(844, 390);
  assert.equal(await top(page), 'game', 'it goes on');
  await page.setViewportSize({ width: 390, height: 844 });
  await fills(390, 844);
}]);

jobs.push(['move limit and darkness', 'chromium', {}, async ({ open }) => {
  const page = await open();
  const rules = (options, ...lines) => page.evaluate(([rows, options]) => kye.play({ name: 'Rules', hint: '', message: '', rows, options }, 'link'), [board(...lines), options]);
  const shade = (x, y) => page.evaluate(([x, y]) => { const c = document.getElementById('board'), s = c.width / 30; return c.getContext('2d').getImageData((x + 0.5) * s, (y + 0.5) * s, 1, 1).data[0]; }, [x, y]);
  await rules({ moves: 2, sight: 3 }, '', '', 'K', '', '      *');
  await page.waitForTimeout(100);
  assert.match(await page.textContent('#note'), /2 moves, darkness/);
  assert.equal(await page.textContent('#moves'), '2 moves');
  assert.deepEqual([await shade(4, 3), await shade(5, 3)], [255, 12], 'three squares and no more');
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(300);
  assert.equal(await page.textContent('#moves'), '1 move');
  assert.deepEqual([await shade(5, 3), await shade(20, 15)], [255, 12]);
  await page.keyboard.press('ArrowRight');
  await until(page, 'failed');
  assert.match(await page.textContent('#failed'), /No moves left!/);
  await play(page, board('K', '', '*'));
  await page.waitForTimeout(100);
  assert.equal(await page.isVisible('#moves'), false);
  assert.equal(await shade(20, 15), 255);
}]);

for (const engine of ['chromium', 'firefox', 'webkit']) for (const hasTouch of [false, true]) jobs.push(['replays: a ' + (hasTouch ? 'tap' : 'click') + ' stops one and lets it go on', engine, { hasTouch }, async ({ open }) => {
  const page = await open(), at = () => page.evaluate(() => kye.world().elapsed), still = () => page.locator('#still').isVisible();
  const b = await page.locator('#board').boundingBox(), x = b.x + b.width / 3, y = b.y + b.height / 3;
  const tap = () => (hasTouch ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
  const goesOn = async () => { const n = await at(); await page.waitForFunction(n => kye.world().elapsed > n + 5, n); };
  // Kye does nothing in it, for a minute and more.
  await play(page, board('K' + ' '.repeat(27) + '*'));
  assert.equal(await page.evaluate(() => document.getElementById('stage').classList.contains('replay')), false);
  await tap();
  assert.equal(await still(), false, 'only a replay');
  await page.evaluate(() => {
    const bytes = [], number = v => { while (v > 127) { bytes.push(v % 128 + 128); v = Math.floor(v / 128); } bytes.push(v); };
    bytes.push(4); number(5000);
    kye.watch({ level: kye.world().level, seed: 1, steps: 5000, won: false, cheated: false, auto: false, key: '', at: 1, version: '2026.12.28', input: bytes });
  });
  await goesOn();
  await tap();
  await page.waitForFunction(() => !document.getElementById('still').hidden);
  const n = await at();
  await page.waitForTimeout(400);
  assert.equal(await at(), n);
  await tap();
  await goesOn();
  assert.equal(await still(), false);
  // The menu opens over one that stands still, and it goes on from there.
  await tap();
  assert.equal(await still(), true);
  await page.keyboard.press('Escape');
  await until(page, 'pause');
  await page.click('#pause >> text="Resume"');
  await goesOn();
  assert.equal(await still(), false);
  // Another start plays at once.
  await tap();
  await page.keyboard.press('Escape');
  await page.click('#pause >> text="Watch from the start"');
  await goesOn();
  assert.equal(await still(), false);
  // A finger that slides is no tap.
  if (!hasTouch) {
    await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + 60, y); await page.mouse.up();
    assert.equal(await still(), false);
  }
}]);
for (const engine of ['chromium', 'firefox', 'webkit']) jobs.push(['replays: save, watch, pass on', engine, { acceptDownloads: true, serviceWorkers: 'block' }, async ({ open, context }) => {
  const sent = [];
  await context.route('**/api/session.php', r => r.fulfill({ json: { user: null, providers: [], csrf: null, events: '', replays: true } }));
  await context.route('**/api/replay.php', r => { sent.push(r.request().postDataJSON()); return r.fulfill({ json: { ok: true } }); });
  // What the site keeps: number => replay.
  const site = new Map(), watched = [], ways = { on: true }, number = n => 'Abcdefgh' + (10 + n);
  let made = 0;
  await context.route(/\/api\/(save|unsave|watched)\.php$/, r => {
    if (!ways.on) return r.abort();
    const { pid, replay, id, hash } = r.request().postDataJSON(), what = /(\w+)\.php$/.exec(r.request().url())[1];
    assert.match(pid, /^[0-9a-f]{32}$/);
    if (what === 'watched') watched.push(hash);
    if (what === 'unsave') site.delete(id);
    if (what !== 'save') return r.fulfill({ json: { ok: true } });
    const had = [...site].find(e => e[1] === replay), now = had ? had[0] : number(++made);
    site.set(now, replay);
    return r.fulfill({ json: { id: now } });
  });
  await context.route('**/api/saved.php?id=*', r => { const replay = ways.on && site.get(r.request().url().split('=')[1]); return replay ? r.fulfill({ json: { replay } }) : r.fulfill({ status: 404, json: { error: 'not-found' } }); });
  // Every browser has rules of its own about the clipboard, so this one is a stand-in.
  await context.addInitScript(() => {
    const put = async text => { window.copied = text; };
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: put, write: async ([item]) => put(await (await item.getType('text/plain')).text()) } });
  });
  const seen = async (want, what) => { for (let n = 0; n < 60 && !want(); n++) await new Promise(ok => setTimeout(ok, 50)); assert(want(), what); };
  const copied = async (page, n = 0) => {
    await page.evaluate(() => { window.copied = ''; });
    await page.locator('#replays >> text="More"').nth(n).click();
    await page.click('.box >> text="Copy a link"');
    await page.waitForFunction(() => window.copied);
    return page.evaluate(() => window.copied);
  };
  const page = await open();
  await page.waitForFunction(() => kye.account.reached);
  await finishFirst(page);
  const time = (await best(page)).first;
  for (let n = 0; n < 40 && !sent.length; n++) await page.waitForTimeout(50);
  assert.equal(sent.length, 1);
  assert(/^[\w-]{100,3000}$/.test(sent[0].replay) && /^[0-9a-f]{32}$/.test(sent[0].pid));
  await page.click('#complete >> text="Save replay"');
  await seen(() => site.size === 1, 'the site keeps it too');
  await page.click('#complete >> text="Replay saved"');
  await page.click('#complete >> text="Levels"');
  assert.equal(await page.locator('.level >> text="Replays"').count(), 1);
  await page.click('.level >> text="Replays"');
  assert.equal(await page.locator('#replays .level').count(), 1, 'kept once');
  await page.click('#replays .level button');
  await until(page, 'game');
  assert.match(await page.textContent('#level-hint'), /^Replay: completed in 00:0/);
  await page.keyboard.press('ArrowDown'); // changes nothing
  await until(page, 'replay-over');
  assert.doesNotMatch(await page.textContent('#replay-over'), /differently/);
  assert.equal(await page.evaluate(() => Math.round(kye.world().elapsed * 1000 / 60)), time);
  // The replay is short, and could be over before anything outside the page has looked: this looks as soon as it has started.
  await page.evaluate(() => {
    const look = () => { if ([...document.querySelectorAll('.screen')].some(e => !e.hidden)) return requestAnimationFrame(look); document.getElementById('speed').click(); window.again = document.getElementById('speed').textContent; };
    addEventListener('keydown', look, { once: true });
  });
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => window.again);
  assert.equal(await page.evaluate(() => window.again), '2×');
  await until(page, 'replay-over');
  assert.deepEqual(await best(page), { first: time });
  assert.equal(sent.length, 1, 'watching sends no replay');
  const first = site.get(number(1));
  await seen(() => watched.length === 1, 'watching is told');
  assert.equal(watched[0], createHash('sha256').update(first).digest('hex'));

  // A lost level that is not built in, with the pointer.
  await play(page, board('K', '', 'e       T', '', '*'));
  await page.evaluate(() => { kye.world().lives = 1; });
  const b = await page.locator('#board').boundingBox();
  await page.mouse.move(b.x + 8.5 * b.width / 30, b.y + 2.5 * b.height / 20);
  await page.mouse.down({ button: 'right' });
  await page.mouse.up({ button: 'right' });
  await until(page, 'failed');
  const reason = await page.evaluate(() => [kye.world().state, kye.world().kye.x, kye.world().kye.y]);
  await page.click('#failed >> text="Save replay"');
  await page.click('#failed >> text="Main menu"');
  await page.click('[data-go=levels]');
  await page.click('#levels >> text="Replays"');
  assert.equal(await page.locator('#replays .level').count(), 2);
  const code = await page.evaluate(() => JSON.parse(localStorage.getItem('kye_replays'))[0].code);
  await seen(() => site.size === 2);
  assert.match(await copied(page), new RegExp(`/#replay=${number(2)}$`));
  await page.locator('#replays >> text="More"').first().click();
  await page.click('.box >> text="Delete"');
  assert.match(await page.locator('.box').last().textContent(), /Its link will stop working/);
  await page.click('.box >> text="Delete"');
  assert.equal(await page.locator('#replays .level').count(), 1);
  await seen(() => site.size === 1, 'it goes from the site');
  // One that was kept before the site did that gets its number with its link. Without a connection the replay is in the link.
  await page.evaluate(() => { const l = JSON.parse(localStorage.getItem('kye_replays')); delete l[0].id; localStorage.setItem('kye_replays', JSON.stringify(l)); });
  ways.on = false;
  assert((await copied(page)).endsWith('/#replay=' + first));
  ways.on = true;
  const link = await copied(page);
  assert(link.endsWith('/#replay=' + number(1)));
  // Deleted without a connection: it goes from the site later.
  ways.on = false;
  await page.locator('#replays >> text="More"').first().click();
  await page.click('.box >> text="Delete"');
  await page.click('.box >> text="Delete"');
  assert.equal(await page.locator('#replays .level').count(), 0);
  await page.waitForTimeout(200);
  assert.equal(site.size, 1);
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('kye_replays_gone'))), [number(1)]);
  const short = await open(link.slice(link.indexOf('#')));
  assert.match(await short.textContent('#note'), /could not be loaded/);
  ways.on = true;
  const again = await open(link.slice(link.indexOf('#')));
  await watching(again);
  assert.equal(await again.textContent('#level-name'), 'FIRST');
  await seen(() => site.size === 0, 'now it is gone there');
  assert.equal(await again.evaluate(() => localStorage.getItem('kye_replays_gone')), null);
  site.set(number(1), first);
  await again.evaluate(() => kye.toMenu());
  await again.click('[data-go=levels]');
  await again.click('#levels >> text="Open"');
  await again.fill('.box input', link);
  await again.click('.box >> text="Open"');
  await watching(again);
  assert.match(await again.textContent('#level-hint'), /^Replay: completed/);

  const other = await open('#replay=' + code);
  await until(other, 'game');
  assert.equal(await other.textContent('#level-name'), 'Test');
  // Here it had more lives, which the replay does not know: that is said.
  assert.equal(reason[0], 'failed');
  await other.evaluate(() => { kye.world().lives = 1; });
  await until(other, 'replay-over');
  assert.deepEqual(await other.evaluate(() => [kye.world().state, kye.world().kye.x, kye.world().kye.y]), reason);
  await other.click('#replay-over >> text="Levels"');
  await other.click('#levels >> text="Open"');
  const [chooser] = await Promise.all([other.waitForEvent('filechooser'), other.click('text=Choose a file')]);
  await chooser.setFiles({ name: 'FIRST 00-01.kyereplay', mimeType: 'text/plain', buffer: Buffer.from(`KYR_${first}_KYR\n`) });
  await watching(other);
  assert.equal(await other.textContent('#level-name'), 'FIRST');
  await other.keyboard.press('Escape');
  await until(other, 'pause');
  await other.click('text=Watch from the start');
  await until(other, 'replay-over');
  await other.click('text="Save replay"');
  assert.equal(await other.evaluate(() => JSON.parse(localStorage.getItem('kye_replays')).length), 1);
  // A level key that is no level, and the rest still starts.
  const odd = await other.evaluate(() => { const c = JSON.parse(localStorage.getItem('kye_replays'))[0].code; return btoa(atob(c.replace(/-/g, '+').replace(/_/g, '/')).replace('\x05first', '\x0bconstructor')).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_'); });
  const strange = await open('#replay=' + odd);
  await strange.waitForFunction(() => kye.account.reached);
  assert.match(await strange.textContent('#note'), /not the level as it is/);
  const bad = await open('#replay=AAAA');
  assert.match(await bad.textContent('#note'), /does not hold a replay/);
}]);

// A win on the first level as it was until 28 December 2026.
const { code: before } = JSON.parse(fs.readFileSync(path.join(root, 'tests/unit/replays.json'), 'utf8')).filter(r => r.key === 'first').pop();
for (const engine of ['chromium', 'firefox', 'webkit']) jobs.push(['an altered level: old replays and times', engine, { hasTouch: true, viewport: { width: 390, height: 760 }, serviceWorkers: 'block' }, async ({ open }) => {
  const page = await open('#replay=' + before), changed = 'This level has changed since this replay was made.';
  const said = p => p.locator('#note.on', { hasText: changed });
  await said(page).waitFor();
  await until(page, 'replay-over');
  assert.match(await page.textContent('#replay-over'), /completed in 00:02/);
  assert.doesNotMatch(await page.textContent('#replay-over'), /differently/);
  assert.deepEqual(await best(page), {});
  await page.waitForFunction(() => !document.querySelector('#note.on'), null, { timeout: 6000 });
  // The kept list and a file.
  await page.click('text="Save replay"');
  await page.click('#replay-over >> text="Levels"');
  await page.click('#levels >> text="Replays"');
  await page.locator('#replays .level button').first().click();
  await said(page).waitFor();
  await page.evaluate(() => kye.toMenu());
  await page.click('[data-go=levels]');
  await page.click('#levels >> text="Open"');
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('text=Choose a file')]);
  await chooser.setFiles({ name: 'FIRST.kyereplay', mimeType: 'text/plain', buffer: Buffer.from(`KYR_${before}_KYR\n`) });
  await until(page, 'game');
  await said(page).waitFor();

  // A time from before: the level stays finished, and the first win counts, though it is slower.
  await page.evaluate(() => { kye.toMenu(); localStorage.setItem('kye', JSON.stringify({ ...JSON.parse(localStorage.getItem('kye')), best: { first: 50 } })); });
  await page.reload();
  await page.waitForFunction(() => window.kye && kye.store && kye.store.imported && document.getElementById('level-name').textContent);
  const list = async () => {
    await page.click('[data-go=levels]');
    const time = await page.locator('.level .time').first().textContent();
    assert.equal(await page.locator('.level:not(.locked)').count(), 2);
    await page.evaluate(() => kye.toMenu());
    return time;
  };
  const old = await list();
  await finishFirst(page);
  assert.doesNotMatch(await page.textContent('#complete .time'), /best/i);
  const ms = await page.evaluate(() => kye.store.time('first'));
  assert(ms > 50);
  assert.deepEqual(await best(page), { first: 50 });
  await page.click('#complete >> text="Save replay"');
  await page.evaluate(() => kye.toMenu());
  assert.notEqual(await list(), old);
  // Its own replay is of the level as it is.
  await page.evaluate(() => { document.getElementById('note').classList.remove('on'); document.getElementById('note').textContent = ''; });
  await page.click('[data-go=levels]');
  await page.click('#levels >> text="Replays"');
  await page.locator('#replays .level button').first().click();
  await watching(page);
  assert.equal(await page.textContent('#note'), '');
}]);

jobs.push(['levels: the outline is whole', 'chromium', {}, async ({ open }) => {
  const page = await open();
  await page.click('[data-go=levels]');
  await page.locator('.level button').first().hover();
  // Room for 4 + 2 pixels on each side inside of what clips.
  const room = await page.evaluate(() => { const b = document.querySelector('.level button').getBoundingClientRect(), r = document.querySelector('.level').getBoundingClientRect(), s = document.querySelector('#levels .scroll').getBoundingClientRect(); return [b.left - r.left, b.top - r.top, r.bottom - b.bottom, r.left - s.left]; });
  assert(room.every((n, i) => n >= (i === 3 ? 0 : 6)), String(room));
}]);

jobs.push(['starts at the highest open level', 'chromium', {}, async ({ open }) => {
  const page = await open(), at = () => page.evaluate(() => kye.game().key), keys = await page.evaluate(() => kye.keys);
  const start = async () => { await page.reload(); await page.waitForFunction(() => window.kye && kye.game()); return at(); };
  assert.equal(await at(), keys[0]);
  await finishFirst(page);
  await page.click('text=Main menu');
  assert.equal(await at(), keys[1], 'the menu after a finished level');
  await page.evaluate(k => kye.store.finish(k, 5000), keys[1]);
  await page.evaluate(k => kye.playKey(k), keys[0]);
  assert.equal(await start(), keys[2], 'not the last one played');
  await page.click('[data-go=levels]');
  assert.equal(await page.textContent('#levels .top > span'), `Unlocked 3 / ${keys.length}`);
  assert.equal(await page.evaluate(() => document.activeElement.querySelector('.n').textContent), '3', 'the highest open level is chosen');
  await page.click('#levels >> text=Back');
  await page.click('[data-go=play]');
  assert.equal(await at(), keys[2]);
  await page.evaluate(() => kye.store.change(() => Object.assign(kye.store.settings, { cheats: true, unlock: true })));
  assert.equal(await start(), keys[2], 'cheats do not count');
  await page.evaluate(k => kye.store.finish(k, 5000), keys[keys.length - 1]);
  assert.equal(await start(), keys[keys.length - 1], 'nothing after the last one');
}]);

for (const engine of ['chromium', 'firefox', 'webkit']) jobs.push(['skips', engine, {}, async ({ open, context }) => {
  const page = await open(), keys = await page.evaluate(() => kye.keys), skips = () => page.evaluate(() => kye.store.skips);
  const lose = async n => {
    await page.evaluate(k => { kye.playKey(k); kye.world().fail('You ran out of lives!'); kye.world().state = 'playing'; kye.world().limit = 1; kye.world().running = true; }, keys[n]);
    await until(page, 'failed');
  };
  // Four finished levels are no skip yet; the fifth is one.
  await page.evaluate(k => { for (const one of k) kye.store.finish(one, 5000); }, keys.slice(1, 4));
  await finishFirst(page);
  assert.match(await page.textContent('#complete'), /Next skip: 4 \/ 5/);
  assert.equal(await page.locator('#complete .earned').count(), 0);
  await lose(4);
  assert.equal(await page.locator('#failed >> text=/Use a skip/').count(), 0);
  await page.evaluate(k => { kye.playKey(k); kye.world().diamonds = 0; }, keys[4]);
  await until(page, 'complete');
  assert.match(await page.textContent('#complete .earned'), /You earned a skip!.*Skips: 1/);
  assert.equal(await skips(), 1);
  // Finishing a level once more earns nothing.
  await finishFirst(page);
  assert.equal(await page.locator('#complete .earned').count(), 0);
  // After losing: asked first, then the next level is there.
  await lose(5);
  await page.click('#failed >> text="Use a skip (1)"');
  await page.click('.box >> text="Cancel"');
  assert.equal(await top(page), 'failed');
  assert.equal(await skips(), 1);
  await page.click('#failed >> text="Use a skip (1)"');
  await page.click('.box >> text="Skip"');
  await until(page, 'game');
  assert.equal(await page.evaluate(() => kye.game().key), keys[6]);
  assert.match(await page.textContent('#note.on'), /Skips: 0/);
  assert.equal(await skips(), 0);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#pause >> text=/Use a skip/').count(), 0, 'none left');
  await page.click('#pause >> text="Levels"');
  const row = n => page.locator('#levels .level').nth(n);
  assert.equal(await row(5).locator('.time').textContent(), 'Skipped');
  assert.equal(await row(6).evaluate(e => e.classList.contains('locked')), false);
  assert.equal(await row(7).evaluate(e => e.classList.contains('locked')), true);
  assert.equal(await page.locator('#skips').count(), 0);
  // It is still there after a new start, also from the cookie alone.
  await page.reload();
  await page.waitForFunction(() => window.kye?.store?.imported && document.getElementById('level-name').textContent);
  assert.deepEqual(await page.evaluate(() => [kye.store.highest, kye.store.skipped]), [keys[6], [keys[5]]]);
  await page.evaluate(() => localStorage.removeItem('kye'));
  await page.reload();
  await page.waitForFunction(() => window.kye?.store?.imported && document.getElementById('level-name').textContent);
  assert.deepEqual(await page.evaluate(() => [kye.store.highest, kye.store.skipped]), [keys[6], [keys[5]]]);
  // A skipped level can be finished later, which does not give the skip back.
  await page.evaluate(k => { kye.playKey(k); kye.world().diamonds = 0; }, keys[5]);
  await until(page, 'complete');
  assert.equal(await skips(), 0);
  await page.click('#complete >> text="Levels"');
  assert.match(await row(5).locator('.time').textContent(), /\d:\d\d/);
  // Ten finished levels: from the menu, and with the last one used in another tab in the meantime.
  await page.evaluate(k => { for (const one of k) kye.store.finish(one, 5000); }, keys.slice(6, 10));
  await page.evaluate(k => kye.playKey(k), keys[10]);
  await page.keyboard.press('n');
  assert.match(await page.textContent('#note.on'), /or use a skip/);
  await page.keyboard.press('Escape');
  await page.click('#pause >> text="Use a skip (1)"');
  const other = await open();
  assert.equal(await other.evaluate(() => kye.store.skip(kye.keys[11])), true);
  await page.click('.box >> text="Skip"');
  assert.match(await page.textContent('#note.on'), /no skip left/);
  assert.equal(await skips(), 0);
  // Neither the last level nor one of somebody else can be skipped, and erasing takes the skips too.
  assert.equal(await page.evaluate(() => { for (const k of kye.keys.slice(0, 40)) kye.store.finish(k, 5000); return kye.store.canSkip(kye.keys[kye.keys.length - 1]) || kye.store.canSkip(null); }), false);
  assert.equal(await skips(), 6);
  await page.evaluate(() => kye.store.clear());
  assert.deepEqual(await page.evaluate(() => [kye.store.skips, kye.store.skipped]), [0, []]);
}]);

jobs.push(['two tabs do not undo each other', 'chromium', {}, async ({ open }) => {
  const a = await open(), b = await open();
  await finishFirst(a);
  await b.waitForFunction(() => kye.store.best.first);
  await a.evaluate(() => kye.store.change(() => kye.store.mine.push({ name: 'one', text: 'x' })));
  await b.evaluate(() => kye.store.change(() => kye.store.mine.push({ name: 'two', text: 'y' })));
  await b.evaluate(() => kye.playKey('second'));
  assert.deepEqual(await a.evaluate(() => { kye.store.refresh(); return kye.store.mine.map(m => m.name); }), ['one', 'two']);
  assert.equal(await a.evaluate(() => kye.store.last.key), 'second');
  await a.evaluate(() => kye.store.clear());
  // The browser takes a moment to tell the other tab.
  await b.waitForFunction(() => !JSON.parse(localStorage.getItem('kye')).best.first);
  await b.evaluate(() => kye.playKey('first'));
  assert.deepEqual(await best(b), {});
  await a.close();
  await b.close();
  const c = await open();
  assert.deepEqual(await best(c), {});
  assert.equal(await c.evaluate(() => kye.store.mine.length), 2);
}]);

jobs.push(['editor to the menu and on, and the draft', 'chromium', {}, async ({ open }) => {
  const page = await open();
  await page.click('[data-go=editor]');
  await page.evaluate(() => { kye.editor.pick('kye'); kye.editor.put({ x: 5, y: 5 }, 'put'); kye.editor.pick('diamond'); kye.editor.put({ x: 9, y: 9 }, 'put'); });
  await page.click('#editor >> text=Play');
  await until(page, 'game');
  await page.keyboard.press('Escape');
  await page.click('text=Back to the editor');
  await page.keyboard.press('Escape');
  await until(page, 'level-menu');
  await page.keyboard.press('Escape');
  await page.click('#editor >> text="Back"');
  await until(page, 'menu');
  await page.click('[data-go=play]');
  await until(page, 'game');
  assert.equal(await page.textContent('#level-name'), 'FIRST');
  await page.reload();
  await page.waitForFunction(() => window.kye && kye.store && kye.store.imported);
  await page.click('[data-go=levels]');
  await page.click('.level >> text=Edit');
  assert.match(await page.textContent('.box'), /Unsaved changes/);
  await page.click('text=Keep it');
  // Text scrolls with the arrow keys.
  await page.keyboard.press('Escape');
  await page.click('[data-go=help]');
  for (let n = 0; n < 4; n++) await page.keyboard.press('ArrowDown');
  assert(await page.evaluate(() => { const s = document.querySelector('#help .scroll'); return s.scrollTop > 300 && s.scrollTop < s.scrollHeight - s.clientHeight - 200; }));
}]);

jobs.push(['settings: keys, erase, full screen', 'chromium', {}, async ({ open }) => {
  const page = await open();
  await finishFirst(page);
  await page.click('text=Main menu');
  await page.click('[data-go=settings]');
  await page.click('[data-action=right]');
  await page.keyboard.press('l');
  assert.equal(await page.textContent('[data-action=right]'), 'L');
  await page.click('text="Full screen"');
  await page.waitForFunction(() => document.fullscreenElement);
  await page.click('text="Leave full screen"');
  await page.waitForFunction(() => !document.fullscreenElement);
  await page.waitForSelector('text="Full screen"');
  await page.click('text=Erase progress');
  await page.click('.box >> text=Erase >> nth=-1');
  assert.deepEqual(await best(page), {});
  await page.close();
  const again = await open();
  assert.deepEqual(await best(again), {});
  await play(again, board('K', '', '*'));
  await again.keyboard.press('l');
  await again.waitForTimeout(100);
  assert.equal(await again.evaluate(() => kye.world().kye.x), 2);
}]);

for (const engine of ['chromium', 'firefox', 'webkit']) jobs.push(['small pictures of the levels', engine, { viewport: { width: 360, height: 640 } }, async ({ open }) => {
  const page = await open();
  // which rows have a picture, and whether it shows the level: walls all round, and something else in it than white
  const drawn = () => page.evaluate(() => [...document.querySelectorAll('.screen:not([hidden]) .level')].flatMap((row, n) => {
    const c = row.querySelector('canvas.map');
    if (!c || !c.width) return [];
    const at = (x, y) => c.getContext('2d').getImageData(x * 6 + 3, y * 6 + 3, 1, 1).data.slice(0, 3).join();
    return [{ n, wall: at(0, 10) !== '255,255,255' && at(29, 10) !== '255,255,255', wide: c.getBoundingClientRect().width / c.getBoundingClientRect().height }];
  }));
  const settled = async want => { for (let i = 0; i < 100; i++) { const d = await drawn(); if (want(d)) return d; await page.waitForTimeout(50); } assert.fail('no pictures: ' + JSON.stringify(await drawn())); };
  await page.evaluate(() => { document.getElementById('menu-button').click(); });
  await page.click('#menu [data-go=levels]');
  let list = await settled(d => d.length && d[0].n === 0);
  assert(list.length < 60 && list.every(d => d.wall && Math.abs(d.wide - 1.5) < 0.05), JSON.stringify(list));
  const count = await page.evaluate(() => document.querySelectorAll('#levels .level').length);
  await page.evaluate(() => { document.querySelector('#levels .level:last-of-type').scrollIntoView(); });
  list = await settled(d => d.length && d[0].n > 100 && d[d.length - 1].n === count - 1);
  assert(list.length < 60);
  await page.fill('.search', 'first');
  await page.evaluate(() => { document.querySelector('#levels .scroll').scrollTop = 0; });
  list = await settled(d => d.length && d[0].n === 0);
}]);

for (const engine of ['chromium', 'firefox', 'webkit']) jobs.push(['keys, locks, plates and gates', engine, { viewport: { width: 1000, height: 760 } }, async ({ open }) => {
  const page = await open(), count = () => page.textContent('#key-count');
  // Whether a cell of the board comes to look like that. part: where in the cell.
  const looks = (x, y, part, how) => page.waitForFunction(([x, y, part, how]) => {
    const c = document.getElementById('board'), s = c.width / 30, d = c.getContext('2d').getImageData(Math.floor((x + part) * s), Math.floor((y + part) * s), 1, 1).data;
    return new RegExp(how).test([...d].slice(0, 3).join());
  }, [x, y, part, how]);
  const shut = '^(?!255,255,255)', free = '^255,255,255$', corner = 1.5 / 16;
  const at = async (x, y) => { await page.waitForFunction(([x, y]) => kye.world().kye.x === x && 19 - kye.world().kye.y === y, [x, y]); };
  const go = async (key, x, y) => { await page.keyboard.press('Arrow' + key); await at(x, y); };
  await page.evaluate(() => kye.playKey(kye.keys[0]));
  assert.equal(await page.locator('#keys').isVisible(), false, 'only where there are any');
  await play(page, board('Kk X P', '', '      G *'));
  assert(await page.locator('#keys').isVisible());
  assert.equal(await page.getAttribute('#keys', 'aria-label'), 'Golden keys');
  assert.equal(await count(), '0');
  await looks(7, 3, 0.5, shut);
  await looks(6, 1, corner, '^25\\d,25\\d,0$');
  await go('Right', 2, 1);
  assert.equal(await count(), '1');
  await go('Right', 3, 1);
  await go('Right', 4, 1);
  assert.equal(await count(), '0');
  await go('Right', 5, 1);
  await go('Right', 6, 1);
  await looks(7, 3, 0.5, free);
  await looks(6, 1, corner, '^0,2\\d\\d,0$'); // pressed
  await go('Down', 6, 2);
  await looks(7, 3, 0.5, shut);
  // Off to the diamond another way, then the replay.
  for (const [key, x, y] of [['Right', 7, 2], ['Right', 8, 2], ['Right', 9, 2]]) await go(key, x, y);
  await page.keyboard.press('ArrowDown');
  await until(page, 'complete');
  await page.click('#complete >> text="Save replay"');
  await page.click('#complete >> text="Levels"');
  await page.click('#levels >> text="Replays"');
  await page.locator('#replays .level button').first().click();
  await page.waitForFunction(() => document.getElementById('key-count').textContent === '1');
  await until(page, 'replay-over');
  assert.doesNotMatch(await page.textContent('#replay-over'), /differently/);
  await page.click('#replay-over >> text="Main menu"');
  // In the editor.
  await page.click('[data-go=editor]');
  const b = await page.locator('#editor .area canvas').boundingBox();
  for (const [n, name] of ['Golden key', 'Lock', 'Pressure plate', 'Gate'].entries()) {
    await page.click(`#items [aria-label="${name}"]`);
    await page.mouse.click(b.x + (n + 5.5) * b.width / 30, b.y + 5.5 * b.height / 20);
    await page.mouse.click(b.x + 0.5 * b.width / 30, b.y + (n + 5.5) * b.height / 20); // not on the border
  }
  assert.equal(await page.evaluate(() => kye.editor.level.rows.slice(1, 19).join('').replace(/[ 5]/g, '')), 'KkXPG');
  assert.deepEqual(await page.evaluate(() => kye.editor.level.rows.map(r => r[0]).join('')), '5'.repeat(20));
  await page.click('#editor >> text=Play');
  await until(page, 'game');
  assert.deepEqual(await page.evaluate(() => [kye.world().locked, kye.world().plates.length, kye.world().gates.length]), [true, 1, 1]);
}]);

jobs.push(['controller', 'chromium', {}, async ({ open }) => {
  const page = await open();
  await page.evaluate(() => {
    const pad = { connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false })) };
    window.pad = pad;
    navigator.getGamepads = () => [pad];
    dispatchEvent(new Event('gamepadconnected'));
  });
  const press = async n => { await page.evaluate(n => { pad.buttons[n].pressed = true; }, n); await page.waitForTimeout(90); await page.evaluate(n => { pad.buttons[n].pressed = false; }, n); await page.waitForTimeout(90); };
  await press(13); // down, to Levels
  assert.equal(await page.evaluate(() => document.activeElement.dataset.go), 'levels');
  await press(0);
  assert.equal(await top(page), 'levels');
  await press(1);
  assert.equal(await top(page), 'menu');
  await play(page, board('K', '', '*'));
  await press(15);
  assert.equal(await page.evaluate(() => kye.world().kye.x), 2);
  await press(9);
  assert.equal(await top(page), 'pause');
  await press(0);
  assert.equal(await top(page), 'game');
  // B closes what Autoplay says when it gives up.
  await page.evaluate(() => { kye.store.change(() => Object.assign(kye.store.settings, { cheats: true, autoplay: true })); kye.applySettings(); });
  await play(page, board('K5*', '55'));
  await page.click('#autoplay');
  await page.getByRole('dialog').waitFor();
  await press(1);
  assert.equal(await top(page), 'game');
  await page.evaluate(() => { kye.store.change(() => Object.assign(kye.store.settings, { cheats: false, autoplay: false })); kye.applySettings(); });
}]);

jobs.push(['mouse: step and follow', 'chromium', {}, async ({ open }) => {
  const page = await open();
  await play(page, board('', '', 'K', '', '*'));
  const b = await page.locator('#board').boundingBox();
  const spot = (x, y) => [b.x + (x + 0.5) * b.width / 30, b.y + (19.5 - y) * b.height / 20];
  await page.mouse.click(...spot(9, 16));
  await page.waitForTimeout(100);
  assert.deepEqual(await page.evaluate(() => [kye.world().kye.x, kye.world().kye.y]), [2, 16]);
  await page.mouse.click(...spot(9, 12), { button: 'right' });
  await page.waitForFunction(() => kye.world().kye.x === 9 && kye.world().kye.y === 12);
  await page.waitForTimeout(300);
  assert.deepEqual(await page.evaluate(() => [kye.world().kye.x, kye.world().kye.y]), [9, 12], 'stays there');
}]);

// What was played or drawn, counted from the outside.
const listen = context => context.addInitScript(() => {
  window.started = 0;
  for (const type of [OscillatorNode, AudioBufferSourceNode]) { const start = type.prototype.start; type.prototype.start = function (...a) { started++; return start.apply(this, a); }; }
});

jobs.push(['every sound once, and the ghost fades', 'chromium', {}, async ({ open, context }) => {
  await listen(context);
  const page = await open();
  const picture = () => page.evaluate(() => { const c = document.getElementById('board'), s = c.width / 30; return [...c.getContext('2d').getImageData(9 * s, 3 * s, s, s).data].reduce((a, b) => a + b, 0); });
  await play(page, board('', '', 'Ke*', '', '*'));
  await page.waitForTimeout(200);
  const empty = await picture(), b = await page.locator('#board').boundingBox();
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(600);
  assert.equal(await page.evaluate(() => started), 1, 'the earth pops once');
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(600);
  assert.equal(await page.evaluate(() => started), 4, 'the diamond has three tones');
  await page.mouse.click(b.x + 9.5 * b.width / 30, b.y + 3.5 * b.height / 20);
  await page.waitForTimeout(50);
  assert((await picture()) < empty, 'the ghost is there');
  await page.waitForTimeout(1200);
  assert.equal(await picture(), empty, 'the ghost is gone');
  assert.equal(await page.evaluate(() => started), 4);
}]);

for (const engine of ['chromium', 'firefox', 'webkit']) jobs.push(['one control is always chosen, and seen', engine, {}, async ({ open }) => {
  const page = await open();
  const chosen = () => page.evaluate(() => { const a = document.activeElement, s = getComputedStyle(a); return [a.dataset.go || a.textContent, s.outlineStyle, s.outlineWidth].join(' '); });
  assert.equal(await chosen(), 'play solid 4px');
  await page.hover('[data-go=levels]');
  await page.waitForTimeout(100);
  assert.equal(await chosen(), 'levels solid 4px');
  await page.mouse.click(5, 5);
  await page.waitForTimeout(50);
  assert.equal(await chosen(), 'levels solid 4px', 'a click beside the buttons');
  await page.keyboard.press('ArrowRight');
  assert.equal(await chosen(), 'settings solid 4px');
  // Finished with the mouse: the first button is chosen and seen, and a key held from the game moves nothing.
  await page.evaluate(() => kye.playKey('first'));
  await page.mouse.click(5, 300);
  await page.keyboard.down('ArrowDown');
  await page.evaluate(() => { const w = kye.world(); w.diamonds = 0; });
  await until(page, 'complete');
  await page.keyboard.down('ArrowDown');
  assert.equal(await chosen(), 'Next level solid 4px');
  await page.keyboard.up('ArrowDown');
  await page.keyboard.press('ArrowDown');
  assert.equal(await chosen(), 'Play again solid 4px');
  await page.keyboard.press('Escape');
  assert.equal(await top(page), 'complete');
  await page.click('#complete >> text="Levels"');
  await page.locator('.level button').first().focus();
  for (let n = 0; n < 3; n++) await page.keyboard.press('ArrowDown');
  assert.equal(await page.evaluate(() => !!document.activeElement.closest('.locked')), false, 'locked levels are passed over');
}]);

jobs.push(['held keys go on after a restart, R and N', 'chromium', {}, async ({ open }) => {
  const page = await open();
  await play(page, board('K', '', '*'));
  await page.keyboard.down('ArrowRight');
  await page.waitForTimeout(100);
  await page.keyboard.press('r');
  await page.waitForTimeout(500);
  assert(await page.evaluate(() => kye.world().kye.x) > 4);
  await page.keyboard.up('ArrowRight');
  await page.keyboard.press('Escape');
  await page.click('text=Main menu');
  await page.click('[data-go=editor]');
  await page.evaluate(() => { kye.editor.pick('diamond'); kye.editor.put({ x: 9, y: 9 }, 'put'); });
  await page.keyboard.press('p');
  await until(page, 'game');
  await page.keyboard.press('n');
  await until(page, 'editor');
  // The same item again turns it.
  await page.evaluate(() => kye.editor.pick('sliderup'));
  const b = await page.locator('#editor .area canvas').boundingBox();
  for (const want of 'urdlu') {
    await page.mouse.click(b.x + 5.5 * b.width / 30, b.y + 5.5 * b.height / 20);
    assert.equal(await page.evaluate(() => kye.editor.level.rows[5][5]), want);
  }
  await page.mouse.click(b.x + 5.5 * b.width / 30, b.y + 5.5 * b.height / 20, { button: 'right' });
  assert.equal(await page.evaluate(() => kye.editor.level.rows[5][5]), ' ');
  await page.click('#editor >> text="Back"');
  await page.click('[data-go=levels]');
  await page.fill('.search', await page.evaluate(() => 'K64_' + btoa(['PASTED', 'a', 'b', ...kye.editor.level.rows].join('\n')) + '_K64'));
  await until(page, 'game');
  assert.equal(await page.textContent('#level-name'), 'PASTED');
}]);

jobs.push(['cheats', 'chromium', {}, async ({ open }) => {
  const page = await open();
  await page.click('[data-go=settings]');
  assert.equal(await page.locator('#cheats').isVisible(), false);
  await page.getByLabel('Enable cheats').check();
  for (const name of ['Unlock all levels', 'Unlimited lives', 'God mode']) await page.getByLabel(name).check();
  await page.keyboard.press('Escape');
  await page.click('[data-go=levels]');
  assert.equal(await page.locator('.level.locked').count(), 0);
  await page.keyboard.press('Escape');
  const beside = board('', '', 'KT', '', '*');
  await play(page, beside);
  await page.waitForTimeout(400);
  assert.equal(await page.evaluate(() => kye.world().lives), 3, 'god mode');
  await page.evaluate(() => { kye.store.change(() => { delete kye.store.settings.god; }); kye.applySettings(); });
  await page.waitForTimeout(400);
  assert.deepEqual(await page.evaluate(() => [kye.world().lives, kye.world().state]), [3, 'playing'], 'unlimited lives');
  await finishFirst(page);
  assert.match(await page.textContent('#complete .time'), /not kept/);
  assert.deepEqual(await best(page), {});
  // A level finished with one of them isn't one of the five that earn a skip.
  for (const cheat of ['god', 'lives']) {
    const counted = await page.evaluate(c => {
      const { store } = kye, before = { ...store.best };
      for (const k of kye.keys.slice(0, 4)) store.finish(k, 5000);
      store.change(() => { for (const x of ['god', 'lives']) store.settings[x] = x === c; });
      kye.applySettings();
      kye.playKey(kye.keys[4]);
      kye.world().diamonds = 0;
      return before;
    }, cheat);
    await page.keyboard.press('ArrowRight');
    await until(page, 'complete');
    assert.deepEqual(await page.evaluate(() => [kye.store.finished, kye.store.skips, !!kye.store.best[kye.keys[4]]]), [4, 0, false], cheat);
    assert.equal(await page.locator('#complete .earned').count(), 0, cheat);
    // It opens the next one, and the list says why there is no time.
    const [fifth, sixth] = await page.evaluate(() => kye.keys.slice(4, 6));
    assert.deepEqual(await page.evaluate(() => [kye.store.cheated.includes(kye.keys[4]), kye.store.highest]), [true, sixth], cheat);
    await page.click('#complete >> text="Levels"');
    assert.equal(await page.locator('#levels .level').nth(4).locator('.time').textContent(), 'Cheated', fifth);
    await page.evaluate(b => { kye.store.change(() => { kye.store.best = b; kye.store.cheated = []; for (const x of ['god', 'lives']) delete kye.store.settings[x]; }); kye.applySettings(); }, counted);
  }
  // The replay says which cheats were on while it was played.
  const replayed = async (...cheats) => {
    await page.evaluate(on => { kye.store.change(() => { for (const c of ['lives', 'god']) kye.store.settings[c] = on.includes(c); }); kye.applySettings(); }, cheats);
    await finishFirst(page);
    await page.click('#complete >> text="Save replay"');
    await page.click('#complete >> text="Levels"');
    await page.click('#levels >> text="Replays"');
    await page.locator('#replays .level button').first().click();
    const text = await page.textContent('#level-hint');
    assert.equal(await page.locator('#note.on', { hasText: text }).count(), cheats.length ? 1 : 0, 'also as a message');
    await until(page, 'replay-over');
    assert((await page.textContent('#replay-over')).includes(text), 'the same at the end');
    return text.replace(/\d+:\d+(\.\d+)?/, 'TIME');
  };
  assert.equal(await replayed('god', 'lives'), 'Replay: completed in TIME, with cheats (God mode, Unlimited lives)');
  assert.equal(await replayed('lives'), 'Replay: completed in TIME, with cheats (Unlimited lives)');
  assert.equal(await replayed(), 'Replay: completed in TIME');
  assert.deepEqual(await page.evaluate(() => kye.store.cheated), [], 'the last time was without');
  // Without the main switch nothing of it counts.
  await page.evaluate(() => { kye.store.change(() => { delete kye.store.settings.cheats; }); kye.applySettings(); });
  assert.equal(await page.evaluate(() => kye.store.unlocked(kye.keys[5])), false);
  await finishFirst(page);
  assert.deepEqual(Object.keys(await best(page)), ['first']);
}]);

for (const engine of ['chromium', 'firefox', 'webkit']) jobs.push(['cheats: go back 10 seconds', engine, { viewport: { width: 390, height: 700 } }, async ({ open }) => {
  const page = await open(), world = () => page.evaluate(() => [kye.world().elapsed, kye.world().kye.x, kye.world().lives]);
  const since = async n => page.waitForFunction(n => kye.world().elapsed >= n, n);
  assert.equal(await page.locator('#back').isVisible(), false);
  await page.click('[data-go=settings]');
  await page.getByLabel('Enable cheats').check();
  await page.getByRole('checkbox', { name: 'Go back 10 seconds' }).check();
  await page.keyboard.press('Escape');
  // From before the first 10 seconds it is the start.
  await play(page, board('K', '', 'e' + ' '.repeat(26) + '*'));
  assert(await page.locator('#back').isVisible());
  assert.equal(await page.evaluate(() => kye.world().cheated), false, 'on its own it marks nothing');
  const start = await world();
  await page.keyboard.press('ArrowRight');
  await page.waitForFunction(x => kye.world().kye.x !== x, start[1]);
  await page.click('#back');
  await since(3);
  assert.deepEqual([(await world())[0] < 60, (await world())[1]], [true, start[1]]);
  assert.equal(await page.evaluate(() => kye.world().cheated), true);
  // Later it is 10 seconds, and what was before stays.
  await page.keyboard.press('ArrowRight');
  await page.waitForFunction(x => kye.world().kye.x !== x, start[1]);
  await since(700);
  const n = (await world())[0];
  await page.click('#back');
  const [after, x] = await world();
  assert(after >= n - 600 && after < n - 400, `${n} ${after}`);
  assert.equal(x, start[1] + 1);
  // After losing.
  await play(page, board('K       T', '', '*'));
  await page.evaluate(() => { kye.world().lives = 1; });
  await page.keyboard.down('ArrowRight');
  await until(page, 'failed');
  await page.keyboard.up('ArrowRight');
  await page.click('#failed >> text="Go back 10 seconds"');
  await until(page, 'game');
  await since(3);
  assert.deepEqual(await page.evaluate(() => [kye.world().state, kye.world().lives]), ['playing', 3]);
  assert.equal((await world())[1], start[1], 'nothing is held any more');
  // A level played like that is not kept, and the replay says why.
  await page.evaluate(() => kye.playKey(kye.keys[0]));
  await since(5);
  await page.click('#back');
  await since(5);
  await down(page);
  await until(page, 'complete');
  assert.match(await page.textContent('#complete .time'), /not kept/);
  assert.deepEqual([await best(page), await page.evaluate(() => kye.store.cheated)], [{}, ['first']]);
  await page.click('#complete >> text="Save replay"');
  await page.click('#complete >> text="Levels"');
  await page.click('#levels >> text="Replays"');
  await page.locator('#replays .level button').first().click();
  assert.match(await page.textContent('#level-hint'), /^Replay: completed in .*, with cheats \(Go back 10 seconds\)$/);
  assert.equal(await page.locator('#back').isVisible(), false, 'not in a replay');
  await until(page, 'replay-over');
  assert.doesNotMatch(await page.textContent('#replay-over'), /differently/);
  // The button goes with the main switch.
  await page.evaluate(() => { kye.store.change(() => { delete kye.store.settings.cheats; }); kye.applySettings(); });
  await page.evaluate(() => kye.playKey(kye.keys[0]));
  assert.equal(await page.locator('#back').isVisible(), false);
}]);

jobs.push(['Autoplay: a cheat like the others, and its button', 'chromium', {}, async ({ open }) => {
  const page = await open(), row = page.getByRole('checkbox', { name: 'Autoplay (experimental)' }), chosen = () => page.evaluate(() => [!!kye.store.settings.cheats, !!kye.store.settings.autoplay, kye.store.autoplay, kye.store.cheats.length]);
  await page.click('[data-go=settings]');
  assert.equal(await row.count(), 0);
  await page.getByLabel('Enable cheats').check();
  assert.equal(await page.locator('#cheats input').count(), 5);
  await row.check();
  assert.deepEqual(await chosen(), [true, true, true, 0], 'on its own it marks nothing');
  await page.getByLabel('Enable cheats').uncheck();
  assert.equal(await row.count(), 0);
  assert.deepEqual(await chosen(), [false, true, false, 0]);
  await page.getByLabel('Enable cheats').check();
  await page.keyboard.press('Escape');
  await page.evaluate(() => kye.playKey('first'));
  assert(await page.locator('#autoplay').isVisible());
  // The player's own game counts while the button is there.
  await finishFirst(page);
  assert.deepEqual(Object.keys(await best(page)), ['first']);
  await page.reload();
  await page.waitForFunction(() => window.kye && kye.store && kye.store.imported);
  await page.click('[data-go=settings]');
  await row.uncheck();
  await page.keyboard.press('Escape');
  await page.evaluate(() => kye.playKey('first'));
  assert.equal(await page.locator('#autoplay').isVisible(), false);
}]);

for (const engine of ['chromium', 'firefox', 'webkit']) jobs.push(['Autoplay: plays, and counts for nothing', engine, { serviceWorkers: 'block' }, async ({ open, context }) => {
  const events = [], sent = [];
  await context.route('**/api/session.php', r => r.fulfill({ json: { user: null, providers: [], csrf: null, events: '/log.php', replays: true } }));
  await context.route('**/log.php', r => { events.push(r.request().postDataJSON()); return r.fulfill({ status: 200, body: 'ok' }); });
  await context.route('**/api/replay.php', r => { sent.push(r.request().postDataJSON()); return r.fulfill({ json: { ok: true } }); });
  const page = await open(), told = async name => { for (let t = 0; t < 60 && !events.some(e => e.event === name); t++) await page.waitForTimeout(50); return events.splice(0).filter(e => e.event === name); };
  const on = () => page.getAttribute('#autoplay', 'aria-pressed');
  await page.evaluate(() => { const { store } = kye; for (const k of kye.keys.slice(0, 4)) store.finish(k, 5000); store.change(() => Object.assign(store.settings, { cheats: true, autoplay: true })); kye.applySettings(); });
  // The fifth level, which would open the sixth and earn a skip.
  const before = await page.evaluate(() => { kye.levels[kye.keys[4]] = kye.levels.first; kye.playKey(kye.keys[4]); return [kye.store.finished, kye.store.skips, kye.store.unlocked(kye.keys[5])]; });
  assert.deepEqual(before, [4, 0, false]);
  assert.equal(await on(), 'false');
  await page.click('#autoplay');
  await until(page, 'complete');
  assert.deepEqual(await page.evaluate(() => [kye.store.finished, kye.store.skips, kye.store.unlocked(kye.keys[5])]), [4, 0, true]);
  assert.match(await page.textContent('#complete .time'), /not kept/);
  assert.equal(await page.locator('#complete .earned').count(), 0);
  assert.deepEqual(await page.evaluate(() => [kye.store.cheated.join() === kye.keys[4], !!kye.store.best[kye.keys[4]]]), [true, false]);
  assert.equal(await page.locator('#complete >> text="Next level"').count(), 1, 'the next level is open');
  assert.equal(await on(), 'false');
  assert.deepEqual((await told('level_complete')).map(e => [e.cheats, e.autoplay]), [[true, true]]);
  assert.deepEqual(sent, []);
  await page.click('#complete >> text="Save replay"');
  // Playing it again is the player's own game, and counts.
  await page.click('#complete >> text="Play again"');
  assert.equal(await on(), 'false');
  await down(page);
  await until(page, 'complete');
  assert.deepEqual(await page.evaluate(() => [kye.store.finished, kye.store.cheated]), [5, []]);
  assert.deepEqual((await told('level_complete')).map(e => ['cheats' in e, 'autoplay' in e]), [[false, false]]);
  assert.equal(sent.length, 1);
  // The next level is not played as well.
  await page.click('#complete >> text="Next level"');
  await page.waitForTimeout(300);
  assert.equal(await on(), 'false');
  assert.equal(await page.evaluate(() => kye.world().moves), 0);
  await page.keyboard.press('Escape');
  await page.click('#pause >> text="Levels"');
  await page.click('#levels >> text="Replays"');
  await page.locator('#replays .level button').first().click();
  assert.match(await page.textContent('#level-hint'), /with cheats \(Autoplay\)/);
  assert.equal(await page.locator('#autoplay').isVisible(), false);
  await until(page, 'replay-over');
  assert.doesNotMatch(await page.textContent('#replay-over'), /differently/);
}]);

for (const engine of ['chromium', 'firefox', 'webkit']) jobs.push(['Autoplay: stops when the player takes over', engine, {}, async ({ open }) => {
  const page = await open(), on = () => page.getAttribute('#autoplay', 'aria-pressed');
  await page.evaluate(() => { kye.store.change(() => Object.assign(kye.store.settings, { cheats: true, autoplay: true })); kye.applySettings(); });
  const long = board('K' + ' '.repeat(27), ...Array(16).fill(''), ' '.repeat(27) + '*');
  const moving = () => page.waitForFunction(() => kye.world().moves > 3);
  await play(page, long);
  await page.click('#autoplay');
  await moving();
  assert.equal(await on(), 'true');
  await page.keyboard.press('ArrowUp');
  await page.waitForFunction(() => document.getElementById('autoplay').getAttribute('aria-pressed') === 'false');
  let moves = await page.evaluate(() => kye.world().moves);
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => kye.world().moves), moves);
  // On and off with the button, and on through a pause. The pointer is let go of.
  await page.evaluate(() => { kye.world().follow = true; });
  await page.click('#autoplay');
  await page.waitForFunction(m => kye.world().moves > m + 2, moves);
  assert.equal(await page.evaluate(() => kye.world().follow), false);
  await page.keyboard.press('Escape');
  await until(page, 'pause');
  await page.keyboard.press('Escape');
  await until(page, 'game');
  assert.equal(await on(), 'true');
  moves = await page.evaluate(() => kye.world().moves);
  await page.waitForFunction(m => kye.world().moves > m + 2, moves);
  await page.click('#autoplay');
  assert.equal(await on(), 'false');
  // It gives up where nothing can be done, and the game is the player's again.
  await play(page, board('K5*', '55'));
  await page.click('#autoplay');
  await page.click('text="Keep playing"');
  assert.equal(await on(), 'false');
  assert.equal(await top(page), 'game');
  // Another level ends it as well.
  await play(page, long);
  await page.click('#autoplay');
  await moving();
  await page.evaluate(() => kye.playKey('first'));
  await page.waitForTimeout(200);
  assert.deepEqual([await on(), await page.evaluate(() => kye.world().moves)], ['false', 0]);
}]);

// While it thinks nothing moves, and it thinks for long where there is much to push and too little room for it.
const endless = board('K  b  b  b  b  b', '', '  b  b  b  b  b  b', '', 'b  b  b  b  b  b', '', '  b  b  b  b  b', '', 's', '', '', '', '', '', '', ' '.repeat(20) + '55555555', ' '.repeat(20) + ' bb *555', ' '.repeat(20) + '55555555');
for (const engine of ['chromium', 'firefox', 'webkit']) jobs.push(['Autoplay: can be stopped while it thinks and while it plays', engine, engine === 'firefox' ? { hasTouch: true } : { hasTouch: true, viewport: { width: 390, height: 760 } }, async ({ open }) => {
  const page = await open(), on = () => page.getAttribute('#autoplay', 'aria-pressed');
  await page.evaluate(() => { kye.store.change(() => Object.assign(kye.store.settings, { cheats: true, autoplay: true })); kye.applySettings(); });
  const far = board('K' + ' '.repeat(26), ...Array(16).fill(''), ' '.repeat(27) + '*');
  const ways = {
    'its button': () => page.locator('#autoplay').tap(),
    'a key': () => page.keyboard.press('ArrowDown'),
    'a touch': async () => { const b = await page.locator('#board').boundingBox(); await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2); },
    'the settings': async () => {
      await page.keyboard.press('Escape');
      await until(page, 'pause');
      await page.click('#pause >> text="Settings"');
      await page.getByRole('checkbox', { name: 'Autoplay' }).uncheck();
      await page.keyboard.press('Escape');
      await page.keyboard.press('Escape');
      await until(page, 'game');
      assert.equal(await page.locator('#autoplay').isVisible(), false);
      await page.evaluate(() => { kye.store.change(() => Object.assign(kye.store.settings, { autoplay: true })); kye.applySettings(); });
    },
  };
  for (const [name, stop] of Object.entries(ways)) for (const later of [false, true]) {
    await play(page, later ? far : endless);
    await page.locator('#autoplay').tap();
    if (later) await page.waitForFunction(() => kye.world().moves > 1);
    else {
      await page.locator('#autoplay.thinking').waitFor();
      assert.equal(await page.textContent('#thinking'), 'Autoplay is thinking');
    }
    assert.equal(await on(), 'true', name);
    await stop();
    await page.waitForFunction(() => document.getElementById('autoplay').getAttribute('aria-pressed') === 'false');
    // Nothing goes on behind its back.
    const before = await page.evaluate(() => { window.game = kye.world(); return kye.world().moves; });
    await page.waitForTimeout(400);
    assert.deepEqual(await page.evaluate(() => [kye.world() === window.game, kye.world().moves]), [true, before], name);
    assert.equal(await page.locator('#autoplay.thinking').count(), 0);
    assert.equal(await page.textContent('#thinking'), '');
  }
}]);

for (const engine of ['chromium', 'firefox', 'webkit']) jobs.push(['Autoplay: going back stops it, and it can start again', engine, {}, async ({ open }) => {
  const page = await open(), on = () => page.getAttribute('#autoplay', 'aria-pressed'), moved = n => page.waitForFunction(n => kye.world().moves > n, n), moves = () => page.evaluate(() => kye.world().moves);
  await page.evaluate(() => { kye.store.change(() => Object.assign(kye.store.settings, { cheats: true, autoplay: true, back: true })); kye.applySettings(); });
  const still = async () => {
    await page.waitForFunction(() => document.getElementById('autoplay').getAttribute('aria-pressed') === 'false');
    const before = await moves();
    await page.waitForTimeout(500);
    assert.equal(await moves(), before);
    return before;
  };
  // During play, and while it thinks.
  await play(page, board('K' + ' '.repeat(26), ...Array(16).fill(''), ' '.repeat(27) + '*'));
  for (let n = 0; n < 2; n++) {
    await page.click('#autoplay');
    await moved(n ? await moves() : 2);
    assert.equal(await on(), 'true');
    await page.click('#back');
    await still();
  }
  await play(page, board('K                  *', '', 'e'));
  await page.keyboard.press('ArrowDown');
  await page.waitForFunction(() => kye.world().moves > 0);
  await page.click('#autoplay');
  await page.click('#back');
  await still();
  await page.click('#autoplay');
  await until(page, 'complete');
  assert.match(await page.textContent('#complete .time'), /not kept/);
  // After losing.
  await play(page, board('K       T', '', '*'));
  await page.evaluate(() => { kye.world().lives = 1; });
  await page.keyboard.down('ArrowRight');
  await until(page, 'failed');
  await page.keyboard.up('ArrowRight');
  await page.click('#failed >> text="Go back 10 seconds"');
  await until(page, 'game');
  assert.equal(await on(), 'false');
  await page.click('#autoplay');
  assert.equal(await on(), 'true');
  await until(page, 'complete');
}]);

jobs.push(['Autoplay: says that it is thinking, and when it gives up', 'chromium', {}, async ({ open }) => {
  const page = await open(), moves = () => page.evaluate(() => getComputedStyle(document.getElementById('autoplay'), '::after').animationName);
  await page.evaluate(() => { kye.store.change(() => Object.assign(kye.store.settings, { cheats: true, autoplay: true })); kye.applySettings(); });
  await play(page, endless);
  await page.click('#autoplay');
  await page.locator('#autoplay.thinking').waitFor();
  assert.equal(await moves(), 'think');
  await page.evaluate(() => document.body.classList.add('calm'));
  assert.equal(await moves(), 'none');
  await page.evaluate(() => document.body.classList.remove('calm'));
  await play(page, board('K5*', '55'));
  await page.click('#autoplay');
  await page.waitForSelector('text="Autoplay couldn\'t find a solution this time."');
  assert.equal(await page.getAttribute('#autoplay', 'aria-pressed'), 'false');
  assert.equal(await page.locator('#autoplay.thinking').count(), 0);
  assert.equal(await page.evaluate(() => kye.world().state), 'playing');
}]);

for (const engine of ['chromium', 'firefox', 'webkit']) jobs.push(['Autoplay: when it finds no way, it says so and leaves the level as it is', engine, {}, async ({ open }) => {
  const page = await open(), on = () => page.getAttribute('#autoplay', 'aria-pressed'), popup = page.locator('text="Autoplay couldn\'t find a solution this time."');
  const now = () => page.evaluate(() => { const w = kye.world(); return [w === window.was, w.elapsed, w.moves, w.lives, w.state, w.grid.map(i => i ? i.kind.code : ' ').join('')]; });
  const keep = () => page.evaluate(() => { window.was = kye.world(); });
  await page.evaluate(() => { kye.store.change(() => Object.assign(kye.store.settings, { cheats: true, autoplay: true })); kye.applySettings(); });
  // Somebody has pushed the block into the only way, and lost a life.
  await play(page, board('        ' + '5'.repeat(20), 'K b     ' + '5'.repeat(20), '           *' + '5'.repeat(16), '5'.repeat(28)));
  await page.keyboard.press('ArrowDown');
  await page.waitForFunction(() => kye.world().moves === 1);
  await page.evaluate(() => { const w = kye.world(), b = w.at(3, 17); w.put(3, 17, null); b.px = 9; b.py = 16; w.put(9, 16, b); w.lives = 2; });
  await keep();
  for (const close of [() => page.click('text="Keep playing"'), () => page.keyboard.press('Escape')]) {
    await page.click('#autoplay');
    await popup.waitFor();
    assert.equal(await on(), 'false');
    const before = await now();
    assert.deepEqual([before[0], ...before.slice(2, 5)], [true, 1, 2, 'playing']);
    await page.waitForTimeout(200);
    assert.deepEqual(await now(), before, 'it stands still');
    assert.equal(await page.getByRole('dialog').getByRole('button').count(), 1);
    await close();
    await until(page, 'game');
    const after = await now();
    assert(after[1] - before[1] < 120, 'the time goes on from there');
    assert.deepEqual([after[0], ...after.slice(2)], [before[0], ...before.slice(2)]);
    assert.equal(await on(), 'false');
  }
  // The player goes on.
  await page.keyboard.press('ArrowUp');
  await page.waitForFunction(() => kye.world().moves === 2);
  // Also where nothing has been done yet.
  await play(page, board('K5*', '55'));
  await keep();
  await page.click('#autoplay');
  await popup.waitFor();
  await page.click('text="Keep playing"');
  await until(page, 'game');
  assert.deepEqual([(await now())[0], await on()], [true, 'false']);
}]);

jobs.push(['Autoplay: has the speed button while it plays', 'chromium', {}, async ({ open }) => {
  const page = await open(), speed = page.locator('#speed'), steps = () => page.evaluate(async () => { const n = kye.world().elapsed; await new Promise(r => setTimeout(r, 1000)); return kye.world().elapsed - n; });
  await page.evaluate(() => { kye.store.change(() => Object.assign(kye.store.settings, { cheats: true, autoplay: true })); kye.applySettings(); });
  await play(page, board('K' + ' '.repeat(26), ...Array(16).fill(''), ' '.repeat(27) + '*'));
  assert.equal(await speed.isVisible(), false);
  await page.click('#autoplay');
  await page.waitForFunction(() => kye.world().moves > 1);
  assert.equal(await speed.textContent(), '1×');
  const slow = await steps();
  await speed.click();
  await speed.click();
  assert.equal(await speed.textContent(), '4×');
  assert(await steps() > slow * 2);
  await page.keyboard.press('ArrowDown');
  await page.waitForFunction(() => document.getElementById('autoplay').getAttribute('aria-pressed') === 'false');
  assert.equal(await speed.isVisible(), false);
  assert(await steps() < 90);
}]);

for (const engine of ['chromium', 'firefox', 'webkit']) jobs.push(['events and bug reports', engine, { serviceWorkers: 'block' }, async ({ open, context }) => {
  const events = [], reports = [];
  let answer = 200, late;
  const wait = new Promise(ok => { late = ok; });
  await context.route('**/api/session.php', async r => { await wait; await r.fulfill({ json: { user: null, providers: [], csrf: null, events: '/log.php' } }); });
  await context.route('**/log.php', r => { events.push(r.request().postDataJSON()); return r.fulfill({ status: 200, body: 'ok' }); });
  await context.route('**/api/report.php', r => { reports.push(r.request().postDataJSON()); return r.fulfill({ status: answer, json: answer === 200 ? { ok: true } : { error: 'internal' } }); });
  const page = await open();
  await finishFirst(page); // before the server has answered
  assert.equal(events.length, 0);
  late();
  const got = async n => { for (let t = 0; t < 50 && events.length < n; t++) await page.waitForTimeout(50); return events.splice(0).sort((a, b) => a.event.localeCompare(b.event)); };
  let list = await got(3);
  assert.deepEqual([list[0].reason, ...list.map(e => e.signedin)], ['en', false, false, false]);
  assert.deepEqual(list.map(e => [e.event, e.level]), [['launch', undefined], ['level_complete', 'FIRST'], ['level_started', 'first']]);
  assert(list.every(e => /^[0-9a-f]{32}$/.test(e.pid) && e.pid === list[0].pid && e.version === version));
  assert.match(list[0].browser, { chromium: /Chrome \d+/, firefox: /Firefox \d+/, webkit: /Safari \d+/ }[engine]);
  assert(list[0].os && list[0].platform === 'Web' && list[1].time > 0 && !('cheats' in list[1]));
  // The main switch alone is no cheat.
  await page.evaluate(() => { kye.store.change(() => { kye.store.settings.cheats = true; }); kye.playKey('first'); });
  list = await got(1);
  assert.deepEqual(list.map(e => [e.event, e.level, 'cheats' in e]), [['level_started', 'first', false]]);
  await page.evaluate(() => { kye.toMenu(); });
  await got(1);
  await page.evaluate(() => { kye.store.change(() => { kye.store.settings.god = true; }); kye.playKey('first'); });
  await page.keyboard.press('r');
  list = await got(2);
  assert.deepEqual(list.map(e => [e.event, e.level, e.cheats, e.which]), [['level_restarted', 'FIRST', true, 'god'], ['level_started', 'first', true, 'god']]);
  await page.evaluate(() => { kye.world().fail('Test'); });
  assert.deepEqual((await got(1)).map(e => [e.event, e.level, e.reason]), [['level_failed', 'FIRST', 'Test']]);
  // Autoplay finds no way: Kye is walled in.
  await page.evaluate(() => {
    kye.store.change(() => Object.assign(kye.store.settings, { god: false, autoplay: true }));
    kye.applySettings();
    kye.playKey('first');
    const w = kye.world(), wall = w.grid.find(i => i && i.kind.wall), { px, py } = w.kye;
    for (const [x, y] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (!w.at(px + x, py + y)?.kind.wall) w.put(px + x, py + y, Object.assign(Object.create(Object.getPrototypeOf(wall)), wall, { px: px + x, py: py + y }));
  });
  await got(1);
  await page.click('#autoplay');
  await page.click('text="Keep playing"');
  assert.deepEqual((await got(1)).map(e => [e.event, e.level]), [['autoplay_stuck', 'FIRST']]);
  await page.evaluate(() => { kye.store.change(() => { kye.store.settings.autoplay = false; }); kye.applySettings(); kye.toMenu(); });
  await got(1);
  // Levels from elsewhere count apart, and only say where they are from and how it ends.
  await play(page, board('K*'));
  await page.keyboard.press('r');
  await page.keyboard.press('ArrowRight');
  await until(page, 'complete');
  const own = list => list.map(e => { assert(!('level' in e)); return [e.event, e.reason, e.time > 0]; });
  assert.deepEqual(own(await got(2)), [['custom_result', 'won', true], ['custom_started', 'link', false]], 'trying again before the end is the same game');
  await page.click('#complete >> text="Play again"');
  await page.evaluate(() => { kye.world().fail('Test'); });
  assert.deepEqual(own(await got(2)).map(e => e.slice(0, 2)), [['custom_result', 'lost: Test'], ['custom_started', 'link']]);
  await page.evaluate(() => kye.toMenu());
  await page.click('[data-go=editor]');
  await page.evaluate(() => kye.editor.keep());
  assert.deepEqual(own(await got(1)), [['editor_opened', undefined, false]], 'nothing was changed');
  await page.evaluate(() => { const { editor } = kye; editor.pick('diamond'); editor.put({ x: 9, y: 9 }, 'put'); editor.keep(); editor.put({ x: 9, y: 12 }, 'put'); editor.keep(); editor.level.options = { time: 90 }; });
  assert.deepEqual(own(await got(1)), [['editor_changed', 'empty level', false]], 'once');
  await page.click('#editor >> text=Play');
  await page.waitForFunction(() => kye.world().elapsed > 5);
  await page.keyboard.press('Escape');
  await page.click('text=Back to the editor');
  assert.deepEqual(own(await got(2)), [['editor_play', '2 diamonds, level options', false], ['editor_result', 'left', true]]);
  await page.click('#editor >> text="Save"');
  assert.equal(await page.locator('#save >> text="Save in your account"').count(), 0, 'nobody is signed in');
  await page.click('text=Keep in this browser');
  await page.click('.box .orange:text-is("Keep in this browser")');
  assert.deepEqual(own(await got(1)), [['editor_saved', 'browser', false]]);
  await page.waitForTimeout(200);
  assert.deepEqual(events, []);
  await page.evaluate(() => kye.toMenu());
  await got(0);
  events.length = 0;
  await play(page, board('K*'));
  await page.keyboard.press('ArrowRight');
  await until(page, 'complete');

  await page.evaluate(() => { kye.store.change(() => { delete kye.store.settings.god; }); }); // only the main switch is on
  await page.click('#complete >> text="Main menu"');
  await page.click('[data-go=help]');
  await page.click('text=Report a bug');
  await page.click('#report >> text="Send"');
  assert.equal(reports.length, 0, 'nothing written');
  await page.locator('#report textarea').click();
  await page.keyboard.type('Rrr <b>stuck</b>');
  await page.keyboard.press('ArrowUp');
  assert.equal(await page.evaluate(() => document.activeElement.tagName), 'TEXTAREA');
  answer = 500;
  await page.click('#report >> text="Send"');
  await page.waitForFunction(() => /could not be sent/.test(document.getElementById('note').textContent));
  await page.keyboard.press('Escape');
  await page.click('text=Report a bug');
  assert.equal(await page.inputValue('#report textarea'), 'Rrr <b>stuck</b>', 'still there');
  answer = 200;
  await page.getByLabel('How to reach you').fill('me');
  await page.click('#report >> text="Send"');
  await until(page, 'help');
  assert.equal(reports[1].message, 'Rrr <b>stuck</b>');
  assert.equal(reports[1].contact, 'me');
  assert.match(reports[1].details, new RegExp(`Version: ${version}\\nLevel: `));
  assert.match(reports[1].details, /\nCheats: off\n/);
}]);

for (const engine of ['chromium', 'firefox', 'webkit']) jobs.push(['the letters of the player\'s keyboard', engine, {}, async ({ open, context }) => {
  const press = (page, code, key) => page.evaluate(([code, key]) => { for (const type of ['keydown', 'keyup']) document.activeElement.dispatchEvent(new KeyboardEvent(type, { code, key, bubbles: true, cancelable: true })); }, [code, key]);
  await context.addInitScript(() => Object.defineProperty(navigator, 'keyboard', { configurable: true, value: undefined }));
  const page = await open(), shown = p => p.evaluate(() => ['up', 'left'].map(a => document.querySelector(`[data-action=${a}]`).textContent));
  await press(page, 'KeyW', 'z');
  await page.click('[data-go=settings]');
  assert.deepEqual(await shown(page), ['↑  Z  Num 8', '←  A  Num 4'], 'from what was typed');
  await page.click('[data-action=left]');
  await press(page, 'KeyA', 'q');
  assert.equal((await shown(page))[1], 'Q');
  await page.close();
  const again = await open();
  await again.click('[data-go=settings]');
  assert.deepEqual(await shown(again), ['↑  Z  Num 8', 'Q'], 'known the next time');
  await play(again, board('  K', '', '*'));
  await press(again, 'KeyA', 'q');
  await again.waitForFunction(() => kye.world().kye.x === 2);
  await again.evaluate(() => Object.defineProperty(navigator, 'keyboard', { value: { getLayoutMap: async () => new Map([['KeyW', 'w'], ['KeyA', 'a'], ['Escape', 'x']]) } }));
  await again.keyboard.press('Escape');
  await again.click('#pause >> text=Settings');
  await again.waitForFunction(() => document.querySelector('[data-action=up]').textContent === '↑  W  Num 8');
  assert.deepEqual(await shown(again), ['↑  W  Num 8', 'A'], 'from the browser');
}]);

jobs.push(['undo and redo on every keyboard', 'chromium', {}, async ({ open }) => {
  const page = await open(), rows = () => page.evaluate(() => kye.editor.level.rows.join(''));
  await page.click('[data-go=editor]');
  const press = (code, key, more) => page.evaluate(([code, key, more]) => { const e = new KeyboardEvent('keydown', { code, key, ctrlKey: true, bubbles: true, cancelable: true, ...more }); document.activeElement.dispatchEvent(e); return e.defaultPrevented; }, [code, key, more]);
  const before = await rows();
  await page.evaluate(() => { kye.editor.pick('diamond'); kye.editor.remember(); kye.editor.put({ x: 9, y: 9 }, 'put'); });
  const after = await rows();
  assert.notEqual(before, after);
  for (const [code, key] of [['KeyZ', 'z'], ['KeyW', 'z'], ['KeyY', 'z'], ['KeyZ', 'я'], ['KeyZ', 'ئ']]) {
    assert(await press(code, key));
    assert.equal(await rows(), before, 'undo ' + key);
    assert(await press(code, key.toUpperCase(), { shiftKey: true }));
    assert.equal(await rows(), after, 'redo ' + key);
  }
  assert.equal(await press('KeyZ', 'w'), false, 'left to the browser');
  assert.equal(await rows(), after);
}]);

jobs.push(['a level with a name in another script', 'chromium', { acceptDownloads: true, permissions: ['clipboard-read', 'clipboard-write'] }, async ({ open }) => {
  const page = await open(), button = (where, text) => page.click(`${where} >> text="${text}"`);
  const download = async (where, text) => (await Promise.all([page.waitForEvent('download'), button(where, text)]))[0];
  await page.click('[data-go=editor]');
  for (const name of ['МОЙ УРОВЕНЬ', 'マイステージ', 'ด่านของฉัน', 'مرحلتي', 'मेरा स्तर']) {
    await page.evaluate(() => { kye.editor.pick('kye'); kye.editor.put({ x: 5, y: 5 }, 'put'); kye.editor.pick('diamond'); kye.editor.put({ x: 6, y: 5 }, 'put'); });
    await button('#editor', 'Level options');
    await page.getByLabel('Name').fill(name);
    await button('#level-menu', 'Copy a link');
    const link = await page.evaluate(() => navigator.clipboard.readText());
    await button('#level-menu', 'Copy as K64');
    const k64 = await page.evaluate(() => navigator.clipboard.readText());
    await button('#level-menu', 'Done');
    await button('#editor', 'Save');
    const files = [await download('#save', 'Save as file')];
    assert.deepEqual(files.map(f => f.suggestedFilename()), [name + '.k64']);
    const older = { name: name + '.kye', mimeType: 'text/plain', buffer: Buffer.from(toFile([await page.evaluate(() => kye.editor.level)])) };
    await button('#editor', 'Save');
    await button('#save', 'Keep in this browser');
    await page.click('.box .orange:text-is("Keep in this browser")');
    await button('#editor', 'New');
    const back = async (what, get) => { await button('#editor', 'Open'); await get(); await page.waitForFunction(() => kye.editor.level && kye.editor.level.name !== 'MYLEVEL'); assert.equal(await page.textContent('#editor h2'), name, what); await button('#editor', 'New'); };
    for (const f of [await files[0].path(), older]) await back('file', async () => { const [c] = await Promise.all([page.waitForEvent('filechooser'), button('.box', 'Choose a file')]); await c.setFiles(f); });
    for (const text of [link, k64]) await back('text', async () => { await page.fill('.box input', text); await button('.box', 'Open'); });
    await back('kept', async () => { await button('.box', 'My levels'); await page.locator('#mine .level button', { hasText: name }).first().click(); });
    const other = await open(link.slice(link.indexOf('#')));
    await until(other, 'game');
    assert.equal(await other.textContent('#level-name'), name);
    await other.keyboard.press('ArrowRight');
    await until(other, 'complete');
    await other.click('#complete >> text="Save replay"');
    await other.click('#complete >> text="Levels"');
    await other.click('#levels >> text="Replays"');
    assert.equal(await other.textContent('#replays .level b'), name);
    await other.locator('#replays >> text="More"').first().click();
    await other.click('.box >> text="Copy a link"');
    await other.waitForFunction(() => /was copied/.test(document.getElementById('note').textContent));
    const replay = await other.evaluate(() => navigator.clipboard.readText());
    await other.keyboard.press('Escape');
    await other.click('#levels >> text="Open"');
    await other.fill('.box input', replay);
    await other.click('.box >> text="Open"');
    await until(other, 'game');
    assert.equal(await other.textContent('#level-name'), name);
    await other.close();
  }
}]);

// ---- Every screen, in different sizes and languages ------------------------------------------------------------------

const texts = JSON.parse(fs.readFileSync(path.join(root, 'src/i18n/texts.json'), 'utf8'));
const MARK = '¤'; // at both ends of every text of a made-up language, so that one that is not translated stands out
const made = (forms, word) => Object.fromEntries(texts.map(({ text, plural }) => {
  const change = t => (t.split(/(\{\w+\}|[\s:.,;()]+)/).map(p => (/^[\s:.,;()]*$|^\{/.test(p) ? p : word(p))).join('') + MARK).replace(/^/, MARK);
  return [text, plural === undefined ? change(text) : Array(forms).fill(change(plural))];
}));
const MADE = {
  // Every word is 60 % longer.
  de: made(2, w => w + w.slice(-1).repeat(Math.ceil(w.length * 0.6))),
  ar: made(6, w => [...w].map(c => 'ابتثجحخدذرزسشصضطظعغفقكلمنهوي'[c.codePointAt(0) % 28]).join('')),
};
const real = Object.fromEntries(fs.readdirSync(path.join(root, 'src/i18n')).filter(f => f !== 'texts.json').map(f => [f.slice(0, -5), JSON.parse(fs.readFileSync(path.join(root, 'src/i18n', f), 'utf8'))]));

// Gives the game these languages instead of its own. Returns how a text is said in one.
async function speak(context, languages, code) {
  await context.route('**/assets/test-*.json', r => { const l = languages[/test-(.+)\.json/.exec(r.request().url())[1]]; return l ? r.fulfill({ json: l }) : r.fulfill({ status: 404 }); });
  await context.addInitScript(files => {
    let app;
    Object.defineProperty(window, 'kye', { get: () => app, set: v => { app = v; app.languages = files; } });
  }, Object.fromEntries(Object.keys(languages).map(c => [c, `assets/test-${c}.json`])));
  return key => { const t = code === 'en' ? key : languages[code][key]; assert(t, key); return t; };
}

// Opens one screen after the other and calls look() with the name of each.
async function tour(page, say, look) {
  const named = (where, key) => page.locator(where).locator('button, a.b').filter({ hasText: new RegExp('^' + say(key).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$') }).first();
  const press = (where, key) => named(where, key).click(), escape = () => page.keyboard.press('Escape');
  await look('menu');
  assert.equal(await page.locator('#menu .tiles button').count(), 5);
  await page.click('#account-button');
  await look('account-guest');
  await escape();
  await page.evaluate(() => { kye.account.user = { id: 1, name: 'Player', providers: ['google'], contact: 'me@example.com' }; kye.account.changed(); });
  await page.click('#account-button');
  await look('account');
  await press('#account', 'Delete the account');
  await look('account-delete');
  await escape();
  await escape();
  await page.click('[data-go=settings]');
  await look('settings');
  await page.evaluate(() => { const s = document.querySelector('#settings .scroll'); s.scrollTop = s.scrollHeight / 2; });
  await look('settings-keys');
  await page.click('[data-action=up]');
  await look('settings-press');
  await page.keyboard.press('w');
  await page.locator('#settings .inner > .row:not([hidden]) input[type=checkbox]').check();
  await page.evaluate(() => { const s = document.querySelector('#settings .scroll'); s.scrollTop = s.scrollHeight; });
  await look('settings-end');
  await press('#settings', 'Report a bug');
  await look('report');
  await escape();
  await escape();
  await page.click('[data-go=help]');
  await look('help');
  await page.evaluate(() => { const s = document.querySelector('#help .scroll'); s.scrollTop = s.scrollHeight; });
  await look('help-end');
  await escape();
  await page.evaluate(() => { for (const k of kye.keys.slice(1, 15)) kye.store.finish(k, 5000); });
  await page.click('[data-go=levels]');
  await look('levels');
  await page.fill('.search', 'no such level');
  await look('levels-none');
  await press('#levels .top', 'Open');
  await look('open');
  const two = await page.evaluate(() => [1, 2].map(n => ['NAME ' + n, '', '', ...kye.levelOf('first').rows].join('\n')));
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), press('.box', 'Choose a file')]);
  await chooser.setFiles({ name: 'two.kye', mimeType: 'text/plain', buffer: Buffer.from('2\n' + two.join('\n')) });
  await until(page, 'file');
  await look('file');
  await escape();
  await escape();
  await page.click('[data-go=play]');
  await page.waitForTimeout(200);
  await look('game');
  const share = await page.evaluate(() => { const r = document.getElementById('board').getBoundingClientRect(); return Math.max(r.width / innerWidth, r.height / innerHeight); });
  assert(share > 0.7, 'the board fills ' + share);
  await escape();
  await look('pause');
  await escape();
  await page.evaluate(() => { kye.world().diamonds = 0; });
  await until(page, 'complete');
  await page.waitForTimeout(900);
  await look('complete');
  await page.evaluate(() => { kye.playKey(kye.keys[16]); kye.world().fail('You ran out of lives!'); kye.world().state = 'playing'; kye.world().limit = 1; kye.world().running = true; });
  await until(page, 'failed');
  await page.waitForTimeout(900);
  await look('failed');
  await press('#failed', 'Save replay');
  await press('#failed', 'Levels');
  await look('levels-replay');
  await press('#levels .top', 'Replays');
  await look('replays');
  await press('#replays', 'More');
  await look('replay-more');
  await press('.box', 'Delete');
  await look('replay-delete');
  await escape();
  await page.locator('#replays .level button').first().click();
  await page.waitForTimeout(50);
  await look('replay');
  await until(page, 'replay-over');
  await look('replay-over');
  await page.evaluate(() => { const l = kye.levelOf('first'); kye.play({ ...l, options: { time: 600, moves: 99, sight: 5 } }, 'link'); });
  await page.waitForTimeout(300);
  await look('game-rules');
  await page.evaluate(() => { kye.store.settings.autoplay = true; kye.applySettings(); });
  await page.locator('#autoplay').waitFor();
  await look('game-autoplay');
  await page.evaluate(rows => { kye.store.settings.back = true; kye.applySettings(); kye.play({ name: 'Test', hint: 'hint', message: '', rows, options: { moves: 99 } }, 'link'); }, endless);
  await page.click('#autoplay');
  await page.locator('#autoplay.thinking').waitFor();
  await look('game-thinking');
  await page.click('#autoplay');
  await page.evaluate(() => { delete kye.store.settings.back; kye.applySettings(); });
  await page.evaluate(rows => kye.play({ name: 'Test', hint: 'hint', message: '', rows }, 'link'), board('K5*', '55'));
  await page.click('#autoplay');
  await page.getByRole('dialog').waitFor();
  await look('autoplay-gives-up');
  await escape();
  // The bar at its fullest.
  await page.evaluate(() => {
    kye.store.settings.back = innerWidth >= 360;
    const l = kye.levelOf('first'), rows = l.rows.slice();
    rows[1] = rows[1].slice(0, 20) + 'kXPG' + rows[1].slice(24);
    kye.play({ ...l, rows, options: { time: 600, moves: 99 } }, 'link');
    Object.assign(kye.world(), { keys: 12, diamonds: 24 });
  });
  await page.locator('#keys').waitFor();
  await page.waitForTimeout(100);
  await look('game-keys');
  await page.evaluate(() => { delete kye.store.settings.autoplay; delete kye.store.settings.back; kye.applySettings(); });
  await escape();
  await press('#pause', 'Main menu');
  await page.click('[data-go=editor]');
  await look('editor');
  for (const [name, id] of [['Level options', 'level-menu'], ['Save', 'save']]) { await press('#editor', name); await look(id); await escape(); }
  await page.evaluate(() => { kye.editor.level.options = { time: 90, survive: true, lives: 1, moves: 3, sight: 4 }; kye.editor.level.rows[3] = '5  *' + ' '.repeat(25) + '5'; });
  await press('#editor', 'Level options');
  await look('level-menu-rules');
  await escape();
  await press('#editor', 'Save');
  await press('#save', 'Keep in this browser');
  await look('save-here');
  await page.locator('.box .orange').last().click();
  await press('#editor', 'Open');
  await look('editor-open');
  await press('.box', 'My levels');
  await look('mine');
  await escape();
  await page.evaluate(() => { kye.held = kye.account.user; kye.account.user = null; });
  await press('#editor', 'Save');
  await look('save-guest');
  await escape();
  await page.evaluate(() => { kye.account.user = kye.held; });
  await page.evaluate(() => { kye.editor.level.hint = 'changed'; });
  await press('#editor', 'New');
  await look('unsaved');
}

// Everything is on the screen, and no word sticks out of its button or heading.
const fits = async (page, what, folder) => {
  if (folder && shots) await page.screenshot({ path: `${shots}/${folder}-${what}.png` });
  const bad = await page.evaluate(() => {
    const seen = [...document.querySelectorAll('button, canvas, h2, h3, input, select, .b, .field, .row > span, #time, #moves, #lives, #diamonds, #keys, #note.on')].filter(e => e.offsetParent !== null && !e.closest('.rain'));
    return seen.filter(e => {
      const r = e.getBoundingClientRect(), wide = r.left < -1 || r.right > innerWidth + 1;
      if (e.style.overflowWrap === 'anywhere') return true; // a word is broken
      if (e.tagName === 'SELECT') { const has = e.offsetWidth; e.style.width = 'max-content'; const need = e.offsetWidth; e.style.width = ''; if (need > has + 1) return true; }
      return r.width && (wide || (!e.closest('.scroll, #items, .box') && (r.top < -1 || r.bottom > innerHeight + 1)) || (/^(BUTTON|H2|H3|A|LABEL|SPAN)$/.test(e.tagName) && !e.matches('.level > button, #menu-button') && !e.matches('#editor h2') && e.scrollWidth > e.clientWidth + 1));
    }).map(e => `${e.tagName} ${e.id || e.className}: ${e.textContent}`);
  });
  assert.deepEqual(bad, [], what);
  assert(await page.evaluate(() => [...document.querySelectorAll('.scroll, .box')].every(e => e.scrollWidth <= e.clientWidth + 1)), what + ': wider than the screen');
};

// Text and labels without the mark, apart from what is the same in every language: names, hints and keys, the
// details of a report, the attribution, addresses and what stands alone as a number.
const foreign = page => page.evaluate(mark => {
  const out = [], same = '[dir=auto]:not(h3):not(p):not(input), [lang="en"], #language option, #language-menu, .word, #level-name, #level-hint, [data-action], noscript';
  const odd = t => /\p{L}/u.test(t) && !t.includes(mark) && !/^(Kye|Google|Discord|https:\/\/\S+|K64_…_K64|NAME \d|FIRST|Just for practice|The first level was for practice\.|Push things|See\?\s+Fun, isn't it!|BLOCKS2)$/.test(t);
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = walk.nextNode());) if (n.parentElement.offsetParent !== null && !n.parentElement.closest(same) && odd(n.data)) out.push(n.data);
  for (const e of document.querySelectorAll('[aria-label], [placeholder], [title]')) for (const a of ['aria-label', 'placeholder', 'title']) if (e.hasAttribute(a) && odd(e.getAttribute(a))) out.push(`${a}: ${e.getAttribute(a)}`);
  return out;
}, MARK);

for (const engine of ['chromium', 'firefox', 'webkit']) jobs.push(['another language in the middle of a game', engine, { locale: 'de-AT', serviceWorkers: 'block' }, async ({ open, context }) => {
  await speak(context, MADE, 'de');
  const de = key => MADE.de[key], ar = key => MADE.ar[key];
  const page = await open(), html = () => page.evaluate(() => [document.documentElement.lang, document.documentElement.dir, document.documentElement.className]);
  assert.deepEqual(await html(), ['de', 'ltr', ''], 'the one of the browser');
  assert.equal(await page.textContent('[data-go=levels]'), de('Levels'));
  await play(page, board('K', '', '*'));
  await page.keyboard.down('ArrowRight');
  await page.waitForFunction(() => kye.world().kye.x === 2);
  await page.keyboard.up('ArrowRight');
  await page.keyboard.press('Escape');
  const before = await page.evaluate(() => [kye.world().elapsed, kye.world().kye.x]);
  await page.locator('#pause button', { hasText: de('Settings') }).click();
  const choose = async (code, text) => {
    await page.focus('#language');
    await page.selectOption('#language', code);
    await page.waitForFunction(t => document.querySelector('#settings h2').textContent === t, text);
    assert.equal(await page.evaluate(() => document.activeElement.id), 'language', 'stays chosen');
  };
  assert.equal(await page.inputValue('#language'), '');
  await choose('ar', ar('Settings'));
  assert.deepEqual(await html(), ['ar', 'rtl', '']);
  assert.equal(await page.inputValue('#language'), 'ar');
  assert.equal(await page.locator('.screen').count(), 3, 'nothing is there twice');
  await page.keyboard.press('Escape');
  await until(page, 'pause');
  assert.equal(await page.evaluate(() => document.activeElement.textContent), ar('Settings'), 'back on the button it was opened with');
  assert.deepEqual(await page.evaluate(() => [kye.world().elapsed, kye.world().kye.x]), before, 'the game stands where it was');
  assert.equal(await page.getAttribute('#lives', 'aria-label'), MADE.ar['{n} life'][3].replace('{n}', '3'));
  await page.keyboard.press('Escape');
  await until(page, 'game');
  // The board and the arrows keep their directions.
  await page.keyboard.down('ArrowRight');
  await page.waitForFunction(x => kye.world().kye.x > x, before[1]);
  await page.keyboard.up('ArrowRight');
  await page.waitForTimeout(100);
  const x = await page.evaluate(() => kye.world().kye.x);
  const b = await page.locator('#board').boundingBox();
  await page.mouse.click(b.x + 20.5 * b.width / 30, b.y + (19.5 - await page.evaluate(() => kye.world().kye.y)) * b.height / 20);
  await page.waitForFunction(x => kye.world().kye.x === x + 1, x);
  const [up, left, right] = await page.evaluate(() => { const p = document.getElementById('pad'); p.hidden = false; const x = [1, 3, 4].map(n => p.querySelector(`i:nth-child(${n})`).getBoundingClientRect().left); p.hidden = true; return x; });
  assert(left < up && up < right, 'the buttons on the screen');
  await page.close();
  const again = await open();
  assert.deepEqual(await again.evaluate(() => [document.documentElement.lang, kye.store.settings.language, kye.store.settings.draft]), ['ar', 'ar', undefined]);
  // The editor: its board is not turned round, and its first level speaks the language.
  await again.click('[data-go=editor]');
  assert.equal(await again.textContent('#editor h2'), ar('MYLEVEL'));
  const e = await again.locator('#editor .area canvas').boundingBox();
  await again.mouse.click(e.x + 2.5 * e.width / 30, e.y + 3.5 * e.height / 20);
  assert.equal(await again.evaluate(() => kye.editor.level.rows[3][2]), 'K');
  await again.locator('#editor .top button').first().click();
  await again.click('[data-go=settings]');
  // One that can't be had changes nothing.
  await again.evaluate(() => { kye.languages.fr = 'assets/test-fr.json'; kye.setLanguage('fr'); });
  await again.waitForFunction(() => document.getElementById('note').textContent);
  assert.equal(await again.textContent('#note'), ar('The language could not be loaded. Check the connection and try again.'));
  assert.deepEqual(await again.evaluate(() => [document.documentElement.lang, kye.store.settings.language, document.getElementById('language').value]), ['ar', 'ar', 'ar']);
  await again.selectOption('#language', '');
  await again.waitForFunction(() => document.documentElement.lang === 'de' && !kye.store.settings.language);
  assert.equal(await again.evaluate(() => kye.editor.level.name), ar('MYLEVEL'), 'a level that was changed keeps its texts');
  await again.selectOption('#language', 'en');
  await again.waitForFunction(() => document.querySelector('#settings h2').textContent === 'Settings');
}]);

if (Object.keys(real).length) jobs.push(['every language without a network, and one loaded', 'chromium', { locale: 'en' }, async ({ open, context, site }) => {
  const page = await open();
  await page.evaluate(() => navigator.serviceWorker.ready);
  const files = await page.evaluate(() => kye.languages);
  assert.deepEqual(Object.keys(files).sort(), Object.keys(real).sort());
  assert.deepEqual(await page.evaluate(() => performance.getEntriesByType('resource').map(r => r.name).filter(n => n.endsWith('.json'))), [], 'none for English');
  await context.setOffline(true);
  site.close();
  await page.close();
  const away = await open();
  for (const code of Object.keys(real)) {
    await away.evaluate(c => kye.setLanguage(c), code);
    assert.equal(await away.textContent('[data-go=levels]'), real[code].Levels, code);
  }
  await away.reload();
  await away.waitForFunction(l => document.documentElement.lang === l, Object.keys(real).at(-1));
  assert.equal(await away.evaluate(() => performance.getEntriesByType('resource').filter(r => r.name.endsWith('.json')).length), 1);
}]);

for (const engine of ['chromium', 'firefox', 'webkit']) jobs.push(['a browser that a program drives tells nothing', engine, { serviceWorkers: 'block', locale: 'en' }, async ({ context, site }) => {
  const own = await context.browser().newContext({ serviceWorkers: 'block', locale: 'en' }), sent = [];
  try {
    await own.route('**/api/session.php', r => r.fulfill({ json: { user: null, providers: [], csrf: null, events: '/log.php', replays: true } }));
    own.on('request', r => { if (r.method() === 'POST') sent.push(r.url()); });
    const page = await own.newPage();
    await page.goto(`http://localhost:${site.port}/game/`);
    await page.waitForFunction(() => window.kye && kye.store && kye.store.imported && kye.account.reached);
    assert.equal(await page.evaluate(() => navigator.webdriver), true);
    await finishFirst(page);
    await page.evaluate(() => kye.account.watched('x', 'first'));
    assert.equal(await page.evaluate(() => kye.account.complain({ message: 'x' }).then(() => 'sent', () => 'refused')), 'refused');
    await page.waitForTimeout(500);
    assert.deepEqual(sent, []);
  } finally { await own.close(); }
}]);

for (const engine of ['chromium', 'firefox', 'webkit']) jobs.push(['the server is asked again', engine, { serviceWorkers: 'block', locale: 'en' }, async ({ open, context }) => {
  let asked = 0, answers = false;
  await context.route('**/api/session.php', r => (asked++, answers ? r.fulfill({ json: { user: { id: 'u1', name: 'Ada', providers: ['google'] }, providers: ['google'], csrf: 'c', events: '' } }) : asked === 2 ? r.fulfill({ status: 503, body: 'busy' }) : r.abort()));
  await context.route('**/api/sync.php', r => r.fulfill({ json: { ok: true, levels: {}, last: null } }));
  const page = await open();
  await page.waitForFunction(() => window.kye && kye.account && kye.account.tries === 1);
  assert.deepEqual([await page.locator('#account-button').isVisible(), await page.locator('#sign-in').isVisible()], [false, false], 'nothing is known yet');
  // By itself, after a while.
  await page.waitForFunction(() => kye.account.tries === 2, null, { timeout: 8000 });
  assert.equal(asked, 2);
  // And at once when the connection is back.
  answers = true;
  await page.evaluate(() => dispatchEvent(new Event('online')));
  await page.waitForFunction(() => kye.account.reached);
  assert.equal(await page.locator('#account-button').innerText(), 'Ada');
  assert.equal(asked, 3);
  // Coming back to the page asks only as long as there was no answer.
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.waitForTimeout(4000);
  assert.equal(asked, 3, 'not again once it is known');
}]);

for (const engine of ['chromium', 'firefox', 'webkit']) jobs.push(['a saved level is replaced or kept beside', engine, { serviceWorkers: 'block', locale: 'en' }, async ({ open, context }) => {
  // An account that keeps levels as the site does: with an id the one of that number is replaced.
  const kept = [];
  let last = 0;
  await context.route('**/api/session.php', r => r.fulfill({ json: { user: { id: 'u1', name: 'Ada', providers: ['google'] }, providers: ['google'], csrf: 'c', events: '' } }));
  await context.route('**/api/sync.php', r => r.fulfill({ json: { ok: true, levels: {}, last: null } }));
  await context.route('**/api/levels.php', r => {
    const q = r.request().postDataJSON() || {};
    if (q.delete) kept.splice(kept.findIndex(k => k.id === q.delete), 1);
    if (q.save) { const had = kept.find(k => k.id === q.id); if (had) had.text = q.save; else kept.push({ id: ++last, text: q.save, share: false }); }
    return r.fulfill({ json: { levels: kept } });
  });
  const page = await open();
  await page.waitForFunction(() => kye.account.reached && kye.account.user);
  await page.click('[data-go=editor]');
  await until(page, 'editor');
  const names = where => (where === 'account' ? kept.map(k => fromLink(k.text).name) : page.evaluate(() => kye.store.mine.map(m => m.name)));
  const change = (name, rows) => page.evaluate(([name, rows]) => { const e = kye.editor; if (name !== null) e.level.name = name; if (rows) e.level.rows = rows; e.info(); }, [name, rows]);
  const from = async (name, where) => {
    await page.click('#editor >> text="Open"');
    await page.click('text=My levels');
    await page.locator('#mine .level button', { hasText: name }).filter({ hasText: where === 'account' ? 'In your account' : 'In this browser' }).first().click();
    await until(page, 'editor');
  };
  for (const where of ['account', 'browser']) {
    const save = async answer => {
      await page.click('#editor >> text="Save"');
      await page.click(where === 'account' ? '#save >> text="Save in your account"' : '#save >> text="Keep in this browser"');
      if (where === 'browser') await page.click('.box .orange:text-is("Keep in this browser")');
      if (answer) {
        await page.waitForSelector('text="Replace the level?"');
        assert.deepEqual(await page.locator('.screen:not([hidden]) >> nth=-1').locator('.buttons button').allTextContents(), ['Keep it', 'Save as new', 'Replace it']);
        await page.click(`.buttons >> text="${answer}"`);
      }
      if (answer !== 'Keep it') await page.waitForFunction(() => /Saved in/.test(document.getElementById('note').textContent) && !document.querySelector('.screen.center:not([hidden])'));
      else await page.keyboard.press('Escape');
      await page.evaluate(() => { document.getElementById('note').textContent = ''; });
    };
    await page.evaluate(() => kye.editor.replace({ name: 'MAZE', hint: '', message: '', rows: kye.editor.level.rows.slice() }, 'empty level'));
    await change(null, board('K*'));
    await save();
    assert.deepEqual(await names(where), ['MAZE'], `${where}: the first one`);
    await save();
    assert.deepEqual(await names(where), ['MAZE'], `${where}: the same again asks nothing`);
    // Changed: it asks, and each answer does its own.
    await change(null, board('K**'));
    await save('Keep it');
    await save('Save as new');
    assert.deepEqual(await names(where), ['MAZE', 'MAZE 2'], `${where}: both stay`);
    assert.equal(await page.evaluate(() => kye.editor.level.name), 'MAZE 2');
    await change(null, board('K***'));
    await save('Replace it');
    await change('MAZE', null);
    await save('Save as new');
    assert.deepEqual(await names(where), ['MAZE', 'MAZE 2', 'MAZE 3'], `${where}: the next number that is free`);
    // One that was opened and got another name is still the one that was opened.
    await from('MAZE 2', where);
    await change('OTHER', board('K*b'));
    await save('Replace it');
    assert.deepEqual(await names(where), ['MAZE', 'OTHER', 'MAZE 3'], `${where}: it took the place of the one that was opened`);
    await from('OTHER', where);
    await change('MORE', board('K*bb'));
    await save('Save as new');
    assert.deepEqual(await names(where), ['MAZE', 'OTHER', 'MAZE 3', 'MORE'], `${where}: or stands beside it under its own name`);
    // A new one with a name of its own asks nothing.
    await page.evaluate(() => kye.editor.replace({ name: 'LAST', hint: '', message: '', rows: kye.editor.level.rows.slice() }, 'empty level'));
    await save();
    assert.equal((await names(where)).length, 5);
    if (where === 'account') assert.equal(new Set(kept.map(k => k.id)).size, 5);
  }
}]);

for (const engine of ['chromium', 'firefox', 'webkit']) for (const [locale, missed] of [['nl-NL', 'nl'], ['de-AT', undefined]]) jobs.push([`the languages that are missed, ${locale}`, engine, { serviceWorkers: 'block', locale }, async ({ open, context }) => {
  const events = [];
  await context.route('**/api/session.php', r => r.fulfill({ json: { user: null, providers: [], csrf: null, events: '/log.php' } }));
  await context.route('**/log.php', r => { events.push(r.request().postDataJSON()); return r.fulfill({ body: 'ok' }); });
  const page = await open();
  for (let t = 0; t < 60 && !events.length; t++) await page.waitForTimeout(50);
  assert.deepEqual(events.map(e => [e.event, e.reason, e.languages]), [['launch', locale === 'nl-NL' ? 'en' : 'de', missed]]);
}]);

for (const engine of ['chromium', 'firefox', 'webkit']) jobs.push(['what else is told', engine, { serviceWorkers: 'block', locale: 'en' }, async ({ open, context, site }) => {
  const events = [], whose = [];
  let user = null;
  await context.route('**/api/session.php', r => r.fulfill({ json: { user, providers: ['google', 'discord'], csrf: null, events: '/log.php' } }));
  await context.route('**/api/{sync,logout,delete}.php', r => r.fulfill({ json: { ok: true, levels: {}, last: null } }));
  await context.route('**/log.php', r => { const e = r.request().postDataJSON(); events.push([e.event, e.level, e.reason, e.signedin]); whose.push(e.account); return r.fulfill({ body: 'ok' }); });
  const page = await open();
  const told = async (what, ...want) => {
    for (let t = 0; t < 60 && events.length < want.length; t++) await page.waitForTimeout(50);
    await page.waitForTimeout(100);
    const order = l => l.map(e => JSON.stringify([...e, ...Array(4)].slice(0, 4).map(v => v ?? null))).sort();
    assert.deepEqual(order(events.splice(0)), order(want.map(e => (e.length < 4 ? [...e, ...Array(3 - e.length), false] : e))), what);
  };
  await told('start', ['launch', undefined, 'en']);

  // Leaving a level.
  await page.click('[data-go=play]');
  await page.waitForTimeout(300);
  await page.keyboard.press('Escape');
  await page.click('#pause >> text="Main menu"');
  await told('to the menu', ['level_started', 'first'], ['level_quit', 'FIRST']);
  await finishFirst(page);
  await page.click('#complete >> text="Main menu"');
  await told('a finished level is not given up', ['level_started', 'first'], ['level_complete', 'FIRST']);
  await page.evaluate(() => { kye.playKey('first'); });
  await page.evaluate(() => { kye.playKey('second'); });
  await told('for another level', ['level_started', 'first'], ['level_quit', 'FIRST'], ['level_started', 'second']);
  await page.evaluate(() => { dispatchEvent(new Event('pagehide')); });
  await told('closing the page', ['level_quit', 'SECOND']);
  // Skipping one, from the menu and after losing. The first is not told as a quit as well.
  await page.evaluate(() => { for (const k of kye.keys.slice(10, 20)) kye.store.finish(k, 5000); kye.playKey(kye.keys[2]); });
  await page.waitForTimeout(300);
  await page.keyboard.press('Escape');
  await page.click('#pause >> text="Use a skip (2)"');
  await page.click('.box >> text="Skip"');
  const titles = await page.evaluate(() => kye.keys.slice(2, 5).map(k => kye.levelOf(k).name)), names = await page.evaluate(() => kye.keys.slice(2, 5));
  await told('skipped from the menu', ['level_started', names[0]], ['level_skipped', titles[0], 'from the menu'], ['level_started', names[1]]);
  await page.evaluate(() => { kye.world().fail('You ran out of lives!'); kye.world().state = 'playing'; kye.world().limit = 1; kye.world().running = true; });
  await until(page, 'failed');
  await page.click('#failed >> text="Use a skip (1)"');
  await page.click('.box >> text="Skip"');
  await until(page, 'game');
  const [lost] = events.filter(e => e[0] === 'level_failed');
  await told('skipped after losing', ['level_failed', titles[1], lost && lost[2]], ['level_skipped', titles[1], 'after losing'], ['level_started', names[2]]);
  await page.evaluate(() => { kye.toMenu(); });
  await told('leaving the level after it', ['level_quit', titles[2]]);
  await page.evaluate(() => { kye.store.change(() => { for (const k of kye.keys.slice(10, 20)) delete kye.store.best[k]; }); });
  await page.evaluate(() => { kye.toMenu(); });

  // Settings.
  await page.click('[data-go=settings]');
  const switches = page.locator('#settings input[type=checkbox]');
  await switches.nth(0).check();
  await switches.nth(3).check();
  await switches.nth(0).uncheck();
  await switches.nth(0).check();
  await switches.nth(3).uncheck();
  await switches.nth(0).uncheck();
  await told('cheats, but not the main switch alone', ['cheats_enabled', undefined, 'god mode'], ['cheats_disabled', undefined, 'main switch'], ['cheats_enabled', undefined, 'main switch'], ['cheats_disabled', undefined, 'god mode']);
  await page.click('text="Erase progress"');
  await page.click('.box >> text="Erase"');
  await told('progress', ['reset_progress', 'diamond']);
  await page.keyboard.press('Escape');

  // The editor, links and replays.
  await page.click('[data-go=editor]');
  await page.keyboard.press('k');
  await told('the editor', ['editor_opened'], ['level_shared', undefined, 'text']);
  await page.evaluate(() => { kye.toMenu(); });
  await page.evaluate(() => { location.hash = '#level=xx'; });
  await told('a broken link', ['link_opened', undefined, 'level, not readable']);
  await page.evaluate(() => { dispatchEvent(new Event('appinstalled')); });
  await told('installed', ['game_installed']);

  // Signing in and out.
  assert(whose.splice(0).every(a => a === undefined));
  user = { id: 'me', name: 'Me', providers: ['google'], contact: '', mark: '5.abc' };
  const back = async hash => { await page.goto('about:blank'); await page.goto(`http://localhost:${site.port}/game/${hash}`); await page.waitForFunction(() => window.kye && kye.account && kye.account.reached && !location.hash); };
  await back('#signin=ok&by=google&new=1');
  await told('a new account', ['launch', undefined, 'en', true], ['user_registered', undefined, 'Google', true]);
  await back('#signin=ok&by=discord');
  await told('again', ['launch', undefined, 'en', true], ['user_signedin', undefined, 'Discord', true]);
  await back('#signin=ok&by=discord&link=1');
  await told('one more way to sign in', ['launch', undefined, 'en', true]);
  await page.evaluate(() => kye.account.signOut(false));
  await told('signed out', ['user_signedout', undefined, 'this device', true]);
  assert(whose.length > 5 && whose.every(a => a === '5.abc'), whose.join());
  await page.evaluate(() => kye.account.load());
  await page.evaluate(() => kye.account.remove());
  await told('deleted', ['account_deleted', undefined, undefined, true]);
  user = null;
  await back('#signin=cancelled&by=google');
  await told('cancelled', ['launch', undefined, 'en'], ['signin_failed', undefined, 'cancelled, Google']);
  await back('#signin=failed');
  await told('failed', ['launch', undefined, 'en'], ['signin_failed', undefined, 'failed']);
}]);

for (const engine of ['chromium', 'firefox', 'webkit']) jobs.push(['the language on the main menu', engine, { locale: 'en', serviceWorkers: 'block' }, async ({ open, context }) => {
  const events = [];
  await account(context);
  await context.route('**/log.php', r => { events.push(r.request().postDataJSON()); return r.fulfill({ body: 'ok' }); });
  await speak(context, MADE, 'de');
  const page = await open();
  assert.equal(await page.inputValue('#language-menu'), 'en');
  // The arrow keys stay with the buttons, where nothing is changed by accident.
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.go), 'play');
  await page.selectOption('#language-menu', 'ar');
  await page.waitForFunction(() => document.documentElement.dir === 'rtl');
  const box = await page.locator('#language-place').boundingBox();
  assert(box.x < 20 && box.y < 20, 'top left where the language runs to the left');
  assert.equal(await page.textContent('[data-go=levels]'), MADE.ar.Levels);
  await page.click('[data-go=settings]');
  assert.equal(await page.inputValue('#language'), 'ar');
  await page.selectOption('#language', 'en');
  await page.waitForFunction(() => document.documentElement.dir === 'ltr');
  await page.keyboard.press('Escape');
  assert.equal(await page.inputValue('#language-menu'), 'en');
  for (let t = 0; t < 40 && events.length < 3; t++) await page.waitForTimeout(50);
  assert.deepEqual(events.filter(e => e.event === 'language_changed').map(e => e.reason), ['en to ar', 'ar to en']);
}]);

const account = context => context.route('**/api/session.php', r => r.fulfill({ json: { user: null, providers: ['google', 'discord'], csrf: null, events: '/log.php', replays: true } }));
const sizes = [[320, 568, true], [390, 844, true], [844, 390, true], [768, 1024, true], [1366, 768, false], [2560, 1440, false], [3840, 2160, false]].map(s => ['en', {}, ...s]);
const others = [['de', MADE], ['ar', MADE], ...Object.keys(real).map(code => [code, real])].flatMap(([code, from]) => [[code, from, 360, 640, true], [code, from, 740, 360, true], ...(from === MADE ? [[code, from, 1366, 768, false]] : [])]);
for (const [code, from, w, hh, touch] of [...sizes, ...others]) {
  const name = from === MADE ? 'made-up ' + code : code;
  jobs.push([`fits ${w} × ${hh}, ${name}`, 'chromium', { locale: 'en', viewport: { width: w, height: hh }, hasTouch: touch, isMobile: touch, deviceScaleFactor: touch ? 3 : 1, serviceWorkers: 'block' }, async ({ open, context }) => {
    await account(context);
    await context.route('**/log.php', r => r.fulfill({ body: 'ok' }));
    await context.route('**/api/levels.php', r => r.fulfill({ json: { levels: [{ id: 1, text: toLink({ name: '1', hint: '', message: '', rows: board('K*') }) }] } }));
    const say = await speak(context, from, code);
    await context.addInitScript(code => { if (!localStorage.getItem('kye')) localStorage.setItem('kye', JSON.stringify({ settings: { language: code } })); }, code);
    const page = await open();
    await page.waitForFunction(() => kye.account.reached);
    assert.deepEqual(await page.evaluate(() => [document.documentElement.lang, document.documentElement.dir]), [code, code === 'ar' ? 'rtl' : 'ltr']);
    const faults = [];
    await tour(page, say, async what => {
      try { await fits(page, what, `${from === MADE ? 'made-' : ''}${code}-${w}`); } catch (e) { faults.push(e.message); }
      if (from === MADE) for (const t of await foreign(page)) faults.push(`${what}: not translated: ${t}`);
    });
    assert.deepEqual([...new Set(faults)], []);
  }]);
}

for (const engine of ['chromium', 'firefox', 'webkit']) jobs.push(['the game as a single file, from the disk', engine, {}, () => single(playwright[engine], root)]);

// Four at a time.
const queue = jobs.filter(j => (only[0] === '!' ? !j[0].includes(only.slice(1)) : j[0].includes(only)));
await Promise.all([0, 1, 2, 3].map(async () => { while (queue.length) await part(...queue.shift()); }));
for (const b of Object.values(browsers)) await (await b).close();
console.log(failed ? `${failed} FAILED, ${passed} passed` : `PASS ${passed}`);
process.exit(failed ? 1 : 0);
