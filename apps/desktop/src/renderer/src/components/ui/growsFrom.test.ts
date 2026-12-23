import { describe, expect, it } from 'vitest';
import { growsFrom } from './Popover';

const rect = (left: number, width: number) => ({ left, width, top: 100, bottom: 130, right: left + width, height: 30, x: left, y: 100, toJSON: () => ({}) }) as DOMRect;

describe('growsFrom', () => {
  it('grows from the middle of its trigger, on the edge that meets it', () => {
    expect(growsFrom(rect(100, 40), 100, 220, false)).toBe('20px 0');
    expect(growsFrom(rect(300, 40), 120, 220, true)).toBe('200px 100%');
  });

  it('keeps the point on the panel when the trigger sits past its side', () => {
    expect(growsFrom(rect(600, 40), 100, 220, false)).toBe('220px 0');
    expect(growsFrom(rect(0, 10), 100, 220, false)).toBe('0px 0');
  });
});
