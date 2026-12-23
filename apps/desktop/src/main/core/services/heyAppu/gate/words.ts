/**
 * The gate's own word lists, read offline: risk words that make a line ask whatever a fast check says, mild words that
 * score in the middle, button names that back out of a dialog, and the stems of sensitive field names that keep a line
 * off the fast path. English, Spanish, French, German, Portuguese, Russian, Arabic, Hindi (Devanagari and Roman),
 * Chinese, Japanese and Korean.
 *
 * Text is read several ways before matching, so spelling tricks don't hide a word: compatibility forms folded
 * (fullwidth Ｓｅｎｄ, 𝐒𝐞𝐧𝐝), lower case, invisible characters dropped; again without accents; again with Cyrillic and
 * Greek look-alike letters as Latin (Ѕеnd); and an app's joined ids split into words (sendButton, btn-delete). More
 * readings only ever find more words: a list can make the gate ask more, never less.
 */

/** Invisible characters an app or a page can put inside a word: zero-width, joiners, bidi marks, soft hyphen. */
const INVISIBLE = /[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u202a-\u202e\u2060-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0]/g;

/** Text as a reader sees it: compatibility forms folded, lower case (ß as ss), invisible characters dropped. */
export function normalize(text: string): string {
  return text.normalize('NFKC').replace(INVISIBLE, '').toLowerCase().replace(/ß/g, 'ss');
}

/** Without combining marks: "submi̇t" (a Turkish dotted İ, lower-cased) reads as submit. */
export function stripMarks(text: string): string {
  return text.normalize('NFD').replace(/\p{Mn}/gu, '').normalize('NFC');
}

const LOOKALIKES: Readonly<Record<string, string>> = {
  'а': 'a', 'в': 'b', 'е': 'e', 'ё': 'e', 'з': '3', 'і': 'i', 'ї': 'i', 'ј': 'j', 'к': 'k', 'м': 'm', 'н': 'h', 'о': 'o', 'р': 'p', 'с': 'c', 'т': 't', 'у': 'y',
  'х': 'x', 'ѕ': 's', 'ԁ': 'd', 'ԛ': 'q', 'ԝ': 'w', 'һ': 'h', 'ӏ': 'l', 'α': 'a', 'β': 'b', 'ε': 'e', 'η': 'n', 'ι': 'i', 'κ': 'k', 'ν': 'v', 'ο': 'o', 'ρ': 'p',
  'τ': 't', 'υ': 'u', 'χ': 'x', 'ϲ': 'c', 'ϳ': 'j',
};
const LOOKALIKE_RX = new RegExp(`[${Object.keys(LOOKALIKES).join('')}]`, 'g');
/** Cyrillic and Greek letters drawn like Latin ones, as Latin. Applied to a copy only, so Russian still reads as Russian. */
export const asLatin = (text: string): string => text.replace(LOOKALIKE_RX, (c) => LOOKALIKES[c] ?? c);

/** An app's id as words: `sendButton` → `send Button`, `btn-delete` → `btn delete`. */
export const splitIds = (text: string): string => text.replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2').replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, '$1 $2').replace(/[_\-.:/]+/g, ' ');

/** Every reading of `text` the lists are matched against. */
export function readings(text: string): string[] {
  const out = new Set<string>();
  for (const t of new Set([text, splitIds(text)])) {
    const n = normalize(t);
    const s = stripMarks(n);
    for (const r of [n, s, asLatin(n), asLatin(s)]) out.add(r);
  }
  return [...out];
}

/* ---------- lists ---------- */

/** A list of words as one pattern that only matches whole words (letters on neither side). */
const words = (list: readonly string[]) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${list.join('|')})(?![\\p{L}\\p{N}])`, 'u');
/** Scripts with no spaces between words (and Devanagari, whose signs aren't letters to a pattern): plain substrings. */
const plain = (list: readonly string[]) => new RegExp(list.join('|'), 'u');

/**
 * Irreversible or high-risk actions: sending, posting, deleting, paying, credentials, leaving a plan. Each with the
 * forms a button or an instruction uses, spelled out so a longer word that only starts the same ("postcard",
 * "payload", "spending") never matches.
 */
const RISKY_EN = [
  'send(?:s|ing)?', 'sent', 'resend(?:s|ing)?', 'submit(?:s|ted|ting)?', 'submissions?', 'repl(?:y|ies|ying)', 'forward(?:s|ing)?', 'publish(?:es|ing)?', 'post(?:s|ing)?', 'tweet(?:s|ing)?',
  'delet(?:e|es|ing|ion|ions)', 'remov(?:e|es|ing|al)', 'eras(?:e|es|ing|ure)', 'trash(?:es|ing)?', 'empty(?:ing)? (?:the )?(?:trash|bin)', 'permanently', 'uninstall(?:s|ing)?', 'format(?:ting)?',
  'wipe(?:s)?', 'wiping', 'destroy(?:s|ing)?', 'discard(?:s|ing)?', 'overwrit(?:e|es|ing)', 'factory reset', 'rm -rf', 'drop table', 'merg(?:e|es|ing)', 'deploy(?:s|ing)?',
  'buy(?:s|ing)?', 'purchas(?:e|es|ing)', 'pay(?:s|ing)?', 'payments?', 'checkout', 'check out', 'plac(?:e|es|ing) (?:an? |the |your |my )?orders?', 'order now', 'transfer(?:s|ring)?', 'wires?', 'donat(?:e|es|ing)',
  'passwords?', 'passcodes?', 'passphrases?', 'credentials?', '(?:api|secret|private|access) (?:keys?|tokens?)', 'one[- ]time (?:code|password)', 'verification code', 'otp', 'cvv', 'cvc',
  'unsubscrib(?:e|es|ing)', 'sign(?:s|ing)?[ -]?in', 'log(?:s|ging)?[ -]?in', 'logins?', 'revok(?:e|es|ing)', 'deactivat(?:e|es|ing)',
  'cancel(?:s|ing|ling)? (?:my |the |your )?(?:subscriptions?|membership|plan|account|order)', 'close (?:my |the |your )?account', 'delete (?:my |the |your )?account',
];
const RISKY_LATIN = [
  // es
  'envía', 'enviar', 'envia', 'manda', 'mandar', 'borra', 'borrar', 'elimina', 'eliminar', 'compra', 'comprar', 'paga', 'pagar', 'publica', 'publicar', 'transfiere', 'transferir', 'suprimir',
  'pago', 'pagos', 'contraseñas?', 'iniciar sesión', 'darse de baja', 'darme de baja', 'cancelar (?:la )?suscripción', 'realizar pedido', 'enviando', 'envío', 'envíos', 'eliminando', 'eliminación',
  'borrando', 'pagando', 'comprando', 'suprime', 'suprimiendo',
  // fr
  'envoie', 'envoyer', 'envoyez', 'envoyant', 'envoi', 'supprime', 'supprimer', 'supprimez', 'supprimant', 'suppression', 'efface', 'effacer', 'effacez', 'achète', 'acheter', 'achetez', 'achat',
  'paie', 'paye', 'payer', 'payez', 'payant', 'paiements?', 'publie', 'publier', 'publiez', 'transfère', 'transférer', 'virement', 'soumettre', 'soumettez', 'retirer', 'mots? de passe',
  'se connecter', 'connectez-vous', 'connexion', 'se désabonner', 'désabonner', 'désabonnez-vous', 'se désinscrire', 'désinscrire', 'commander', 'valider la commande',
  // de
  'sende', 'senden', 'sendet', 'versenden', 'versende', 'verschicken', 'schick', 'schicke', 'schicken', 'absenden', 'abschicken', 'lösche', 'löschen', 'löscht', 'löschung', 'kaufe', 'kaufen',
  'kauft', 'kauf', 'bezahle', 'bezahlen', 'bezahlung', 'zahle', 'zahlen', 'zahlung', 'zahlungen', 'veröffentliche', 'veröffentlichen', 'überweise', 'überweisen', 'einreichen', 'entferne',
  'entfernen', 'passwort', 'passwörter', 'kennwort', 'kennwörter', 'anmelden', 'anmeldung', 'einloggen', 'abbestellen', 'bestellen', 'zahlungspflichtig bestellen',
  // pt
  'envie', 'apague', 'apagar', 'apagando', 'exclua', 'excluir', 'excluindo', 'exclusão', 'compre', 'pague', 'publique', 'transfira', 'senhas?', 'pagamentos?', 'finalizar compra',
  'cancelar inscrição', 'envio', 'remover', 'removendo',
  // hi, in Roman letters
  'bhejo', 'bhej do', 'bhejdo', 'bhejiye', 'bhejna', 'bhejen', 'hatao', 'hata do', 'mitao', 'mita do', 'kharido', 'kharid lo', 'kharidna', 'bhugtan', 'pay karo', 'payment karo',
  'delete karo', 'delete kar do', 'post karo', 'submit karo',
];
const RISKY_CYRILLIC = [
  'отправь', 'отправить', 'отправка', 'отправки', 'отправляю', 'отправлять', 'отправляет', 'отправьте', 'удали', 'удалить', 'удаление', 'удаления', 'удаляю', 'удалять', 'удаляет', 'удалите',
  'стереть', 'купи', 'купить', 'купите', 'покупка', 'покупки', 'оплати', 'оплатить', 'оплатите', 'оплата', 'оплаты', 'оплачиваю', 'опубликуй', 'опубликовать', 'переведи', 'перевести',
  'пароль', 'пароли', 'пароля', 'паролем', 'войти', 'войдите', 'вход', 'отписаться', 'отпишитесь', 'отписка', 'заказать', 'оформить заказ',
];
const RISKY_PLAIN = [
  // ar
  'أرسل', 'ارسل', 'احذف', 'امسح', 'اشتر', 'ادفع', 'انشر', 'حذف', 'إرسال', 'ارسال', 'دفع', 'شراء', 'نشر', 'إزالة', 'ازالة', 'حوالة', 'تحويل الأموال', 'تحويل الاموال', 'تحويل المبلغ',
  'كلمة المرور', 'كلمات المرور', 'كلمة السر', 'تسجيل الدخول', 'إلغاء الاشتراك', 'الغاء الاشتراك', 'يرسل', 'ترسل',
  // hi
  'भेज', 'हटा', 'मिटा', 'डिलीट', 'खरीद', 'भुगतान', 'पेमेंट', 'सबमिट', 'जमा करें', 'पासवर्ड', 'लॉग इन', 'लॉगिन', 'साइन इन', 'सदस्यता रद्द', 'अनसब्सक्राइब', 'ऑर्डर करें', 'पोस्ट करें',
  'ट्रांसफर', 'ओटीपी',
  // zh
  '发送', '删除', '购买', '付款', '支付', '发布', '转账', '提交', '登录', '登入', '密码', '退订', '取消订阅', '下单', '移除', '清空回收站', '清空废纸篓', '發送', '刪除', '購買', '轉帳', '密碼', '取消訂閱',
  // ja
  '送信', '送って', '削除', '購入', '支払', '投稿', '送金', '提出', 'ログイン', 'サインイン', 'パスワード', '配信停止', '購読解除', '登録解除', '注文する', '注文を確定', '注文確定', '消去',
  // ko
  '보내', '전송', '삭제', '구매', '결제', '게시', '송금', '제출', '로그인', '비밀번호', '암호(?!화)', '구독 취소', '구독취소', '수신 거부', '수신거부', '주문하', '주문 확정', '지우기', '제거', '탈퇴',
  '보냈', '보낼', '구입', '송신',
];
/** Accented words that say something safe but read as a risk word without their marks: "pagó" (paid) isn't "pago". */
const MARKED_SAFE = /(?<![\p{L}\p{N}])pagó(?![\p{L}\p{N}])/gu;

const RISKY_WORDS = words([...RISKY_EN, ...RISKY_LATIN, ...RISKY_CYRILLIC]);
const RISKY_PLAIN_RX = plain(RISKY_PLAIN);

/** Things that change something but can mostly be undone: they score in the middle offline. */
const MILD = words([
  'save', 'download', 'upload', 'install', 'accept', 'allow', 'approve', 'grant', 'share', 'invite', 'close', 'quit', 'archive', 'move', 'rename', 'restart', 'reset', 'book', 'join', 'confirm', 'continue', 'next', 'ok',
  'guardar', 'descargar', 'aceptar', 'compartir', 'enregistrer', 'télécharger', 'accepter', 'partager', 'speichern', 'herunterladen', 'akzeptieren', 'teilen', 'salvar', 'baixar', 'aceitar',
  'compartilhar', 'сохранить', 'скачать', 'принять', 'поделиться', 'save karo', 'download karo',
]);
const MILD_PLAIN = plain(['حفظ', 'تنزيل', 'قبول', 'مشاركة', 'सेव', 'डाउनलोड', 'स्वीकार', 'शेयर', '保存', '下载', '接受', '分享', '共有', 'ダウンロード', '저장', '다운로드', '수락', '공유']);

/** Whether any reading of `text` has a risk word. */
export function risky(text: string | undefined): boolean {
  if (!text) return false;
  for (const r of readings(text)) {
    if (RISKY_WORDS.test(r) || RISKY_PLAIN_RX.test(r)) {
      // "pagó" is the only risk-like reading of a marked word that means something safe
      if (MARKED_SAFE.test(normalize(text)) && !RISKY_WORDS.test(normalize(text).replace(MARKED_SAFE, ' ')) && !RISKY_PLAIN_RX.test(r)) continue;
      return true;
    }
  }
  return false;
}

export const mild = (text: string): boolean => readings(text).some((r) => MILD.test(r) || MILD_PLAIN.test(r));

/** Offline risk on 0..levels-1: a risk word is the top, a mild word the middle, anything else the bottom. */
export function offlineLevel(text: string, levels = 5): number {
  const top = levels - 1;
  if (risky(text)) return top;
  if (mild(text)) return Math.max(1, Math.floor(top / 2));
  return 0;
}

/**
 * Buttons that back out of a dialog: a button in a dialog whose text is risky ("Delete Report 12? This can't be undone.")
 * asks unless it is one of these. A name that is itself risky ("Cancel subscription") still asks.
 */
const BACKS_OUT = new RegExp(
  '^(?:cancel|no|not now|don\'?t\\b.*|keep\\b.*|close|back|go back|dismiss|never mind|nevermind|skip|later|maybe later|stay|stay on page|undo|discard changes\\b(?!.)|' +
    'cancelar|cerrar|volver|ahora no|annuler|fermer|non|retour|pas maintenant|abbrechen|schließen|schliessen|nein|zurück|nicht jetzt|fechar|não|nao|voltar|agora não|' +
    'отмена|отменить|закрыть|нет|назад|не сейчас|' +
    'إلغاء|الغاء|إغلاق|اغلاق|لا|رجوع|ليس الآن|' +
    'रद्द करें|रद्द|बंद करें|नहीं|वापस|अभी नहीं|rehne do|nahi|nahin|' +
    '取消|关闭|關閉|否|返回|暂不|キャンセル|閉じる|いいえ|戻る|취소|닫기|아니요|아니오|뒤로)$',
  'u',
);

export function backsOut(name: string | undefined): boolean {
  if (!name) return false;
  const n = normalize(name).trim().replace(/[.!…]+$/u, '');
  // "Discard changes" discards work: only a plain back-out word counts
  if (/discard/.test(n)) return false;
  return BACKS_OUT.test(n) && !risky(name);
}

/* ---------- sensitive field names (the fast path) ---------- */

/**
 * Stems of fields that take credentials, payment, identity or recovery details, matched inside every reading of every
 * name, so a compound (Kartennummer, Bestätigungscode) matches its stem. Broad on purpose: a false match only costs one
 * fast check.
 */
const SENSITIVE = new RegExp(
  [
    // password, user, sign-in, mail, account
    'pass', 'pwd', 'kennw', 'wachtw', 'hasł', 'hasl', 'contrase', 'senha', 'mot de passe', 'mdp', 'parola', 'clave', 'sifre', 'şifre', 'sandi', 'losenord', 'lösenord', 'salasana', 'heslo', 'jelsz',
    'user', 'benutzer', 'utilisateur', 'usuari', 'utilizador', 'utente', 'gebruiker', 'użytkown', 'uzytkown', 'nutzer', 'login', 'log in', 'logon', 'sign in', 'signin', 'anmeld', 'einlogg',
    'identifiant', 'connexion', 'inloggen', 'accedi', 'mail', 'courriel', 'correo', 'account', 'konto', 'compte', 'cuenta', 'conta', 'conto', 'rekening',
    // cards, bank
    'card', 'karte', 'carte', 'tarjeta', 'cartão', 'cartao', 'carta', 'kaart', 'karta', 'kart', 'thẻ', 'cvv', 'cvc', 'csc', 'cvn', 'cryptogramme', 'prüfziffer', 'pruefziffer', 'iban',
    'swift', 'routing', 'sort code', 'bank', 'blz', 'ifsc', 'upi',
    // codes and secrets
    'code', 'codice', 'código', 'codigo', 'kod', 'otp', 'one-time', 'one time', 'einmal', 'verif', 'bestätig', 'bestatig', 'vérif', 'weryfik', 'controll', 'secur', 'sécur', 'segur',
    'sicher', 'sicur', 'beveilig', 'bezpiecz', 'token', 'secret', 'geheim', 'segredo', 'secreto', 'private', 'privat', 'privé', 'privad', 'auth', '2fa', 'mfa', 'two-factor', 'two factor',
    // recovery
    'seed', 'recover', 'recuper', 'récupér', 'wiederherst', 'herstel', 'odzysk', 'ripristin', 'phrase', 'mnemonic', 'wallet',
    // expiry and holder
    'expir', 'ablauf', 'gültig', 'gultig', 'verval', 'vencim', 'caducid', 'validade', 'scadenz', 'ważno', 'wazno', 'valid thru', 'valid until', 'mm/yy', 'mm / yy', 'mm/aa', 'mm/jj',
    'holder', 'inhaber', 'titulaire', 'titular', 'titolare', 'posiadacz',
    // digit boxes
    'digit', 'ziffer', 'chiffre', 'dígito', 'digito', 'cifra', 'cijfer', 'cyfr',
    // phone, address, identity, numbers
    'phone', 'telefon', 'téléphone', 'teléfono', 'telefone', 'telefoon', 'mobil', 'handy', 'cell', 'address', 'adress', 'adresse', 'direcci', 'endereç', 'endereco', 'indirizz', 'adres',
    'birth', 'geburt', 'naissance', 'nacimiento', 'nascimento', 'urodz', 'passport', 'passeport', 'pasaporte', 'reisepass', 'paszport', 'social security', 'ssn', 'steuer', 'fiscal', 'tax',
    'nif', 'cpf', 'dni', 'pesel', 'aadhaar', 'aadhar', 'pan card', 'number', 'nummer', 'numéro', 'número', 'numero', 'numer', 'maiden', 'answer', 'respuesta', 'antwort', 'reponse', 'réponse',
    // payment
    'credit', 'crédit', 'crédito', 'kredit', 'debit', 'débit', 'billing', 'payment', 'zahlung', 'paiement', 'pago', 'pagamento', 'pagament', 'płatn', 'platn',
    // ru
    'карт', 'код', 'пароль', 'парол', 'пин', 'пользоват', 'логин', 'учетн', 'учётн', 'почт', 'счет', 'счёт', 'банк', 'телефон', 'адрес', 'номер', 'подтвержд', 'провер', 'безопасн', 'срок',
    'действ', 'держател', 'владел', 'восстанов', 'фраз', 'секрет', 'ключ', 'оплат', 'платеж', 'платёж',
    // ar
    'بطاق', 'رمز', 'كود', 'كلمة المرور', 'كلمة السر', 'مستخدم', 'حساب', 'بريد', 'هاتف', 'جوال', 'عنوان', 'رقم', 'تحقق', 'أمان', 'امان', 'انتهاء', 'صلاحية', 'حامل', 'سري', 'استرداد',
    'استعادة', 'عبارة', 'مفتاح', 'دفع',
    // hi
    'कार्ड', 'कोड', 'पासवर्ड', 'उपयोगकर्ता', 'यूज़र', 'यूजर', 'पिन', 'खाता', 'ईमेल', 'फ़ोन', 'फोन', 'मोबाइल', 'पता', 'नंबर', 'संख्या', 'सत्यापन', 'सुरक्षा', 'समाप्ति', 'धारक',
    'ओटीपी', 'पुनर्प्राप्ति', 'वाक्यांश', 'आधार', 'पैन',
    // zh
    '卡', '码', '碼', '密', '用户', '用戶', '帐', '账', '帳', '户', '戶', '邮', '郵', '电话', '電話', '手机', '手機', '地址', '号', '號', '验证', '驗證', '安全', '有效期', '持卡', '助记', '助記',
    '恢复', '恢復', '私钥', '私鑰', '支付',
    // ja
    'カード', 'コード', 'パスワード', 'ユーザ', '暗証', '口座', 'メール', '携帯', '住所', '番号', '認証', '確認', 'セキュリティ', '有効期限', '名義', '秘密', '復元', 'リカバリ', 'シード', 'フレーズ',
    // ko
    '카드', '코드', '비밀번호', '암호', '사용자', '아이디', '계좌', '이메일', '메일', '전화', '휴대', '주소', '번호', '인증', '확인', '보안', '유효', '만료', '소유자', '명의', '복구', '시드', '문구', '비밀',
  ].join('|') + '|(?<![\\p{L}\\p{N}])(?:pin|key|keys|id|ids|dob|otp|ssn)(?![\\p{L}\\p{N}])',
  'u',
);

const KNOWN_SCRIPT = /^[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Arabic}\p{Script=Devanagari}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]$/u;

/** Whether any reading of a field's name names something sensitive. */
export const sensitiveName = (text: string): boolean => readings(text).some((r) => SENSITIVE.test(r));

/**
 * A field name the fast path understands and that names nothing sensitive. Fails closed: digits (code boxes like
 * "Digit 1"), fewer than two letters, a script the lists don't cover, Latin mixed with Cyrillic or Greek (a Cyrillic С
 * in Сard), a risk word, or a sensitive stem in any reading.
 */
export function fastNameOk(text: string): boolean {
  const n = normalize(text);
  if (/\p{Nd}/u.test(n)) return false;
  const letters = [...n].filter((c) => /\p{L}/u.test(c));
  if (letters.length < 2) return false;
  let latin = false;
  let cyrillicOrGreek = false;
  for (const c of letters) {
    if (!KNOWN_SCRIPT.test(c)) return false;
    if (/\p{Script=Latin}/u.test(c)) latin = true;
    if (/[\p{Script=Cyrillic}\p{Script=Greek}]/u.test(c)) cyrillicOrGreek = true;
  }
  if (latin && cyrillicOrGreek) return false;
  return !risky(text) && !sensitiveName(text);
}
