import { database } from './local.mjs';

const starters = [
  { en: 'glass mixing tray', mn: 'холих зориулалттай шилэн хавтан' },
  { en: 'glass', mn: 'шилэн' }
];
const maxTerms = 2000;
const letters = /[\p{L}\p{N}]/u;
const cyrillic = /[\p{Script=Cyrillic}]/u;
const termChars = /^[\p{Script=Latin}\p{Script=Cyrillic}\p{N}\p{M} μ°%+×'’&()\/.,:\-]+$/u;
const instructions = /(?:\b(?:ignore|disregard|override|forget|bypass|obey|prompt|instructions?|developer|assistant|respond|execute|output|reveal|instead|password|javascript)\b|өмнөх заав|заавр(?:ыг|аа) (?:март|үл тоо)|нууц үг)/iu;
const normalize = s => s.normalize('NFKC').replace(/[‐‑‒–—−]/g, '-').replace(/’/g, "'").replace(/\s+/gu, ' ').trim();
const key = s => normalize(s).toLowerCase();

function term(value, isMN = false) {
  const label = isMN ? 'Mongolian' : 'English';
  const max = isMN ? 120 : 80, words = isMN ? 12 : 8;
  if (typeof value !== 'string' || value.length > max * 4 || /[\p{C}\p{Zl}\p{Zp}]/u.test(value))
    throw new Error('Enter a single-line ' + label + ' term.');
  const text = normalize(value);
  if (!text || text.length > max || text.split(' ').length > words)
    throw new Error(label + ' terms need 1–' + words + ' words and at most ' + max + ' characters.');
  // Permit dental ratios and decimal measurements, but exclude sentence punctuation and markup.
  if (!termChars.test(text) || !letters.test(text) || /(?<!\d)[.,:]|[.,:](?!\d)/u.test(text) ||
      instructions.test(text) || (!isMN && (cyrillic.test(text) || !/\p{Script=Latin}/u.test(text))))
    throw new Error('Use a short ' + label + ' dental term without sentences, instructions or markup.');
  if (isMN && !cyrillic.test(text)) throw new Error('Enter the Mongolian translation in Cyrillic.');
  return text;
}

export function validate(entries) {
  if (!Array.isArray(entries) || entries.length > maxTerms) throw new Error('Invalid Terminology.json list.');
  const seen = new Set();
  return entries.map(entry => {
    const en = term(entry?.en), mn = term(entry?.mn, true);
    if (seen.has(key(en))) throw new Error('Duplicate English term in Terminology.json.');
    seen.add(key(en));
    return { en, mn };
  });
}

export function createTerms(dir) {
  const db = database(dir, 'Terminology.json', starters);
  let entries = validate(db.get());
  const list = () => structuredClone(entries);
  function commit(next) {
    if (next.length > maxTerms) throw new Error('The glossary holds up to ' + maxTerms + ' terms.');
    db.update(rows => { rows.splice(0, rows.length, ...next); });
    entries = next;
    return list();
  }
  return {
    list,
    applySync(incoming){return commit(validate(incoming))},
    merge(incoming) {
      const seen = new Set(entries.map(entry=>key(entry.en)));
      const added = validate(incoming).filter(entry=>!seen.has(key(entry.en))).slice(0,maxTerms-entries.length);
      if(added.length)commit([...entries,...added]);
      return {added:added.length,skipped:incoming.length-added.length};
    },
    save({en, mn, previous} = {}) {
      const record = { en: term(en), mn: term(mn, true) };
      const next = list();
      const current = next.findIndex(r => key(r.en) === key(record.en));
      let index = current;
      if (previous != null && previous !== '') {
        const old = key(term(previous));
        index = next.findIndex(r => key(r.en) === old);
        if (index < 0) throw new Error('The original English term has changed. Refresh the list.');
        if (current >= 0 && current !== index) throw new Error('That English term already exists.');
      }
      if (index < 0) next.push(record);
      else next[index] = record;
      return commit(next);
    },
    remove({en} = {}) {
      const old = key(term(en));
      const next = entries.filter(r => key(r.en) !== old);
      if (next.length === entries.length) throw new Error('The English term was not found.');
      return commit(next);
    },
    hints(item) {
      const fields = [item?.title, item?.source].filter(v => typeof v === 'string').map(key);
      const matches = [];
      for (const {en, mn} of entries) {
        const phrase = key(en);
        if (!fields.some(s => s.includes(phrase))) continue;
        const escaped = phrase.replace(/[.*+?^$()|[\]{}\\]/g, '\\$&');
        const pattern = new RegExp('(?<![\\p{L}\\p{M}\\p{N}_])' + escaped + '(?![\\p{L}\\p{M}\\p{N}_])', 'u');
        if (fields.some(s => pattern.test(s))) matches.push([en, mn]);
      }
      return matches.sort((a, b) => b[0].length - a[0].length).slice(0, 12);
    }
  };
}
