import { describe, expect, it } from 'vitest';
import { Inventory, ITEMS } from '../src/items/Inventory.js';

describe('the bag', () => {
  it('stacks items, keeps the order they were found in, and empties a stack when used up', () => {
    const inv = new Inventory();
    inv.add('soda');
    inv.add('flare', 2);
    inv.add('soda');
    expect(inv.list().map((i) => [i.id, i.n])).toEqual([['soda', 2], ['flare', 2]]);
    expect(inv.take('flare', 3)).toBe(false);
    expect(inv.take('flare', 2)).toBe(true);
    expect(inv.count('flare')).toBe(0);
    expect(inv.list().map((i) => i.id)).toEqual(['soda']);
  });

  it('refuses unknown items, and every item can be used somehow', () => {
    expect(() => new Inventory().add('nope')).toThrow();
    for (const [id, def] of Object.entries(ITEMS)) {
      expect(def.name, id).toBeTruthy();
      expect(def.icon, id).toContain('<svg');
      expect(!!def.action || !!def.effect, id).toBe(true);
    }
  });
});
