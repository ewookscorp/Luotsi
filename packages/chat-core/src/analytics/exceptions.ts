/**
 * Errors as Databuddy's error tracking takes them (`POST /errors`: message, type, stack), with nothing personal left
 * in: no emails, no URLs, no file paths outside our own code, no message text. A stack keeps only the frames' function,
 * our own file (relative to the app) and the line.
 */

export interface ExceptionFrame { filename: string; function: string; lineno?: number; colno?: number; in_app: boolean }

/** one error as Databuddy's `/errors` reads it */
export interface ErrorReport { errorType: string; message: string; stack?: string; filename?: string; lineno?: number; colno?: number }

const MAX_VALUE = 300;
const MAX_FRAMES = 30;
/** where our own code starts in a frame's file, whatever folder the app sits in */
const CODE_ROOTS = ['app.asar/', 'node_modules/', '/out/', '/src/', '/_next/', '/assets/', '/static/', '/dist/'];

/** an error's message with emails, URLs, paths, tokens, long numbers and quoted text taken out */
export function scrubMessage(text: string): string {
  return text
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '<email>')
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s'"`)]+/gi, '<url>')
    .replace(/(^|[\s('"`=:])(~|[A-Za-z]:)?[\\/][^\s'"`):,]*[\\/][^\s'"`):,]*/g, '$1<path>')
    .replace(/[A-Za-z0-9_\-+/=]{32,}/g, '<token>')
    .replace(/\d{6,}/g, '<n>')
    .replace(/(["'`])(?:(?!\1).){41,}?\1|(["'`])[^"'`]*\s[^"'`]*\2/g, '"<text>"')
    .slice(0, MAX_VALUE);
}

/** a frame's file as our code names it: from the app's own root, else only its name */
export function scrubFilename(file: string): string {
  if (/^node:[\w/]+$/.test(file)) return file;
  let path = file.replace(/^file:\/\//, '').replace(/^[a-z][a-z0-9+.-]*:\/\/[^/]+/i, '').split(/[?#]/)[0]!.replace(/\\/g, '/');
  for (const root of CODE_ROOTS) {
    const at = path.lastIndexOf(root);
    if (at >= 0) return (root.startsWith('/') ? root.slice(1) : root) + path.slice(at + root.length);
  }
  path = path.split('/').pop() ?? '';
  return path || '<anonymous>';
}

const V8 = /^\s*at (?:(.+?) \()?(.+?):(\d+):(\d+)\)?\s*$/;
const JSC = /^\s*(.*?)@(.+?):(\d+):(\d+)\s*$/;

/** a stack's frames, innermost first, as a stack trace prints them */
export function parseStack(stack: string | undefined): ExceptionFrame[] {
  if (!stack) return [];
  const frames: ExceptionFrame[] = [];
  for (const line of stack.split('\n')) {
    const m = V8.exec(line) ?? JSC.exec(line);
    if (!m) continue;
    const filename = scrubFilename(m[2]!);
    const fn = (m[1] ?? '').trim().replace(/^async /, '').slice(0, 80) || '?';
    frames.push({ filename, function: /^[\w$.<>[\] ]+$/.test(fn) ? fn : '?', lineno: Number(m[3]), colno: Number(m[4]), in_app: !filename.startsWith('node_modules/') && !filename.startsWith('node:') });
    if (frames.length >= MAX_FRAMES) break;
  }
  return frames;
}

/** frames back as a V8 stack (`    at fn (file:line:col)`), which Databuddy's Errors page reads */
export const stackText = (frames: readonly ExceptionFrame[]): string =>
  frames.map((f) => `    at ${f.function === '?' ? '' : `${f.function} (`}${f.filename}:${f.lineno ?? 0}:${f.colno ?? 0}${f.function === '?' ? '' : ')'}`).join('\n');

const errorName = (e: unknown): string => {
  const name = e instanceof Error ? e.name : '';
  return name && /^[A-Za-z_$][\w$]{0,60}$/.test(name) ? name : 'Error';
};

/** one error (and up to two of its causes, in its message) as Databuddy's `/errors` takes it, scrubbed; null for nothing */
export function errorReport(error: unknown): ErrorReport | null {
  if (error === undefined || error === null) return null;
  const err = error instanceof Error ? error : null;
  let message = scrubMessage(err ? err.message : typeof error === 'string' ? error : 'Non-error thrown');
  let cause: unknown = err ? (err as { cause?: unknown }).cause : undefined;
  for (let depth = 0; cause !== undefined && cause !== null && depth < 2; depth++) {
    message = `${message} (cause: ${errorName(cause)}: ${scrubMessage(cause instanceof Error ? cause.message : typeof cause === 'string' ? cause : '')})`.slice(0, MAX_VALUE);
    cause = cause instanceof Error ? (cause as { cause?: unknown }).cause : undefined;
  }
  const frames = parseStack(err?.stack);
  const top = frames.find((f) => f.in_app) ?? frames[0];
  return {
    errorType: errorName(error),
    message: message || errorName(error),
    ...(frames.length ? { stack: `${errorName(error)}: ${message}\n${stackText(frames)}` } : {}),
    ...(top ? { filename: top.filename, ...(top.lineno ? { lineno: top.lineno } : {}), ...(top.colno ? { colno: top.colno } : {}) } : {}),
  };
}
