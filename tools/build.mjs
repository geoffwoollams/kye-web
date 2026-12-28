// Puts everything the web server needs into dist/.
import { build, transform } from 'esbuild';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { LANGUAGES } from '../src/i18n.js';
import { writeBoards } from './boards.mjs';

process.chdir(path.join(import.meta.dirname, '..'));
writeBoards();
const version = String(fs.readFileSync('src/version.txt')).trim(); // the day it was put online
const read = f => fs.readFileSync(f);
const out = new Map();

// Files in assets/ carry a hash of their content in the name.
const asset = (name, content) => {
  const { name: base, ext } = path.parse(name);
  const file = `assets/${base}-${createHash('sha256').update(content).digest('hex').slice(0, 10)}${ext}`;
  out.set(file, Buffer.from(content));
  return file;
};

const pictures = {};
for (const f of ['sprites.png', 'kye.svg', 'tiles.svg', 'google.svg', 'discord.svg', 'quicksand.woff2']) pictures[f] = asset(f, read('src/assets/' + f));
const languages = {};
for (const { code } of LANGUAGES) if (fs.existsSync(`src/i18n/${code}.json`)) languages[code] = asset(code + '.json', JSON.stringify(JSON.parse(read(`src/i18n/${code}.json`))));
const files = { languages, sprites: pictures['sprites.png'], levels: asset('levels.txt', read('src/data/levels.txt')), goals: asset('goals.json', read('src/data/goals.json')) };

const options = { bundle: true, minify: true, write: false, format: 'iife', target: ['chrome80', 'firefox78', 'safari14'], define: { VERSION: JSON.stringify(version), SITE: '""', EVENTS: '""' } };
files.worker = asset('worker.js', (await build({ ...options, entryPoints: ['src/auto/worker.js'] })).outputFiles[0].text);

const BANNER = '/*! Kye for the web, https://github.com/geoffwoollams/kye-web, Copyright (C) 2026 Geoff Woollams, GPL-3.0-or-later. Based on Kye by Geoff Woollams, https://github.com/geoffwoollams/Kye (the Unity version). See legal/NOTICE.txt */';

const css = (await transform(String(read('src/style.css')).replace(/url\("assets\/([\w.-]+)"\)/g, (_, f) => `url("${path.basename(pictures[f])}")`), { loader: 'css', minify: true, target: ['chrome80', 'firefox78', 'safari14'] })).code;
const js = (await build({
  ...options, entryPoints: ['src/main.js'], define: { ...options.define, FILES: JSON.stringify(files) },
  banner: { js: BANNER },
})).outputFiles[0].text;
const style = asset('style.css', css), script = asset('main.js', js);

out.set('index.html', Buffer.from(String(read('src/index.html')).replace('<!--assets-->', [
  `<link rel="stylesheet" href="${style}">`,
  `<link rel="preload" href="${pictures['quicksand.woff2']}" as="font" type="font/woff2" crossorigin>`,
  `<script src="${script}" defer></script>`,
].join('\n'))));
for (const f of ['icon.svg', 'icon-192.png', 'icon-512.png', 'manifest.webmanifest']) out.set(f, read('src/' + f));
for (const [name, from] of [['LICENSE', 'LICENSE'], ['NOTICE', 'NOTICE'], ['THIRD-PARTY', 'THIRD-PARTY.md']]) out.set(`legal/${name}.txt`, read(from));

// Kye.html: the whole game in one file, to be kept and opened without a site. KYE_EVENTS in the environment: the full address to
// which it reports how it is used; without it, it sends nothing.
const events = process.env.KYE_EVENTS || '';
const data = (f, type) => `data:${type};base64,${read(f).toString('base64')}`;
const TYPE = { '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const inside = f => data('src/assets/' + f, TYPE[path.extname(f)]);
const single = async () => {
  const all = {
    languages: Object.fromEntries(Object.entries(languages).map(([code, f]) => [code, String(out.get(f))])),
    sprites: inside('sprites.png'), levels: String(out.get(files.levels)), goals: String(out.get(files.goals)), worker: String(out.get(files.worker)),
    legal: Object.fromEntries(['LICENSE', 'NOTICE', 'THIRD-PARTY'].map(n => [n, String(out.get(`legal/${n}.txt`))])),
  };
  const code = (await build({ ...options, entryPoints: ['src/main.js'], define: { ...options.define, SITE: JSON.stringify('https://playkye.com/game/'), EVENTS: JSON.stringify(events) }, banner: { js: BANNER } })).outputFiles[0].text;
  const look = (await transform(String(read('src/style.css')).replace(/url\("assets\/([\w.-]+)"\)/g, (_, f) => `url("${inside(f)}")`), { loader: 'css', minify: true, target: options.target })).code;
  if (/<!--|<\/script/i.test(code)) throw new Error('the program would end the page');
  const page = String(read('src/index.html')), put = (text, from, to) => {
    if (text.split(from).length !== 2) throw new Error('index.html has changed: ' + from);
    return text.replace(from, () => to);
  };
  let html = put(page, '<link rel="icon" href="icon.svg" type="image/svg+xml">', `<link rel="icon" href="${data('src/icon.svg', TYPE['.svg'])}">`);
  html = put(html, '<link rel="apple-touch-icon" href="icon-192.png">\n', '');
  html = put(html, '<link rel="manifest" href="manifest.webmanifest">\n', '');
  // Nothing else can be fetched or sent, whatever the program does.
  html = put(html, '<!--assets-->', `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' blob:; worker-src blob:; style-src 'unsafe-inline'; img-src data: blob:; font-src data:;${events && ` connect-src ${events};`} form-action 'none'; base-uri 'none'">\n<style>${look}</style>`);
  return put(html, '</body>', `<script>var FILES=${JSON.stringify(all).replace(/</g, '\\u003c')}</script>\n<script>${code}</script>\n</body>`);
};
const alone = await single();

const list = ['./', ...[...out.keys()].filter(f => f !== 'index.html')];
const stamp = createHash('sha256');
for (const [name, content] of out) stamp.update(name).update(content);
out.set('sw.js', Buffer.from((await transform(String(read('src/sw.js')), { minify: true, define: { BUILD: JSON.stringify(stamp.digest('hex').slice(0, 12)), FILES: JSON.stringify(list) } })).code));

fs.rmSync('dist', { recursive: true, force: true });
let total = 0, packed = 0;
for (const [name, content] of out) {
  const file = path.join('dist', name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  let size = content.length;
  if (/\.(html|js|json|css|svg|txt|webmanifest)$/.test(name)) {
    const br = zlib.brotliCompressSync(content, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: content.length } });
    fs.writeFileSync(file + '.br', br);
    fs.writeFileSync(file + '.gz', zlib.gzipSync(content, { level: 9 }));
    size = br.length;
  }
  total += content.length;
  packed += size;
  console.log(String(size).padStart(8), name);
}
fs.writeFileSync('dist/Kye.html', alone);
console.log(`${(Buffer.byteLength(alone) / 1000).toFixed(1)} kB Kye.html, the game as a single file`);
fs.cpSync('server/api', 'dist/api', { recursive: true, filter: f => path.basename(f) !== 'config.php' });
console.log(`${(packed / 1000).toFixed(1)} kB compressed, ${(total / 1000).toFixed(1)} kB in all, ${out.size} files`);
