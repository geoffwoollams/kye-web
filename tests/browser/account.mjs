// Accounts in the browser, with the whole server part and a stand-in for the sign-in providers.
import assert from 'node:assert/strict';
import { chromium, firefox, webkit } from 'playwright';

const HOME = 'https://example.com/game/';
const errors = [];

async function device(browser, name) {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 820, height: 600 } });
  context.setDefaultTimeout(30000);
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
    open: async () => { await go(() => page.goto(HOME, { timeout: 12000, waitUntil: 'commit' })); await d.ready(); },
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

  // Two guests, then the same account: nothing is lost and the better time wins.
  await a.finish(keys[0], 5000);
  await a.finish(keys[1], 9000);
  await b.finish(keys[0], 4000);
  await b.finish(keys[2], 7000);
  await a.signIn('google', tag);
  assert((await a.user()).providers.includes('google'));
  assert.match(await a.page.textContent('#note'), /Signed in/);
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

  // A skip used on one device is used on the other.
  const skips = d => d.page.evaluate(() => [kye.store.skips, kye.store.skipped]);
  assert.deepEqual([await skips(a), await skips(b)], [[1, []], [1, []]]);
  assert.equal(await a.page.evaluate(k => kye.store.skip(k), keys[5]), true);
  await a.sync();
  await b.sync();
  assert.deepEqual([await skips(a), await skips(b)], [[0, [keys[5]]], [0, [keys[5]]]]);
  assert.equal(await b.page.evaluate(() => kye.store.highest), keys[6]);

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
  await a.signIn('google', tag);
  assert.deepEqual(await a.best(), both, 'and the account still has everything');
  assert.deepEqual(await skips(a), [0, [keys[5]]]);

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
  await e.page.waitForFunction(k => kye.levelOf(k).name === document.getElementById('level-name').textContent, keys[6]);

  // A bug report reaches the server.
  await e.page.click('[data-go=settings]');
  await e.page.click('text=Report a bug');
  await e.page.locator('#report textarea').fill('From ' + tag);
  assert.equal(await e.page.getByLabel('How to reach you').inputValue(), await e.page.evaluate(() => (kye.account.user ? kye.account.user.contact : '')));
  await e.page.click('#report >> text="Send"');
  await e.page.waitForFunction(() => /was sent/.test(document.getElementById('note').textContent));

  // An error on the way there and back shows the game.
  await e.page.goto(HOME + 'api/login.php?provider=nobody');
  assert.equal(e.page.url().replace(/#.*/, ''), HOME);

  // The real button.
  const d = await device(browser, name + ' D');
  await d.open();
  await d.page.click('#account-button');
  await d.page.click('text=Sign in with Discord');
  await d.page.waitForFunction(() => window.kye && kye.account && kye.account.user);
  await d.ready();
  await browser.close();
  console.log('ok  ', name);
}

const results = await Promise.allSettled([chromium, firefox, webkit].map(all));
for (const r of results) if (r.status === 'rejected') console.log('FAIL', r.reason.stack);
if (errors.length) console.log(errors.join('\n'));
process.exit(errors.length || results.some(r => r.status === 'rejected') ? 1 : 0);
