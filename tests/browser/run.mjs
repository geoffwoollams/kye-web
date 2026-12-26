// The game in real browsers, without a server part. Usage: run.mjs [picture folder or -] [part of the names to run, or ! and part of those not to run]
import assert from 'node:assert/strict';
import path from 'node:path';
import * as playwright from 'playwright';
import { serve } from './serve.mjs';

const root = path.join(import.meta.dirname, '../..');
const shots = process.argv[2] === '-' ? '' : process.argv[2], only = process.argv[3] || '';
let failed = 0, passed = 0;
const browsers = {};
const browser = name => (browsers[name] ||= playwright[name].launch({ args: name === 'chromium' ? ['--autoplay-policy=no-user-gesture-required'] : [] }));

async function part(name, engine, options, run) {
  const started = Date.now();
  const site = await serve(path.join(root, 'dist'), path.join(root, 'server/Caddyfile.example'));
  const context = await (await browser(engine)).newContext({ viewport: { width: 820, height: 600 }, ...options });
  context.setDefaultTimeout(20000);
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
    await run({ context, open, site, errors });
    assert.deepEqual(errors, []);
    passed++;
    console.log(`ok   ${engine}: ${name} (${((Date.now() - started) / 1000).toFixed(1)} s)`);
  } catch (e) {
    failed++;
    console.log(`FAIL ${engine}: ${name}\n${e.stack}\n${errors.join('\n')}`);
  }
  await context.close();
  site.close();
}

const board = (...lines) => Array.from({ length: 20 }, (_, y) => (y === 0 || y === 19 ? '5'.repeat(30) : ('5' + (lines[y - 1] || '')).padEnd(29) + '5'));
const play = (page, rows) => page.evaluate(r => kye.play({ name: 'Test', hint: 'hint', message: 'Well done', rows: r }, 'link'), rows);
const top = page => page.evaluate(() => { const all = [...document.querySelectorAll('.screen')].filter(e => !e.hidden); return all.length ? all[all.length - 1].id : 'game'; });
const until = async (page, id) => page.waitForFunction(want => { const all = [...document.querySelectorAll('.screen')].filter(e => !e.hidden); return (all.length ? all[all.length - 1].id : 'game') === want; }, id, { timeout: 20000 });
const best = page => page.evaluate(() => kye.store.best);
// The first level: the diamond is beside Kye.
const finishFirst = async page => {
  await page.evaluate(() => kye.playKey(kye.keys[0]));
  await page.waitForTimeout(250);
  for (const key of ['ArrowRight', 'ArrowRight', 'ArrowRight']) { if (await top(page) !== 'game') break; await page.keyboard.press(key); await page.waitForTimeout(80); }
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
  }]);
}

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
  await page.click('#editor >> text="Save"');
  await page.click('text=Save as .kye (legacy)');
  assert.match(await page.textContent('.screen:not([hidden]) >> text=Left out will be'), /time limit 1:30, 1 life, darkness/);
  await page.keyboard.press('Escape');
  await page.click('#editor >> text="Save"');
  await page.click('text=Save as .kye (legacy)');
  const [old] = await Promise.all([page.waitForEvent('download'), page.click('button:text-is("Save as .kye")')]);
  assert.equal(old.suggestedFilename(), 'Made bhereb.kye');
  await page.click('#editor >> text="Save"');
  await page.click('text=Keep in this browser');
  await page.click('#editor >> text="New"');
  assert.equal(await page.textContent('#editor h2'), 'MYLEVEL');
  await page.click('#editor >> text="Open"');
  await page.click('text=My levels');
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
  for (const [file, time] of [[download, '01:30'], [old, '']]) {
    const [chooser] = await Promise.all([other.waitForEvent('filechooser'), other.click('text=Choose a file')]);
    await chooser.setFiles(await file.path());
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

for (const engine of ['chromium', 'firefox', 'webkit']) jobs.push(['replays: save, watch, pass on', engine, { acceptDownloads: true, serviceWorkers: 'block' }, async ({ open, context }) => {
  const sent = [];
  await context.route('**/api/session.php', r => r.fulfill({ json: { user: null, providers: [], csrf: null, events: '', replays: true } }));
  await context.route('**/api/replay.php', r => { sent.push(r.request().postDataJSON()); return r.fulfill({ json: { ok: true } }); });
  const page = await open();
  await page.waitForFunction(() => kye.account.reached);
  await finishFirst(page);
  const time = (await best(page)).first;
  for (let n = 0; n < 40 && !sent.length; n++) await page.waitForTimeout(50);
  assert.equal(sent.length, 1);
  assert(/^[\w-]{100,3000}$/.test(sent[0].replay) && /^[0-9a-f]{32}$/.test(sent[0].pid));
  await page.click('#complete >> text="Save replay"');
  await page.click('#complete >> text="Replay saved"');
  await page.click('#complete >> text="Levels"');
  assert.equal(await page.locator('.level >> text="Replay"').count(), 1);
  await page.click('.level >> text="Replay"');
  assert.equal(await page.locator('#replays .level').count(), 1, 'kept once');
  await page.click('#replays .level button');
  await until(page, 'game');
  assert.match(await page.textContent('#level-hint'), /^Replay: completed in 00:0/);
  await page.keyboard.press('ArrowDown'); // changes nothing
  await until(page, 'replay-over');
  assert.doesNotMatch(await page.textContent('#replay-over'), /differently/);
  assert.equal(await page.evaluate(() => Math.round(kye.world().elapsed * 1000 / 60)), time);
  await page.keyboard.press('Enter');
  await until(page, 'game');
  await page.evaluate(() => document.getElementById('speed').click()); // at once: the replay is short
  assert.equal(await page.textContent('#speed'), '2×');
  await until(page, 'replay-over');
  assert.deepEqual(await best(page), { first: time });
  assert.equal(sent.length, 1, 'watching sends nothing');
  const [file] = await Promise.all([page.waitForEvent('download'), page.click('text=Save as a file')]);
  assert.match(file.suggestedFilename(), /^FIRST 00-0\d\.kyereplay$/);

  // A lost level that is not built in, with the pointer.
  await play(page, board('K', '', 'e       T', '', '*'));
  const b = await page.locator('#board').boundingBox();
  await page.mouse.move(b.x + 8.5 * b.width / 30, b.y + 2.5 * b.height / 20);
  await page.mouse.down({ button: 'right' });
  await page.mouse.up({ button: 'right' });
  await page.evaluate(() => { kye.world().lives = 1; });
  await until(page, 'failed');
  const reason = await page.evaluate(() => [kye.world().state, kye.world().kye.x, kye.world().kye.y]);
  await page.click('#failed >> text="Save replay"');
  await page.click('#failed >> text="Main menu"');
  await page.click('[data-go=levels]');
  await page.click('#levels >> text="Replays"');
  assert.equal(await page.locator('#replays .level').count(), 2);
  const code = await page.evaluate(() => JSON.parse(localStorage.getItem('kye_replays'))[0].code);
  await page.locator('#replays >> text="More"').first().click();
  await page.click('.box >> text="Delete"');
  await page.click('.box >> text="Delete"');
  assert.equal(await page.locator('#replays .level').count(), 1);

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
  await chooser.setFiles(await file.path());
  await until(other, 'game');
  assert.equal(await other.textContent('#level-name'), 'FIRST');
  await other.keyboard.press('Escape');
  await until(other, 'pause');
  await other.click('text=Watch from the start');
  await until(other, 'replay-over');
  await other.click('text="Keep it"');
  assert.equal(await other.evaluate(() => JSON.parse(localStorage.getItem('kye_replays')).length), 1);
  // A level key that is no level, and the rest still starts.
  const odd = await other.evaluate(() => { const c = JSON.parse(localStorage.getItem('kye_replays'))[0].code; return btoa(atob(c.replace(/-/g, '+').replace(/_/g, '/')).replace('\x05first', '\x0bconstructor')).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_'); });
  const strange = await open('#replay=' + odd);
  await strange.waitForFunction(() => kye.account.reached);
  assert.match(await strange.textContent('#note'), /not the level as it is/);
  const bad = await open('#replay=AAAA');
  assert.match(await bad.textContent('#note'), /does not hold a replay/);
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
  assert.match(await page.textContent('#complete .time'), /Not kept/);
  assert.deepEqual(await best(page), {});
  // Without the main switch nothing of it counts.
  await page.evaluate(() => { kye.store.change(() => { delete kye.store.settings.cheats; }); kye.applySettings(); });
  assert.equal(await page.evaluate(() => kye.store.unlocked(kye.keys[5])), false);
  await finishFirst(page);
  assert.deepEqual(Object.keys(await best(page)), ['first']);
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
  assert.deepEqual(list.map(e => [e.event, e.level]), [['launch', undefined], ['level_complete', 'FIRST'], ['level_started', 'first']]);
  assert(list.every(e => /^[0-9a-f]{32}$/.test(e.pid) && e.pid === list[0].pid && e.version === '3.1.0016'));
  assert.match(list[0].browser, { chromium: /Chrome \d+/, firefox: /Firefox \d+/, webkit: /Safari \d+/ }[engine]);
  assert(list[0].os && list[0].platform === 'Web' && list[1].time > 0 && !('cheats' in list[1]));
  await page.evaluate(() => { kye.store.change(() => { kye.store.settings.cheats = true; }); kye.playKey('first'); });
  await page.keyboard.press('r');
  list = await got(2);
  assert.deepEqual(list.map(e => [e.event, e.level, e.cheats]), [['level_restarted', 'FIRST', true], ['level_started', 'first', true]]);
  await page.evaluate(() => { kye.world().fail('Test'); });
  assert.deepEqual((await got(1)).map(e => [e.event, e.level, e.reason]), [['level_failed', 'FIRST', 'Test']]);
  // Levels from elsewhere and tests in the editor are not counted.
  await play(page, board('K*'));
  await page.keyboard.press('r');
  await page.keyboard.press('ArrowRight');
  await until(page, 'complete');
  await page.waitForTimeout(200);
  assert.deepEqual(events, []);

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
  assert.match(reports[1].details, /Version: 3\.1\.0016\nLevel: /);
}]);

for (const [w, hh, touch] of [[320, 568, true], [390, 844, true], [844, 390, true], [768, 1024, true], [1366, 768, false], [2560, 1440, false], [3840, 2160, false]]) {
  jobs.push([`fits ${w} × ${hh}`, 'chromium', { viewport: { width: w, height: hh }, hasTouch: touch, isMobile: touch, deviceScaleFactor: touch ? 3 : 1 }, async ({ open }) => {
    const page = await open();
    const fits = async what => {
      const bad = await page.evaluate(() => [...document.querySelectorAll('button, canvas, h2, input, select')].filter(e => {
        if (e.offsetParent === null || e.closest('.scroll, #items, .rain')) return false;
        const r = e.getBoundingClientRect();
        return r.width && (r.left < -1 || r.top < -1 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1);
      }).map(e => e.id || e.textContent || e.tagName));
      assert.deepEqual(bad, [], what);
      assert(await page.evaluate(() => [...document.querySelectorAll('.scroll')].every(e => e.scrollWidth <= e.clientWidth + 1)), what + ': wider than the screen');
      if (shots) await page.screenshot({ path: `${shots}/${w}-${what}.png` });
    };
    await fits('menu');
    assert.equal(await page.locator('#menu .tiles button').count(), 5);
    await page.click('[data-go=settings]');
    await page.click('text=Report a bug');
    await fits('report');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    for (const s of ['levels', 'settings', 'help', 'editor']) { await page.click(`[data-go=${s}]`); await fits(s); await page.locator('.screen.full .top button').first().click(); }
    await page.click('[data-go=play]');
    await page.waitForTimeout(200);
    await fits('game');
    const share = await page.evaluate(() => { const r = document.getElementById('board').getBoundingClientRect(); return Math.max(r.width / innerWidth, r.height / innerHeight); });
    assert(share > 0.7, 'the board fills ' + share);
    await page.keyboard.press('Escape');
    await fits('pause');
    await page.keyboard.press('Escape');
    await page.evaluate(() => { kye.world().diamonds = 0; });
    await until(page, 'complete');
    await page.waitForTimeout(900);
    await fits('complete');
    await page.evaluate(() => { kye.playKey('first'); kye.world().fail('You ran out of lives!'); kye.world().state = 'playing'; kye.world().limit = 1; kye.world().running = true; });
    await until(page, 'failed');
    await page.waitForTimeout(900);
    await fits('failed');
    await page.click('#failed >> text="Save replay"');
    await page.click('#failed >> text="Levels"');
    await fits('levels-replay');
    await page.click('#levels >> text="Replays"');
    await fits('replays');
    await page.locator('#replays >> text="More"').click();
    await fits('replay-more');
    await page.keyboard.press('Escape');
    await page.locator('#replays .level button').first().click();
    await until(page, 'replay-over');
    await fits('replay-over');
    await page.evaluate(() => { const l = kye.levelOf('first'); kye.play({ ...l, options: { time: 600, moves: 99, sight: 5 } }, 'link'); });
    await page.waitForTimeout(300);
    await fits('game-rules');
    await page.keyboard.press('Escape');
    await page.click('text=Main menu');
    await page.click('[data-go=editor]');
    for (const [name, id] of [['Level options', 'level-menu'], ['Save', 'save']]) { await page.click(`#editor button:text-is("${name}")`); await fits(id); await page.keyboard.press('Escape'); }
  }]);
}

// Four at a time.
const queue = jobs.filter(j => (only[0] === '!' ? !j[0].includes(only.slice(1)) : j[0].includes(only)));
await Promise.all([0, 1, 2, 3].map(async () => { while (queue.length) await part(...queue.shift()); }));
for (const b of Object.values(browsers)) await (await b).close();
console.log(failed ? `${failed} FAILED, ${passed} passed` : `PASS ${passed}`);
process.exit(failed ? 1 : 0);
