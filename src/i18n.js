// The words of the game in the player's language. The English text is the key: t('Levels'). Values go in by name:
// t('Edit {name}', { name }). What a language lacks is shown in English. i18n/texts.json lists every text with a note for
// translators, i18n/<code>.json holds one language; tools/texts.mjs keeps the list, tests/unit/texts.mjs checks both.
// Not in here: the levels' own texts, players' names, and what is sent to the server.
import { get } from './files.js';

const two = n => (n === 1 ? 0 : 1);
const none = () => 0;
const zero = n => (n < 2 ? 0 : 1); // 0 counts as one
const few = n => n % 10 >= 2 && n % 10 <= 4 && !(n % 100 >= 12 && n % 100 <= 14);
const slavic = n => (n % 10 === 1 && n % 100 !== 11 ? 0 : few(n) ? 1 : 2);
const polish = n => (n === 1 ? 0 : few(n) ? 1 : 2);
const arabic = n => (n < 3 ? n : n % 100 >= 3 && n % 100 <= 10 ? 3 : n % 100 >= 11 ? 4 : 5);

// code, its own name, how many plural forms there are, and which one a number takes.
export const LANGUAGES = [
  ['en', 'English', 2, two],
  ['mi', 'Te Reo Māori', 2, zero],
  ['zh-CN', '简体中文', 1, none],
  ['zh-TW', '繁體中文', 1, none],
  ['hi', 'हिन्दी', 2, zero],
  ['ar', 'العربية', 6, arabic],
  ['fr', 'Français', 2, zero],
  ['ru', 'Русский', 3, slavic],
  ['es', 'Español', 2, two],
  ['pt-BR', 'Português (Brasil)', 2, zero],
  ['de', 'Deutsch', 2, two],
  ['id', 'Bahasa Indonesia', 1, none],
  ['ja', '日本語', 1, none],
  ['ko', '한국어', 1, none],
  ['vi', 'Tiếng Việt', 1, none],
  ['th', 'ไทย', 1, none],
  ['it', 'Italiano', 2, two],
  ['pl', 'Polski', 3, polish],
  ['uk', 'Українська', 3, slavic],
  ['tr', 'Türkçe', 2, two],
  ['en-x-pirate', 'Pirate', 2, two],
].map(([code, name, forms, form]) => ({ code, name, forms, form }));

const find = code => LANGUAGES.find(l => l.code.toLowerCase() === code.toLowerCase());

// The language for one of a browser's ("pt", "zh-Hant-HK", "de-AT"): the same one, else the same in another country.
export function match(tag) {
  const same = find(tag);
  if (same) return same.code;
  const [base, ...parts] = tag.toLowerCase().split('-'), has = (...of) => parts.some(p => of.includes(p));
  if (base === 'zh') return has('hant') || (has('tw', 'hk', 'mo') && !has('hans')) ? 'zh-TW' : 'zh-CN';
  const near = LANGUAGES.find(l => l.code !== 'en-x-pirate' && l.code.split('-')[0] === (base === 'in' ? 'id' : base));
  return near ? near.code : null;
}

// chosen: from the settings, or nothing; wanted: the browser's list, the best first; files: { code: address }.
export function pick(chosen, wanted, files) {
  const there = code => code === 'en' || !!files[code];
  if (chosen && find(chosen) && there(find(chosen).code)) return find(chosen).code;
  return (wanted || []).map(w => match(String(w))).find(code => code && there(code)) || 'en';
}

// The browser's languages that come before the first one the game has, so those the player would rather read: "nl", "fil".
// Without country or script, and three at most.
export function missing(wanted, files) {
  const there = code => code === 'en' || !!files[code], list = [];
  for (const w of wanted || []) {
    const code = match(String(w)), base = String(w).toLowerCase().split('-')[0];
    if (code && there(code)) break;
    if (/^[a-z]{2,3}$/.test(base) && !list.includes(base)) list.push(base);
  }
  return list.slice(0, 3);
}

let language = LANGUAGES[0], texts = {};

export const current = () => language.code;
export const rtl = () => language.code === 'ar';

export function use(code, all) {
  language = find(code) || LANGUAGES[0];
  texts = all || {};
}

// Names and the like keep their own direction inside of a text that runs from right to left.
// A value that is made of such parts itself is a text of the language, not a name.
const value = v => (rtl() && typeof v === 'string' ? `${v.includes('\u2068') ? '\u2067' : '\u2068'}${v}\u2069` : String(v));
// The dot of ".kye" belongs to the letters after it, not to the Arabic word before.
const endings = text => (rtl() ? text.replace(/(^|[\s(])(\.[a-z]\w*)/g, '$1\u2066$2\u2069') : text);
const put = (text, values) => (values ? text.replace(/\{(\w+)\}/g, (all, name) => (name in values ? value(values[name]) : all)) : text);

// A text that is written elsewhere, marked there with k().
export const say = (key, values) => put(endings(typeof texts[key] === 'string' && texts[key] || key), values);
export const k = key => key;

export const t = say;

// For a number n: tn(n, '{n} life', '{n} lives').
export function tn(n, one, other, values) {
  const forms = texts[one], text = Array.isArray(forms) && forms[language.form(n)];
  return put(text || (n === 1 ? one : other), { n, ...values });
}

// A text with elements in it, as a list of what to append.
export const parts = (text, values) => text.split(/(\{\w+\})/).filter(Boolean).map(p => { const m = /^\{(\w+)\}$/.exec(p); return m && m[1] in values ? values[m[1]] : p; });

export const list = texts => texts.reduce((all, one) => t('{list}, {next}', { list: all, next: one }));

// The day and time as the browser writes them, in the game's language.
export function date(ms) {
  const own = (navigator.languages || []).find(l => match(l) === language.code);
  // Few browsers know the Māori dates: those are the same as in the English of New Zealand.
  return new Date(ms).toLocaleString([own || language.code, ...(language.code === 'mi' ? ['en-NZ'] : [])], { numberingSystem: 'latn' });
}

// ---- On the page --------------------------------------------------------------------------------------------------

// data-t: the text inside is a key; data-l: the aria-label is one.
export function label(root) {
  const html = document.documentElement;
  html.lang = language.code;
  html.dir = rtl() ? 'rtl' : 'ltr';
  for (const e of root.querySelectorAll('[data-t]')) e.textContent = say(e.dataset.t = e.dataset.t || e.textContent);
  for (const e of root.querySelectorAll('[data-l]')) e.setAttribute('aria-label', say(e.dataset.l = e.dataset.l || e.getAttribute('aria-label')));
}

// Fetches a language and takes it into use. Fails without a change if it can't be had.
let asked = 0;
export async function load(code, files) {
  const mine = ++asked;
  let all = null;
  if (code !== 'en') {
    const r = await get(files[code]);
    if (!r.ok) throw new Error('language');
    all = await r.json();
  }
  if (mine !== asked) return false; // another one was chosen meanwhile
  use(code, all);
  return true;
}
