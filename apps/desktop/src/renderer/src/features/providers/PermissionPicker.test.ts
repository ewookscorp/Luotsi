/** The permission menu's level names: the agent's own, a level it hasn't listed yet by AppuBot's name, else the id. */
import { describe, expect, it } from 'vitest';
import { modeName } from './PermissionPicker';

describe('a level by its name', () => {
  const modes = [{ id: 'default', name: 'Ask' }, { id: 'acceptEdits', name: 'Edits' }, { id: 'bypassPermissions', name: 'Full access' }];

  it("says the agent's own name for the level", () => {
    expect(modeName(modes, 'bypassPermissions')).toBe('Full access');
    expect(modeName(modes, 'default')).toBe('Ask');
  });

  it('names a level before the agent has listed its modes, and an unknown mode by its id', () => {
    expect(modeName([], 'default')).toBe('Ask');
    expect(modeName([], 'bypassPermissions')).toBe('Full access');
    expect(modeName([], 'plan-only')).toBe('plan-only');
  });
});
