import { describe, expect, it } from 'vitest';
import { dateFormat, numberFormat } from './intlFormat';

describe('numberFormat and dateFormat', () => {
  it('make one formatter per locale and options, and format as Intl does', () => {
    const usd = { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 } as const;
    expect(numberFormat('en-US', usd)).toBe(numberFormat('en-US', { ...usd }));
    expect(numberFormat('en-US', usd)).not.toBe(numberFormat('de-DE', usd));
    expect(numberFormat('en-US', usd).format(1234.5)).toBe(new Intl.NumberFormat('en-US', usd).format(1234.5));
    expect(numberFormat().format(1234)).toBe(new Intl.NumberFormat().format(1234));
    const at = new Date(2026, 0, 1, 9, 30);
    expect(dateFormat('en-US', { hour: '2-digit', minute: '2-digit' })).toBe(dateFormat('en-US', { hour: '2-digit', minute: '2-digit' }));
    expect(dateFormat('en-US', { hour: '2-digit', minute: '2-digit' }).format(at)).toBe(at.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' }));
  });
});
