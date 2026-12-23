import { describe, expect, it } from 'vitest';
import { isStopUtterance } from './stopWords';

describe('stop words', () => {
  it.each([
    // English
    'stop', 'Stop!', 'STOP.', 'stop it', 'stop that', 'Stop now', 'stop stop stop', 'cancel', 'Cancel that.', 'abort', 'halt', 'never mind', 'Nevermind!',
    "that's enough", 'That’s enough', 'enough', 'pause', 'hold on', 'forget it', 'Appu, stop', 'Hey Appu stop', 'stop please', 'please stop', 'ok appu cancel', 'stop right now',
    // Hindi
    'ruko', 'Ruko ruko', 'ruk jao', 'bas', 'bas karo', 'band karo', 'rehne do', 'Appu ruko', 'ruko yaar', 'abhi ruko',
    'रुको', 'रुक जाओ', 'बस', 'बस करो', 'बस बस', 'छोड़ो', 'छोडो', 'बंद करो', 'रहने दो', 'अप्पू रुको', 'ठहरो।',
    // Spanish, French, German, Portuguese, Italian
    'para', '¡Para!', 'detente', 'basta', 'ya basta', 'cancela', 'déjalo', 'para por favor',
    'Arrête !', 'arrête-toi', 'annule', 'ça suffit', 'laisse tomber',
    'Stopp!', 'hör auf', 'Hör auf bitte', 'abbrechen', 'genug',
    'pare', 'chega', 'deixa pra lá',
    'fermati', 'annulla', 'smettila',
    // Japanese, Chinese, Korean, Arabic
    'やめて', 'ストップ！', '止めてください', 'キャンセル',
    '停', '停下！', '停止', '取消', '算了',
    '멈춰', '그만', '그만해!', '취소',
    'توقف', 'قف', 'إلغاء', 'كفى',
  ])('%s stops', (text) => {
    expect(isStopUtterance(text)).toBe(true);
  });

  it.each([
    'stop the timer', 'bus stop', 'cancel my subscription', 'stop recording and save it', 'stop the music', "don't stop", 'stop sign', 'never mind the bollocks',
    'pause the video', 'hold on to this file', 'enough of this, open Notes', 'abort the merge', 'halt and catch fire', 'cancel the meeting with Anna',
    'band baaja baraat', 'bas ek minute', 'बस स्टॉप', 'बस से जाना है', 'ruko mat', 'mat ruko', 'रुको मत',
    'para qué sirve esto', 'arrête la musique', 'hör auf zu scrollen', 'para o vídeo', 'ferma il video',
    'やめてください、それから保存して', '停止播放音乐', '그만 스크롤해',
    'stopwatch', 'stopped', 'cancelled', 'unstoppable', 'Appu', 'please', '', '   ', 'stop\nnow',
  ])('%s is not a stop', (text) => {
    expect(isStopUtterance(text)).toBe(false);
  });

  it('ignores very long utterances', () => {
    expect(isStopUtterance(`${'stop '.repeat(60)}`)).toBe(false);
  });
});
