/**
 * Number and date formatters made once per locale and options, then reused: making an `Intl` formatter costs far more
 * than formatting with it, and a chart's axis, the Usage page's rows or a list of times would otherwise make hundreds
 * each time they draw.
 */
const numbers = new Map<string, Intl.NumberFormat>();
const dates = new Map<string, Intl.DateTimeFormat>();

const keyOf = (locale: string | readonly string[] | undefined, options: object | undefined): string => `${String(locale ?? '')}|${JSON.stringify(options ?? {})}`;

export function numberFormat(locale?: string | readonly string[], options?: Intl.NumberFormatOptions): Intl.NumberFormat {
  const key = keyOf(locale, options);
  let f = numbers.get(key);
  if (!f) { f = new Intl.NumberFormat(locale as string | string[] | undefined, options); numbers.set(key, f); }
  return f;
}

export function dateFormat(locale?: string | readonly string[], options?: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = keyOf(locale, options);
  let f = dates.get(key);
  if (!f) { f = new Intl.DateTimeFormat(locale as string | string[] | undefined, options); dates.set(key, f); }
  return f;
}
