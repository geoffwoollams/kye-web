// Finds every text of the game in src/ and brings src/i18n/texts.json up to date: new ones are added without a note,
// and those that are gone are taken out. A new one is marked: until the mark is taken out, a language may be without it and
// shows it in English. Usage: texts.mjs
import fs from 'node:fs';
import path from 'node:path';

const src = path.join(import.meta.dirname, '../src');
export const LIST = path.join(src, 'i18n/texts.json');
export const names = text => [...text.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort();
export const list = () => JSON.parse(fs.readFileSync(LIST, 'utf8'));

// All texts in the order in which they are found: { text } or { text, plural }.
export function find() {
  const found = new Map(), add = (text, plural) => {
    const had = found.get(text);
    if (had && had.plural !== plural) throw new Error(`"${text}" is used with and without a number`);
    found.set(text, plural === undefined ? { text } : { text, plural });
  };
  const word = String.raw`'((?:[^'\\]|\\.)*)'`, plain = s => s.replace(/\\(.)/g, '$1');
  const page = fs.readFileSync(path.join(src, 'index.html'), 'utf8');
  for (const [tag, text] of [...page.matchAll(/<\w[^>]*>([^<]*)/g)].map(m => [m[0].slice(0, m[0].indexOf('>') + 1), m[1]])) {
    if (/\sdata-l[\s>]/.test(tag)) add(/aria-label="([^"]+)"/.exec(tag)[1]);
    if (/\sdata-t[\s>]/.test(tag)) add(text);
  }
  for (const f of ['main', 'result', 'screens', 'names', 'editor', 'account', 'ui', 'i18n'].map(n => n + '.js')) {
    const code = fs.readFileSync(path.join(src, f), 'utf8').replace(/^\s*\/\/.*$/gm, '');
    for (const m of code.matchAll(new RegExp(String.raw`(?<![\w.]|function )(?:(?:t|k)\((?:${word})?|tn\((?:[^,'()]+, ${word}, ${word})?)`, 'g'))) {
      if (m[1] === undefined && m[2] === undefined) throw new Error(`${f}: a text that is not written out at ${code.slice(m.index, m.index + 60)}`);
      if (m[1] !== undefined) add(plain(m[1]));
      else add(plain(m[2]), plain(m[3]));
    }
  }
  return [...found.values()];
}

if (process.argv[1] === import.meta.filename) {
  const notes = new Map(fs.existsSync(LIST) ? list().map(e => [e.text, e]) : []), now = find();
  for (const e of now) if (!notes.has(e.text)) console.log('new: ' + e.text);
  const texts = now.map(e => ({ ...e, note: '', ...(notes.has(e.text) ? { note: notes.get(e.text).note, new: notes.get(e.text).new } : { new: true }) }));
  fs.writeFileSync(LIST, '[\n' + texts.map(e => '  ' + JSON.stringify(e)).join(',\n') + '\n]\n');
  console.log(`${texts.length} texts, ${texts.filter(e => !e.note).length} without a note`);
}
