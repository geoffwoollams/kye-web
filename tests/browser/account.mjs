// Accounts in the browser, with the whole server part and a stand-in for the sign-in providers.
import assert from 'node:assert/strict';
import { chromium, firefox, webkit } from 'playwright';

const HOME = 'https://example.com/game/';
const errors = [];

async function device(browser, name) {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 820, height: 600 } });
  context.setDefaultTimeout(30000);
  const page = await context.newPage();
  page.on('pageerror', e => errors.push(name + ': ' + (e.stack || e.message)));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|SSL|certificate/i.test(m.text())) errors.push(`${name}: ${m.text()}`); });
  const d = {
    page, context,
    ready: () => page.waitForFunction(() => window.kye && kye.store && kye.store.imported && kye.account && kye.account.reached && !kye.account.busy),
    open: async () => { await page.goto(HOME); await d.ready(); },
    best: () => page.evaluate(() => kye.store.best),
    finish: (key, ms) => page.evaluate(([k, t]) => { kye.store.finish(k, t); kye.store.played(k); }, [key, ms]),
    sync: () => page.evaluate(() => kye.account.sync()),
    user: () => page.evaluate(() => kye.account.user),
    // Like the button, but as a certain person at the provider.
    signIn: async (provider, who, link = '') => {
      const r = await context.request.get(`${HOME}api/login.php?provider=${provider}${link}`, { maxRedirects: 0, ignoreHTTPSErrors: true });
      await page.goto(`${r.headers().location}&test_user=${who}`);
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
  await a.page.reload();
  await a.ready();
  assert.equal(await a.page.textContent('#level-name'), await b.page.evaluate(k => kye.levelOf(k).name, keys[3]), 'goes on where the other device was');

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
  await a.page.click('#account-button');
  await a.page.locator('#account .row', { hasText: 'Discord' }).getByText('Remove').click();
  await a.page.waitForFunction(() => kye.account.user.providers.length === 1);
  await a.page.click('text="Sign out"');
  await a.page.waitForFunction(() => !kye.account.user);
  assert.deepEqual(await a.best(), {});
  await a.page.reload();
  await a.ready();
  assert.deepEqual(await a.best(), {}, 'the next guest starts from the beginning');
  await a.signIn('google', tag);
  assert.deepEqual(await a.best(), both, 'and the account still has everything');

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
