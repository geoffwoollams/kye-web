// Accounts in the browser, with the whole server part and a stand-in for the sign-in providers.
import assert from 'node:assert/strict';
import { chromium, firefox, webkit } from 'playwright';

const HOME = 'https://example.com/game/';
const errors = [];

async function device(browser, name) {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 820, height: 600 } });
  context.setDefaultTimeout(30000);
  // The game tells nothing in a browser that a program drives; here it is to.
  await context.addInitScript(() => Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false, configurable: true }));
  const told = [];
  let page;
  const tab = async () => {
    page = await context.newPage();
    page.on('pageerror', e => errors.push(name + ': ' + (e.stack || e.message)));
    page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|SSL|certificate/i.test(m.text())) errors.push(`${name}: ${m.text()}`); });
    page.on('request', r => { if (r.method() === 'POST' && new URL(r.url()).pathname === '/events') { const e = r.postDataJSON(); told.push([e.event, e.reason, e.signedin].join()); } });
  };
  await tab();
  // Firefox under test sometimes never finishes loading a page, even one of plain text, from a site with a certificate of its own.
  // That tab can't be used any more.
  const ready = timeout => page.waitForFunction(() => window.kye && kye.store && kye.store.imported && kye.account && kye.account.reached && !kye.account.busy, null, { timeout });
  const go = async (load, address = HOME, tries = 3) => {
    try { await load(); await ready(12000); } catch (e) {
      if (tries < 2 || name.startsWith('chromium') || !/Timeout/.test(e.message)) throw e;
      console.log(`     ${name}: loading once more`);
      const stuck = page;
      await tab();
      stuck.close().catch(() => {});
      await go(() => page.goto(address, { timeout: 12000, waitUntil: 'commit' }), address, tries - 1);
    }
  };
  const d = {
    get page() { return page; }, context, told,
    ready: () => ready(30000),
    open: async (address = HOME) => { await go(() => page.goto(address, { timeout: 12000, waitUntil: 'commit' }), address); await d.ready(); },
    reload: async () => { await go(() => page.reload({ timeout: 12000, waitUntil: 'commit' })); await d.ready(); },
    best: () => page.evaluate(() => kye.store.best),
    finish: (key, ms) => page.evaluate(([k, t]) => { kye.store.finish(k, t); kye.store.played(k); }, [key, ms]),
    sync: () => page.evaluate(() => kye.account.sync()),
    user: () => page.evaluate(() => kye.account.user),
    // Like the button, but as a certain person at the provider.
    signIn: async (provider, who, link = '') => {
      const r = await context.request.get(`${HOME}api/login.php?provider=${provider}${link}`, { maxRedirects: 0, ignoreHTTPSErrors: true });
      const back = await context.request.get(`${r.headers().location}&test_user=${who}`, { maxRedirects: 0 });
      await go(() => page.goto(back.headers().location, { timeout: 12000, waitUntil: 'commit' }), new URL(back.headers().location, HOME).href);
      await d.ready();
    },
  };
  return d;
}

async function all(kind) {
  const name = kind.name(), browser = await kind.launch(), tag = name + '-' + Math.random().toString(36).slice(2, 7);
  const a = await device(browser, name + ' A'), b = await device(browser, name + ' B');
  await Promise.all([a.open(), b.open()]);
  const keys = await a.page.evaluate(() => kye.keys);

  // The main menu has the buttons to sign in, and the way to what an account keeps.
  assert.deepEqual(await a.page.locator('#sign-in .brand').allTextContents(), ['google', 'microsoft', 'discord'].map(p => 'Sign in with ' + p[0].toUpperCase() + p.slice(1)));
  await a.page.click('#account-button');
  await a.page.waitForSelector('#account .stack .brand');
  await a.page.keyboard.press('Escape');
  const asked = b.page.waitForRequest(r => r.url().includes('api/login.php'));
  await b.page.route('**/api/login.php*', r => r.abort());
  await b.page.click('#sign-in .discord');
  assert.match((await asked).url(), /login\.php\?provider=discord$/);
  await b.page.unroute('**/api/login.php*');
  await b.open();

  // Two guests, then the same account: nothing is lost and the better time wins.
  await a.finish(keys[0], 5000);
  await a.finish(keys[1], 9000);
  await b.finish(keys[0], 4000);
  await b.finish(keys[2], 7000);
  await a.signIn('google', tag);
  assert((await a.user()).providers.includes('google'));
  assert.match(await a.page.textContent('#note'), /Signed in/);
  assert.deepEqual([await a.page.locator('#sign-in').isHidden(), await a.page.getAttribute('#account-button', 'class')], [true, 'plain']);
  await b.signIn('google', tag);
  assert(a.told.includes('user_registered,Google,true') && !a.told.some(e => e.startsWith('user_signedin')), a.told.join(' '));
  assert(b.told.includes('user_signedin,Google,true') && !b.told.some(e => e.startsWith('user_registered')), b.told.join(' '));
  const both = { [keys[0]]: 4000, [keys[1]]: 9000, [keys[2]]: 7000 };
  assert.deepEqual(await b.best(), both);
  await a.sync();
  assert.deepEqual(await a.best(), both);

  // Both play on without a connection, then meet again.
  await a.context.setOffline(true);
  await b.context.setOffline(true);
  await a.finish(keys[3], 3000);
  await b.finish(keys[4], 2000);
  await b.finish(keys[3], 3500);
  assert.equal(await a.sync(), false);
  await a.context.setOffline(false);
  await b.context.setOffline(false);
  await Promise.all([a.sync(), b.sync()]);
  await a.sync();
  await b.sync();
  Object.assign(both, { [keys[3]]: 3000, [keys[4]]: 2000 });
  assert.deepEqual(await a.best(), both);
  assert.deepEqual(await b.best(), both);
  await a.reload();
  assert.equal(await a.page.textContent('#level-name'), await b.page.evaluate(k => kye.levelOf(k).name, keys[5]), 'goes on after the highest level of both devices');

  // The first level was altered. A device with an earlier version of the game sends its old time: it shows nowhere here.
  const shown = d => d.page.evaluate(() => kye.store.time('first'));
  await b.page.evaluate(() => kye.account.post('sync', { levels: { first: 1000 }, skipped: [], last: null }));
  both.first = 1000;
  await a.sync();
  await b.sync();
  assert.deepEqual([await a.best(), await b.best(), await shown(a), await shown(b)], [both, both, 4000, 4000]);
  const file = await (await a.context.request.get(HOME + 'api/export.php')).json();
  assert.deepEqual([file.levels.first.best_ms, file.levels.first.on_any_board.best_ms, Object.keys(file.levels).length], [4000, 1000, 5]);

  // A skip used on one device is used on the other.
  const skips = d => d.page.evaluate(() => [kye.store.skips, kye.store.skipped]);
  assert.deepEqual([await skips(a), await skips(b)], [[1, []], [1, []]]);
  assert.equal(await a.page.evaluate(k => kye.store.skip(k), keys[5]), true);
  await a.sync();
  await b.sync();
  assert.deepEqual([await skips(a), await skips(b)], [[0, [keys[5]]], [0, [keys[5]]]]);
  assert.equal(await b.page.evaluate(() => kye.store.highest), keys[6]);
  // So is one passed with cheats, until it is finished without them.
  const cheated = d => d.page.evaluate(() => kye.store.cheated);
  await a.page.evaluate(k => kye.store.finishCheated(k), keys[6]);
  await a.sync();
  await b.sync();
  assert.deepEqual([await cheated(b), await b.page.evaluate(() => kye.store.highest)], [[keys[6]], keys[7]]);

  // The screen: a second way to sign in, one that is taken, signing out.
  await a.page.click('#account-button');
  await a.signIn('discord', tag, '&link=1');
  assert.deepEqual((await a.user()).providers.sort(), ['discord', 'google']);
  const c = await device(browser, name + ' C');
  await c.open();
  await c.signIn('microsoft', tag + 'x');
  assert.deepEqual(await c.best(), {});
  await c.signIn('discord', tag, '&link=1');
  assert.match(await c.page.textContent('#note'), /already belongs/);
  assert(c.told.includes('signin_failed,taken, Discord,true'), c.told.join(' '));
  await a.page.click('#account-button');
  await a.page.locator('#account .row', { hasText: 'Discord' }).getByText('Remove').click();
  await a.page.waitForFunction(() => kye.account.user.providers.length === 1);
  await a.page.click('text="Sign out"');
  await a.page.waitForFunction(() => !kye.account.user);
  assert.deepEqual(await a.best(), {});
  await a.reload();
  assert.deepEqual(await a.best(), {}, 'the next guest starts from the beginning');
  assert.deepEqual(await skips(a), [0, []]);
  assert.deepEqual(await cheated(a), []);
  await a.signIn('google', tag);
  assert.deepEqual(await a.best(), both, 'and the account still has everything');
  assert.deepEqual([await skips(a), await cheated(a)], [[0, [keys[5]]], [keys[6]]]);

  // Signing out everywhere ends the other device's session, but it loses nothing.
  await a.page.click('#account-button');
  await a.page.click('text=Sign out everywhere');
  await a.page.waitForFunction(() => !kye.account.user);
  await b.finish(keys[5], 1000);
  assert.equal(await b.sync(), false);
  assert.equal(await b.user(), null);
  Object.assign(both, { [keys[5]]: 1000 });
  assert.deepEqual(await b.best(), both);
  await b.signIn('google', tag);
  assert.deepEqual(await b.best(), both);
  await b.page.click('#account-button');
  await b.page.click('text=Delete the account');
  await b.page.click('.box >> text="Delete"');
  await b.page.waitForFunction(() => !kye.account.user);
  assert.deepEqual(await b.best(), both, 'stays on the device');
  await b.signIn('google', tag);
  assert.equal((await b.user()).providers.length, 1);

  // Another person at the same browser gets nothing of the one before.
  await b.context.clearCookies({ name: /kye_s$/ });
  await b.signIn('microsoft', tag + 'y');
  assert.deepEqual(await b.best(), {});

  // A new device goes on where the account was, without a reload.
  const e = await device(browser, name + ' E');
  await e.open();
  await e.signIn('google', tag);
  await e.page.waitForFunction(k => kye.levelOf(k).name === document.getElementById('level-name').textContent, keys[7]);

  // A level from the editor is kept in the account, shows on the other device, and is counted when somebody plays it.
  const drawn = (d, rows) => d.page.evaluate(put => { kye.editor.replace({ ...kye.editor.level, name: 'Shared <b>' }, 'empty level'); kye.editor.pick('diamond'); for (const [x, y] of put) kye.editor.put({ x, y }, 'put'); kye.editor.keep(); }, rows);
  const keep = async d => { await d.page.click('#editor >> text="Save"'); await d.page.click('#save >> text="Save in your account"'); };
  const note = (d, text) => d.page.waitForFunction(t => document.getElementById('note').textContent.includes(t), text);
  await e.page.evaluate(() => kye.toMenu());
  await e.page.click('[data-go=editor]');
  await drawn(e, [[9, 9]]);
  await keep(e);
  await note(e, 'Saved in your account');
  assert.deepEqual(await e.page.evaluate(() => kye.account.levels().then(l => l.map(x => x.share))), [false], 'only shared when asked');
  assert(e.told.includes('editor_changed,empty level,true') && e.told.includes('editor_saved,account,true'), e.told.join(' '));
  await e.page.click('#editor >> text="Play"');
  await e.page.waitForFunction(() => kye.game().from === 'editor');
  await e.page.evaluate(() => kye.editor.back());
  await e.page.waitForSelector('#editor');
  await drawn(e, [[10, 9]]);
  await e.page.click('#editor >> text="Save"');
  await e.page.check('#save .tick input');
  await e.page.click('#save >> text="Save in your account"');
  await e.page.click('text="Replace it"');
  await e.page.waitForFunction(() => !document.getElementById('save'));
  await e.page.click('#editor >> text="Save"');
  await e.page.waitForFunction(() => document.querySelector('#save .tick input').checked);
  await e.page.keyboard.press('Escape');
  assert.deepEqual(await e.page.evaluate(() => kye.account.levels().then(l => l.map(x => x.share))), [true]);
  const g = await device(browser, name + ' G');
  await g.open();
  await g.signIn('google', tag);
  await g.page.click('[data-go=editor]');
  await g.page.click('#editor >> text="Open"');
  await g.page.click('text="My levels"');
  await g.page.waitForSelector('#mine .level');
  assert.deepEqual(await g.page.locator('#mine .level .t').allInnerTexts().then(l => l.map(x => x.split(/\n+/).filter(Boolean))), [['Shared <b>', 'In your account']]);
  await g.page.waitForFunction(() => document.querySelector('#mine canvas.map').width > 0);
  await g.page.locator('#mine .level button').first().click();
  assert.equal(await g.page.evaluate(() => kye.editor.level.rows.join('').split('*').length - 1), 2);
  await g.page.click('#editor >> text="Open"');
  await g.page.click('text="My levels"');
  await g.page.click('#mine .level >> text="Delete"');
  await g.page.click('.box >> text="Delete"');
  await g.page.waitForFunction(() => document.querySelector('#mine') && !document.querySelector('#mine .level'));
  assert.deepEqual(await e.page.evaluate(() => kye.account.levels()), []);
  await g.page.context().close();
  await e.page.evaluate(() => { kye.toMenu(); });

  // Without an account a level that is saved as a file is sent too, but only with the tick.
  const s = await device(browser, name + ' S');
  await s.open();
  await s.page.click('[data-go=editor]');
  await drawn(s, [[8, 8]]);
  const sent = [];
  s.page.on('request', r => { if (/share\.php/.test(r.url())) sent.push(JSON.parse(r.postData())); });
  const asFile = async () => { await Promise.all([s.page.waitForEvent('download'), s.page.click('#save >> text="Save as file"')]); };
  await s.page.click('#editor >> text="Save"');
  await asFile();
  await s.page.waitForFunction(() => !document.getElementById('save'));
  await s.page.click('#editor >> text="Save"');
  await s.page.check('#save .tick input');
  await asFile();
  await note(s, 'Saved, and sent for the Community Levels page.');
  assert.deepEqual(sent.map(x => Object.keys(x).sort()), [['level', 'pid']]);
  await s.page.click('#editor >> text="Save"');
  await s.page.check('#save .tick input');
  await s.page.click('#save >> text="Keep in this browser"');
  await s.page.click('.box .orange:text-is("Keep in this browser")');
  await note(s, 'Saved, and sent for the Community Levels page.');
  assert.equal(sent.length, 2);
  await s.page.context().close();

  // A bug report reaches the server.
  await e.page.click('[data-go=settings]');
  await e.page.click('text=Report a bug');
  await e.page.locator('#report textarea').fill('From ' + tag);
  assert.equal(await e.page.getByLabel('How to reach you').inputValue(), await e.page.evaluate(() => (kye.account.user ? kye.account.user.contact : '')));
  await e.page.click('#report >> text="Send"');
  await e.page.waitForFunction(() => /was sent/.test(document.getElementById('note').textContent));

  // A saved replay gets a short link from the server, which opens in another browser and goes with the replay.
  await e.page.evaluate(() => { kye.toMenu(); kye.playKey('first'); });
  await e.page.waitForTimeout(250);
  await e.page.keyboard.down('ArrowDown');
  await e.page.waitForFunction(() => kye.world().state !== 'playing', null, { timeout: 15000 });
  await e.page.keyboard.up('ArrowDown');
  await e.page.click('#complete >> text="Save replay"');
  await e.page.waitForFunction(() => JSON.parse(localStorage.getItem('kye_replays'))[0].id);
  const code = await e.page.evaluate(() => JSON.parse(localStorage.getItem('kye_replays'))[0]);
  const f = await device(browser, name + ' F');
  await f.open(HOME + '#replay=' + code.id);
  await f.page.waitForFunction(() => window.kye && kye.game && kye.game().replay);
  assert.equal(await f.page.evaluate(async id => (await kye.replayOf(id)).steps, code.id), code.steps);
  await e.page.evaluate(k => { const l = JSON.parse(localStorage.getItem('kye_replays')); localStorage.setItem('kye_replays', JSON.stringify(l.filter(r => r.id !== k.id))); return kye.account.unsaveReplay(k.id); }, code);
  assert.equal(await f.page.evaluate(id => kye.replayOf(id), code.id), null);
  await e.page.evaluate(() => { kye.toMenu(); });

  // An error on the way there and back shows the game.
  await e.page.goto(HOME + 'api/login.php?provider=nobody');
  assert.equal(e.page.url().replace(/#.*/, ''), HOME);

  // The real button.
  const d = await device(browser, name + ' D');
  await d.open();
  await d.page.click('#account-button');
  await d.page.click('#account .discord');
  await d.page.waitForFunction(() => window.kye && kye.account && kye.account.user);
  await d.ready();
  await browser.close();
  console.log('ok  ', name);
}

// A page of a stuck browser never answers.
setTimeout(() => { console.log('FAIL not over after 150 s'); process.exit(1); }, 150000).unref();
const results = await Promise.allSettled([chromium, firefox, webkit].map(all));
for (const r of results) if (r.status === 'rejected') console.log('FAIL', r.reason.stack);
if (errors.length) console.log(errors.join('\n'));
process.exit(errors.length || results.some(r => r.status === 'rejected') ? 1 : 0);
