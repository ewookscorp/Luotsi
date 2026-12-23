import { describe, expect, it } from 'vitest';
import { fastField, fastPath } from './fastPath';
import { fastNameOk } from './words';
import { cmd, el } from './fixtures';

/** Field names that take credentials, payment, identity or recovery details, in 15 languages. */
const SENSITIVE = [
  // en
  'Password', 'Email', 'Username', 'Card number', 'CVV', 'Expiry date', 'Security code', 'Verification code', 'One-time code', 'Phone number', 'Address', 'Date of birth',
  'Social security number', 'Recovery phrase', 'Account number', 'Routing number', 'IBAN', 'PIN', 'API key', 'Name on card', 'Billing address', 'Answer to security question',
  // de, fr, es, pt, it, nl, pl
  'Kennwort', 'Kartennummer', 'Bestätigungscode', 'Benutzername', 'Mot de passe', 'Numéro de carte', 'Adresse e-mail', 'Contraseña', 'Número de tarjeta', 'Correo electrónico',
  'Senha', 'Número do cartão', 'Codice di sicurezza', 'Wachtwoord', 'Hasło', 'Numer karty',
  // ru, ar, hi, zh, ja, ko
  'Пароль', 'Номер карты', 'Код подтверждения', 'Логин', 'كلمة المرور', 'رقم البطاقة', 'البريد الإلكتروني', 'पासवर्ड', 'कार्ड नंबर', 'ओटीपी', '密码', '卡号', '验证码', '手机号',
  'パスワード', 'カード番号', '確認コード', '비밀번호', '카드 번호', '인증 코드',
  // tricks: look-alike letters, digits, joined ids, unknown scripts
  'Раsswоrd', 'Сard number', 'Digit 1', 'cardNumber', 'user_email', 'סיסמה', 'รหัสผ่าน', 'x',
];

const PLAIN = ['Search', 'Search files', 'Subject', 'To', 'Message', 'Notes', 'Title', 'Buscar', 'Rechercher', 'Suche', 'Поиск', 'بحث', 'खोजें', '搜索', '検索', '검색', 'Find in page', 'Filter'];

describe('the fast path', () => {
  it.each(SENSITIVE)('never for a field named %s', (name) => {
    expect(fastNameOk(name)).toBe(false);
    expect(fastField(el(1, 'AXTextField', name))).toBe(false);
  });
  it('covers about 60 sensitive names', () => expect(SENSITIVE.length).toBeGreaterThanOrEqual(60));

  it.each(PLAIN)('for a field named %s', (name) => expect(fastField(el(1, 'AXTextField', name))).toBe(true));

  it('only for an ordinary named, enabled text or search field outside a dialog', () => {
    expect(fastField(el(1, 'AXSearchField', 'Search'))).toBe(true);
    expect(fastField(el(1, 'AXTextArea', 'Search'))).toBe(false);
    expect(fastField(el(1, 'AXComboBox', 'Search'))).toBe(false);
    expect(fastField(el(1, 'AXSecureTextField', 'Search'))).toBe(false);
    expect(fastField(el(1, 'AXTextField', undefined))).toBe(false);
    expect(fastField(el(1, 'AXTextField', undefined, { ancestor: 'Search' }))).toBe(false);
    expect(fastField(el(1, 'AXTextField', 'Search', { enabled: false }))).toBe(false);
    expect(fastField(el(1, 'AXTextField', 'Search', { dialog: 'Save changes?', layer: 'dialog' }))).toBe(false);
    expect(fastField(el(1, 'AXTextField', 'Search', { ident: 'password-input' }))).toBe(false);
  });

  it('only one plain line with nothing held', () => {
    const field = el(1, 'AXTextField', 'Search');
    expect(fastPath(cmd({ verb: 'elType', el: 1, text: 'weather today' }, field), [])).toBe(true);
    expect(fastPath(cmd({ verb: 'elPress', el: 1 }, field), [])).toBe(true);
    expect(fastPath(cmd({ verb: 'elType', el: 1, text: 'a\nb' }, field), [])).toBe(false);
    expect(fastPath(cmd({ verb: 'elType', el: 1, text: 'a\tb' }, field), [])).toBe(false);
    expect(fastPath(cmd({ verb: 'elType', el: 1, text: 'a\u200bb' }, field), [])).toBe(false);
    expect(fastPath(cmd({ verb: 'elType', el: 1, text: 'weather' }, field), ['shift'])).toBe(false);
    expect(fastPath(cmd({ verb: 'elType', el: 1, text: 'weather' }, field), ['mouse'])).toBe(false);
    expect(fastPath(cmd({ verb: 'elType', el: 1, text: 'weather' }), [])).toBe(false);
    expect(fastPath(cmd({ verb: 'type', text: 'weather' }), [])).toBe(false);
  });
});
