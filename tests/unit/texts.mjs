// The texts of the game and its languages. Usage: texts.mjs [code]: only that language, which then must be there.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as i18n from '../../src/i18n.js';
import { THINGS, REASONS, itemName } from '../../src/names.js';
import { KINDS } from '../../src/engine/items.js';
import { find, list, names } from '../../tools/texts.mjs';

const src = path.join(import.meta.dirname, '../../src'), read = f => fs.readFileSync(path.join(src, f), 'utf8');
const only = path.basename(process.argv[1]) === 'texts.mjs' && process.argv[2];
const test = (name, run) => { const more = run(); console.log('ok', name + (more ? ': ' + more : '')); };
const texts = list(), { LANGUAGES } = i18n;

// What is wrong with a language, one line for each fault.
function faults({ code, forms, form }, all) {
  const bad = [], say = (what, key) => bad.push(`${code}: ${what}: ${key}`), known = new Set(texts.map(e => e.text));
  for (const key in all) if (!known.has(key)) say('not in the list', key);
  for (const { text, plural, new: fresh } of texts) {
    const own = all[text], several = plural !== undefined;
    if (own === undefined) { if (!fresh) say('missing', text); continue; }
    if (several !== Array.isArray(own)) { say(several ? 'needs a list of plural forms' : 'needs one text', text); continue; }
    if (several && own.length !== forms) { say(`needs ${forms} plural forms and has ${own.length}`, text); continue; }
    [].concat(own).forEach((t, n) => {
      if (typeof t !== 'string' || !t.trim()) { say('empty', text); return; }
      if (t !== t.trim()) say('a space at the beginning or the end', text);
      if (/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/.test(t)) say('an invisible mark for the direction', text);
      // A form for a single number ("no moves", "one move") can do without it.
      const single = several && Array.from({ length: 300 }, (_, v) => v).filter(v => form(v) === n).length === 1;
      const want = names(text).join(), has = names(t).join();
      if (has !== want && !(single && has === names(text).filter(v => v !== 'n').join())) say(`{names} are ${has || 'missing'} instead of ${want || 'none'}`, text);
    });
  }
  return bad;
}

if (!only) {
  test('the list of texts is up to date and has a note for each', () => {
    const plain = l => l.map(({ text, plural }) => ({ text, plural }));
    assert.deepEqual(plain(texts), plain(find()), 'run tools/texts.mjs');
    assert.deepEqual(texts.filter(e => !e.note).map(e => e.text), []);
    return texts.length + ' texts';
  });

  test('every text of the page is one of them', () => {
    const page = read('index.html').replace(/^[\s\S]*<body>/, '').replace(/<noscript>.*<\/noscript>/, '');
    for (const [tag, text] of [...page.matchAll(/(<\w[^>]*>)([^<]*)/g)].map(m => [m[1], m[2]])) {
      assert(!tag.includes('aria-label') || /\sdata-l[\s>]/.test(tag), tag);
      assert(!/\p{L}/u.test(text) || /\sdata-t[\s>]/.test(tag), tag + text);
    }
  });

  test('every ending, thing and item has its words', () => {
    const world = read('engine/world.js'), known = new Set(texts.map(e => e.text));
    const ends = [...world.matchAll(/(?:fail\(|kill\(|reason = )'([^']+)'/g)].map(m => m[1]);
    assert.deepEqual([...new Set(ends)].sort(), [...REASONS].sort());
    for (const text of REASONS) assert(known.has(text), text);
    for (const [name] of THINGS) assert(KINDS[name], name);
    const items = Object.values(KINDS).filter(k => k.code).map(k => itemName(k.name));
    assert(items.every(n => n && !/undefined|[{}]/.test(n)), items.join());
    assert.equal(new Set(items).size, items.length - 8, 'only walls share a name');
    assert.deepEqual(['', 'sliderup', 'stickertb', 'doorrl', 'timer7', 'anticlocker'].map(itemName), ['Eraser', 'Slider: up', 'Sticker: up and down', 'Door: right to left', 'Timer: 7', 'Anti-clocker']);
  });

  test('the language of a browser', () => {
    const is = { en: 'en', 'en-NZ': 'en', 'zh-Hant': 'zh-TW', 'zh-Hant-HK': 'zh-TW', 'zh-TW': 'zh-TW', 'zh-HK': 'zh-TW', 'zh-MO': 'zh-TW', zh: 'zh-CN', 'zh-SG': 'zh-CN', 'zh-Hans-HK': 'zh-CN',
      pt: 'pt-BR', 'pt-PT': 'pt-BR', 'PT-br': 'pt-BR', 'de-AT': 'de', 'ar-EG': 'ar', 'mi-NZ': 'mi', in: 'id', 'en-x-pirate': 'en-x-pirate', nl: null, 'fil-PH': null, '': null };
    for (const tag in is) assert.equal(i18n.match(tag), is[tag], tag);
    const files = { de: 'a', fr: 'b', 'zh-TW': 'c' };
    const cases = [['', ['nl', 'fr-CA', 'de'], 'fr'], ['', ['en-GB', 'de'], 'en'], ['', ['ja', 'de'], 'de'], ['', ['zh-HK'], 'zh-TW'], ['', ['zh-CN'], 'en'], ['', [], 'en'], ['', undefined, 'en'],
      ['de', ['fr'], 'de'], ['en', ['fr'], 'en'], ['ja', ['fr'], 'fr'], ['nonsense', ['de'], 'de'], ['constructor', ['constructor'], 'en']];
    for (const [chosen, wanted, code] of cases) assert.equal(i18n.pick(chosen, wanted, files), code, `${chosen} ${wanted}`);
    // Those that would have been liked more than what the game has.
    const missed = [[['nl-NL', 'nl', 'fr-CA', 'sv'], ['nl']], [['en-GB', 'nl'], []], [['fil-PH', 'NL-be', 'zh-CN', 'x', 'sv', 'da', 'de'], ['fil', 'nl', 'zh']], [['ja', 'de'], ['ja']],
      [['constructor', '<b>', 'nl, sv', 'sv'], ['sv']], [[], []], [undefined, []], [['zh-HK', 'nl'], []]];
    for (const [wanted, list] of missed) assert.deepEqual(i18n.missing(wanted, files), list, `${wanted}`);
  });

  test('plural forms', () => {
    const forms = (code, numbers) => numbers.map(LANGUAGES.find(l => l.code === code).form).join('');
    assert.equal(forms('en', [0, 1, 2, 21]), '1011');
    assert.equal(forms('fr', [0, 1, 2, 21]), '0011');
    assert.equal(forms('ja', [0, 1, 2, 21]), '0000');
    assert.equal(forms('ru', [0, 1, 2, 5, 11, 12, 21, 22, 25, 111, 112, 121]), '201222012220');
    assert.equal(forms('pl', [0, 1, 2, 5, 11, 12, 21, 22, 25, 112]), '2012222122');
    assert.equal(forms('ar', [0, 1, 2, 3, 10, 11, 99, 100, 102, 103, 111]), '01233445534');
    for (const l of LANGUAGES) for (let n = 0; n < 300; n++) assert(l.form(n) >= 0 && l.form(n) < l.forms);
  });

  test('values, plurals and what is missing', () => {
    const { t, tn } = i18n;
    i18n.use('ru', { 'Edit {name}': '{name}: x', '{n} life': ['{n} a', '{n} b', '{n} c'], Play: '' });
    assert.deepEqual([t('Edit {name}', { name: '$& {n}' }), t('Play'), t('Back'), t('constructor')], ['$& {n}: x', 'Play', 'Back', 'constructor']);
    assert.deepEqual([1, 3, 5].map(n => tn(n, '{n} life', '{n} lives')), ['1 a', '3 b', '5 c']);
    assert.deepEqual([1, 3].map(n => tn(n, '{n} move', '{n} moves')), ['1 move', '3 moves']);
    i18n.use('ar', {});
    assert.equal(t('Edit {name}', { name: 'A' }), 'Edit \u2068A\u2069');
    assert.equal(t('Edit {name}', { name: i18n.list(['A', 'B']) }), 'Edit \u2067\u2068A\u2069, \u2068B\u2069\u2069', 'a list runs in the direction of the language');
    assert.equal(t('Save as .kye'), 'Save as \u2066.kye\u2069');
    i18n.use('en');
    assert.equal(i18n.list(['a', 'b', 'c']), 'a, b, c');
    assert.deepEqual(i18n.parts('a {x}, {y}.', { x: 1, y: 2 }), ['a ', 1, ', ', 2, '.']);
  });

  test('faults in a language are found', () => {
    const good = l => Object.fromEntries(texts.map(e => [e.text, e.plural === undefined ? e.text : Array(l.forms).fill(e.plural)]));
    for (const l of LANGUAGES) assert.deepEqual(faults(l, good(l)), []);
    const [de, ar] = ['de', 'ar'].map(c => LANGUAGES.find(l => l.code === c));
    const wrong = (l, change) => faults(l, { ...good(l), ...change }).length;
    for (const change of [{ Play: '' }, { Play: undefined }, { Play: ' x' }, { Play: '{n}' }, { Play: ['x'] }, { Other: 'x' }, { 'Edit {name}': 'x' }, { 'Edit {name}': '{Name}' }, { '{n} life': 'x' }, { '{n} life': ['{n}'] }, { '{n} life': ['x', 'x'] }]) assert.equal(wrong(de, change), 1, JSON.stringify(change));
    assert.equal(wrong(de, { '{n} life': ['ein Leben', '{n} Leben'] }), 0);
    assert.equal(wrong(ar, { '{n} life': ['0', '1', '2', '{n}', '{n}', '{n}'] }), 0);
  });

  test('nothing but languages and the list is in the folder', () => {
    assert.deepEqual(fs.readdirSync(path.join(src, 'i18n')).filter(f => f !== 'texts.json' && !LANGUAGES.some(l => l.code !== 'en' && f === l.code + '.json')), []);
  });
}

const there = LANGUAGES.filter(l => fs.existsSync(path.join(src, `i18n/${l.code}.json`)));
if (only) assert(there.some(l => l.code === only), `src/i18n/${only}.json is not there, or ${only} is not one of the languages`);
for (const l of there) {
  if (only && l.code !== only) continue;
  test(`${l.name} (${l.code})`, () => {
    const bad = faults(l, JSON.parse(read(`i18n/${l.code}.json`)));
    assert.equal(bad.length, 0, bad.join('\n'));
  });
}
if (!only) console.log(`languages without a file yet: ${LANGUAGES.filter(l => l.code !== 'en' && !there.includes(l)).map(l => l.code).join(', ') || 'none'}`);
