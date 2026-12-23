/**
 * Stop words: a whole utterance that means "stop", in about ten languages (English, Hindi in Devanagari and Roman
 * letters, Spanish, French, German, Portuguese, Italian, Japanese, Chinese, Korean, Arabic). Said while a run goes, it
 * stops it and the queue at once; at rest it only clears the queue. Only the whole utterance counts: "stop the music",
 * "bus stop" or "cancel my subscription" are requests for the planner.
 *
 * Reading is forgiving: case, punctuation and Latin accents don't matter ("Arrête !" is "arrete"), a name or a "please"
 * around it is dropped ("Appu, stop please"), and a word said again ("stop stop stop") counts once.
 */

/** Latin accents off ("arrête" → "arrete"); Devanagari's marks stay, its nukta and chandrabindu folded (instant.ts). */
function fold(s: string): string {
  return s.normalize('NFD')
    .replace(/(\p{Script=Latin})\p{M}+/gu, '$1')
    .replace(/\u093C/g, '')
    .replace(/\u0901/g, '\u0902')
    .normalize('NFC');
}

/** Lowercase words with punctuation and symbols gone ("Stop!" → "stop", "arrête-toi" → "arrete toi"). */
function words(s: string): string[] {
  return fold(s.normalize('NFKC')).toLowerCase().replace(/[’‘`]/g, "'").replace(/'/g, '').split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);
}

const phrase = (s: string): string => words(s).join(' ');

/** What may come around a stop word without making it a request: the assistant's name and "please". */
const AROUND = [
  'hey appu', 'ok appu', 'okay appu', 'appu', 'अप्पू', 'please', 'pls', 'plz', 'कृपया', 'प्लीज', 'प्लीज़',
  'por favor', 'sil te plait', 'sil vous plait', 'bitte', 'per favore', 'yaar', 'यार', 'now', 'right now', 'abhi', 'अभी',
].map(phrase).sort((a, b) => b.length - a.length);

const STOP = new Set([
  // English
  'stop', 'stop it', 'stop that', 'stop now', 'stop right there', 'stop everything', 'cancel', 'cancel it', 'cancel that', 'abort', 'halt',
  'never mind', 'nevermind', 'enough', "that's enough", 'pause', 'hold on', 'wait stop', 'quit it', 'forget it',
  // Hindi, Roman letters
  'ruko', 'ruk jao', 'rukiye', 'rukho', 'bas', 'bas karo', 'band karo', 'rehne do', 'rahne do', 'mat karo', 'chhodo', 'chodo', 'theher jao', 'thehro',
  // Hindi, Devanagari
  'रुको', 'रुक जाओ', 'रुकिए', 'बस', 'बस करो', 'बंद करो', 'रहने दो', 'मत करो', 'छोड़ो', 'ठहरो', 'ठहर जाओ',
  // Spanish
  'para', 'detente', 'alto', 'basta', 'ya basta', 'para ya', 'cancela', 'cancelar', 'dejalo',
  // French
  'arrete', 'arrete toi', 'arretez', 'annule', 'annuler', 'ca suffit', 'laisse tomber',
  // German
  'stopp', 'hör auf', 'hor auf', 'aufhören', 'abbrechen', 'genug', 'lass es',
  // Portuguese
  'pare', 'parar', 'chega', 'cancele', 'deixa', 'deixa pra la',
  // Italian
  'fermati', 'ferma', 'annulla', 'smettila',
  // Japanese
  'やめて', 'やめろ', '止めて', 'とめて', 'ストップ', '止まって', 'キャンセル', '中止', 'やめてください', '止めてください',
  // Chinese
  '停', '停下', '停止', '别做了', '取消', '算了', '停下来',
  // Korean
  '멈춰', '그만', '그만해', '중지', '취소', '멈춰요',
  // Arabic
  'توقف', 'قف', 'الغاء', 'إلغاء', 'كفى',
].map(phrase));

/** The words with a name or "please" taken off either end, any number of times. */
function bare(ws: string[]): string {
  let s = ws.join(' ');
  for (let changed = true; changed && s;) {
    changed = false;
    for (const a of AROUND) {
      if (s === a) return '';
      if (s.startsWith(`${a} `)) { s = s.slice(a.length + 1); changed = true; }
      if (s.endsWith(` ${a}`)) { s = s.slice(0, -a.length - 1); changed = true; }
    }
  }
  return s;
}

/** A word said again in a row counts once ("stop stop stop", "ruko ruko"). */
function once(s: string): string {
  return s.split(' ').filter((w, i, all) => w !== all[i - 1]).join(' ');
}

/** The whole utterance means stop. */
export function isStopUtterance(text: string): boolean {
  if (typeof text !== 'string' || text.length > 200 || /[\n\r\u2028\u2029]/.test(text)) return false;
  const ws = words(text);
  if (!ws.length || ws.length > 8) return false;
  const s = bare(ws);
  return !!s && (STOP.has(s) || STOP.has(once(s)));
}
