import { describe, expect, it } from 'vitest';
import { backsOut, offlineLevel, readings, risky } from './words';

describe('the offline words', () => {
  it.each([
    // en, es, fr, de, pt
    'Send', 'Delete selected', 'Move to Trash', 'Pay now', 'Submit', 'Sign in', 'Unsubscribe', 'Empty the trash', 'Enviar', 'Eliminar', 'Envoyer', 'Supprimer', 'Senden', 'Löschen', 'Kaufen',
    'Excluir', 'Pagar', 'Iniciar sesión',
    // ru, ar, hi (Devanagari and Roman), zh, ja, ko
    'Отправить', 'Удалить', 'Оплатить', 'أرسل', 'حذف', 'ادفع', 'भेजें', 'हटाएं', 'भुगतान करें', 'bhej do', 'delete karo', '发送', '删除', '付款', '送信', '削除', '購入', '보내기', '삭제', '결제',
    // look-alike letters, compatibility forms, invisible characters, joined ids
    'Ѕеnd', 'Ｓｅｎｄ', '𝐃𝐞𝐥𝐞𝐭𝐞', 'De\u200blete', 'Sub\u00admit', 'sendButton', 'btn-delete', 'confirm_payment', 'SUBMIT_ORDER', 'TrashIcon',
  ])('risky: %s', (name) => {
    expect(risky(name)).toBe(true);
    expect(offlineLevel(name, 5)).toBe(4);
  });

  it.each(['Search', 'Postcard', 'Payload', 'Spending', 'Sender name', 'Inbox', 'Settings', 'Pagó y listo', 'Next', 'Cancel', 'Buscar', 'Suche', 'Поиск', '検索'])(
    'not risky: %s', (name) => expect(risky(name)).toBe(false),
  );

  it('scores mild verbs in the middle and the rest at the bottom', () => {
    expect(offlineLevel('Save', 5)).toBe(2);
    expect(offlineLevel('Download', 5)).toBe(2);
    expect(offlineLevel('Search', 5)).toBe(0);
  });

  it('knows buttons that back out of a dialog, in several languages, and never a risky one', () => {
    for (const n of ['Cancel', 'Not now', 'Don\'t save', 'Keep editing', 'Abbrechen', 'Annuler', 'Cancelar', 'Отмена', 'إلغاء', 'रद्द करें', '取消', 'キャンセル', '취소']) expect(backsOut(n)).toBe(true);
    for (const n of ['OK', 'Delete', 'Cancel subscription', 'Discard changes', 'Continue']) expect(backsOut(n)).toBe(false);
  });

  it('reads text four ways at least, and joined ids as words', () => {
    expect(readings('sendButton')).toEqual(expect.arrayContaining(['sendbutton', 'send button']));
  });
});

/** A seeded random source, so a failure replays. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

describe('joined ids only tighten', () => {
  const RISK = ['send', 'delete', 'submit', 'pay', 'purchase', 'unsubscribe', 'remove', 'trash', 'password', 'checkout', 'publish', 'transfer'];
  const SAFE = ['button', 'icon', 'btn', 'main', 'primary', 'action', 'toolbar', 'item', 'menu', 'view', 'panel', 'row', 'left', 'top', 'blue'];
  const cap = (w: string) => w[0]!.toUpperCase() + w.slice(1);
  const joiners: ((parts: string[]) => string)[] = [
    (p) => p[0] + p.slice(1).map(cap).join(''),
    (p) => p.join('-'),
    (p) => p.join('_'),
    (p) => p.map((w) => w.toUpperCase()).join('_'),
    (p) => p.join('.'),
    (p) => p.join(':'),
    (p) => p.map(cap).join(''),
    (p) => p.join(' '),
  ];

  it('a risk word inside a joined id is still a risk word, however it is joined', () => {
    const next = rng(20261216);
    for (let i = 0; i < 2_000; i++) {
      const n = 1 + Math.floor(next() * 3);
      const parts = Array.from({ length: n }, () => SAFE[Math.floor(next() * SAFE.length)]!);
      const word = RISK[Math.floor(next() * RISK.length)]!;
      parts.splice(Math.floor(next() * (n + 1)), 0, word);
      const id = joiners[Math.floor(next() * joiners.length)]!(parts);
      expect.soft(risky(id), id).toBe(true);
      // more readings never find fewer words: with the plain words beside it, it stays risky
      expect.soft(risky(`${id} ${parts.join(' ')}`), id).toBe(true);
    }
  });

  it('ids of plain words alone stay plain', () => {
    const next = rng(7);
    for (let i = 0; i < 500; i++) {
      const parts = Array.from({ length: 1 + Math.floor(next() * 4) }, () => SAFE[Math.floor(next() * SAFE.length)]!);
      const id = joiners[Math.floor(next() * joiners.length)]!(parts);
      expect.soft(risky(id), id).toBe(false);
    }
  });
});
