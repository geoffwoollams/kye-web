// The game as a single file, dist/Kye.html, opened from the disk without a site. Used by run.mjs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export async function single(kind, root) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kye single ü-')), profile = fs.mkdtempSync(path.join(os.tmpdir(), 'kye-profile-')), file = path.join(dir, 'Kye (1).html'), address = pathToFileURL(file).href;
  fs.copyFileSync(path.join(root, 'dist/Kye.html'), file);
  const context = await kind.launchPersistentContext(profile, { viewport: { width: 820, height: 600 }, locale: 'en-GB' });
  try {
    // The game tells nothing in a browser that a program drives; here it is to.
    await context.addInitScript(() => Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false, configurable: true }));
    const errors = [], asked = [], told = [], tells = (/ connect-src (\S+);/.exec(fs.readFileSync(file, 'utf8')) || [])[1] || '';
    let page = null;
    if (tells) await context.route(tells, r => { told.push(JSON.parse(r.request().postData())); return r.fulfill({ body: 'ok' }); });
    context.on('request', r => { if (!/^(data|blob):/.test(r.url()) && r.url().split('#')[0] !== address && r.url() !== tells && r.url() !== 'about:blank') asked.push(r.url()); });
    const open = async (hash = '') => {
      if (page) await page.close();
      page = await context.newPage();
      page.setDefaultTimeout(20000);
      page.on('pageerror', e => errors.push(e.stack || e.message));
      page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
      await page.goto(address + hash);
      await page.waitForFunction(() => window.kye && kye.store && kye.store.imported && document.getElementById('level-name').textContent);
    };
    await open();
    // The menu, without what needs the site.
    assert.deepEqual(await page.evaluate(() => ['sign-in', 'account-button'].map(i => document.getElementById(i).hidden)), [true, true]);
    assert.equal(await page.evaluate(() => kye.keys.length), 512);
    // The pictures and the font are there.
    assert.equal(await page.evaluate(async () => { await document.fonts.ready; return document.fonts.check('16px Quicksand'); }), true);
    assert(await page.evaluate(() => { const c = document.getElementById('board'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; return new Set(new Uint32Array(d.buffer)).size > 10; }), 'the board is drawn');
    // Every language, from the menu.
    for (const code of await page.evaluate(() => Object.keys(kye.languages))) {
      await page.selectOption('#language-menu', code);
      await page.waitForFunction(c => document.documentElement.lang === c, code);
    }
    await page.selectOption('#language-menu', 'en');
    await page.waitForFunction(() => document.documentElement.lang === 'en');
    // The help tells what kind of game this is, and has the licence in it.
    await page.click('[data-go="help"]');
    assert.match(await page.textContent('#help'), /This is the game as a single file\..*it can get lost\..*https:\/\/playkye\.com\/game\//);
    assert.equal(/that it is the single file:The game tells this site when it is started/.test(await page.textContent('#help')), !!tells);
    assert.doesNotMatch(await page.textContent('#help'), /Report a bug|this site keeps/);
    await page.click('#help a:text-is("licence")');
    assert.match(await page.textContent('#legal'), /GNU GENERAL PUBLIC LICENSE[\s\S]*END OF TERMS/);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    // A game with the keyboard, and Autoplay, which thinks in a worker.
    await page.evaluate(() => { kye.store.change(() => Object.assign(kye.store.settings, { cheats: true, autoplay: true })); kye.applySettings(); kye.playKey(kye.keys[0]); });
    const at = () => page.evaluate(() => [kye.world().kye.x, kye.world().kye.y].join());
    const before = await at();
    for (const k of ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp']) if (await at() === before) { await page.keyboard.down(k); await page.waitForTimeout(400); await page.keyboard.up(k); }
    assert.notEqual(await at(), before, 'Kye has moved');
    const moves = await page.evaluate(() => kye.world().moves);
    await page.click('#autoplay');
    await page.waitForFunction(n => kye.world().moves > n + 2, moves, { timeout: 60000 });
    await page.click('#autoplay');
    // A level from a link, and links that lead to the site.
    const link = await page.evaluate(() => { kye.edit(kye.keys[1]); return kye.editor.level && kye.editor.level.name; });
    assert(link);
    // A short link to a replay needs the site, and says so.
    await open('#replay=AbCdEfGhIj');
    await page.waitForFunction(() => /only works at https:\/\/playkye\.com\/game\//.test(document.getElementById('note').textContent));
    // Progress is kept, and is there again in the next session.
    await page.evaluate(() => { kye.store.finish(kye.keys[0], 5000); kye.store.played(kye.keys[1]); });
    await open();
    assert.deepEqual(await page.evaluate(() => [kye.store.best[kye.keys[0]], kye.store.highest === kye.keys[1]]), [5000, true]);
    // It reports as what it is, and only there.
    assert.equal(told.length > 0, !!tells);
    if (tells) assert(['launch', 'level_started', 'language_changed', 'link_opened'].every(e => told.some(o => o.event === e)), told.map(o => o.event).join(' '));
    assert(told.every(o => o.platform === 'Offline HTML' && o.signedin === false && o.pid && o.version));
    // Nothing can be sent anywhere else, even if something tried.
    assert.equal(await page.evaluate(() => fetch('http://localhost:9/').then(() => 'sent', () => 'refused')), 'refused');
    assert.deepEqual(asked, []);
    assert.deepEqual(errors.filter(e => !/localhost:9/.test(e)), []);
  } finally {
    await context.close();
    for (const d of [dir, profile]) fs.rmSync(d, { recursive: true, force: true });
  }
}

if (process.argv[1] === import.meta.filename) {
  const playwright = await import('playwright');
  await Promise.all(['chromium', 'firefox', 'webkit'].map(n => single(playwright[n], path.join(import.meta.dirname, '../..')).then(() => console.log('ok  ', n), e => { console.log('FAIL', n, (e.stack || e).slice(0, 900)); process.exitCode = 1; })));
}
