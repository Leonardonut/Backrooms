/**
 * What you carry. Every item type is one entry in ITEMS: to add a new one, give it a name, an
 * icon and a line of text, then either an `effect` (applied when used: stamina, sanity, heal,
 * battery, as fractions of the max) or an `action` the game handles itself (throwing, bandaging).
 * Then hand it out somewhere (a machine's `give`, a body's loot) with its id as the key.
 */

const svg = (body) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;

/** Line icons (24×24, drawn in the current text colour). */
export const ICONS = {
  flare: svg('<path d="M9 21l7-12"/><path d="M14.2 12.1l-2.6-1.5"/><path d="M17 7.5l1.5-2.5M19.5 9l2-1M15 5l-.5-2.2"/><circle cx="17.3" cy="7.8" r="1.4"/>'),
  lure: svg('<rect x="7" y="7" width="10" height="14" rx="1.5"/><path d="M10 7V2.5"/><path d="M9.5 11h5M9.5 13.5h5M9.5 16h5"/><path d="M19.5 5.5a4 4 0 0 1 0 5M21.5 3.5a7 7 0 0 1 0 9"/>'),
  bandage: svg('<rect x="3" y="8" width="18" height="8" rx="4" transform="rotate(-35 12 12)"/><path d="M10.6 10.6l2.8 2.8M13.4 10.6l-2.8 2.8"/>'),
  soda: svg('<path d="M7.5 5h9l-.5 2v11l.5 2h-9l.5-2V7z"/><path d="M9 3.5h6"/><path d="M8 10h8M8 14h8"/>'),
  pills: svg('<rect x="4" y="5" width="16" height="14" rx="1.5"/><circle cx="8.5" cy="9.5" r="1.6"/><circle cx="15.5" cy="9.5" r="1.6"/><circle cx="8.5" cy="14.5" r="1.6"/><path d="M14.2 13.4l2.6 2.2"/>'),
  almond: svg('<path d="M10 2.5h4v3l2 2.5V20a1.5 1.5 0 0 1-1.5 1.5h-5A1.5 1.5 0 0 1 8 20V8l2-2.5z"/><path d="M8 12h8M8 17h8"/>'),
  flashlight: svg('<path d="M4 9h9l4-3v12l-4-3H4z"/><path d="M19.5 8.5l2-1.5M19.5 12h2.5M19.5 15.5l2 1.5"/>'),
  gun: svg('<path d="M2.5 9h17v3h-9l-1 1v6H6l1-6H2.5z"/><path d="M19.5 9V7.5M12 12v2h-2"/>'),
  rifle: svg('<path d="M1.5 10h13l2-1.5h6V11h-6l-1.5 1H11l-1 1.5v4H7.5l.5-4H5L3 12H1.5z"/><path d="M12 12v3h-1.5"/>'),
  shotgun: svg('<path d="M1.5 10.5h15V12h-15z"/><path d="M1.5 9h15v1.5"/><path d="M16.5 9l6 .5V12l-6 .5"/><path d="M9 12v1.5h-3V12"/>'),
  radio: svg('<rect x="6" y="8" width="12" height="13" rx="1.5"/><path d="M9 8l6-5.5"/><circle cx="12" cy="13" r="2.2"/><path d="M9 18h6"/>'),
  keycard: svg('<rect x="3" y="6" width="18" height="12" rx="1.5"/><path d="M3 10h18"/><path d="M6 14.5h4"/>'),
  page: svg('<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/><path d="M9 11h6M9 14h6M9 17h4"/>'),
};

/**
 * @typedef {{ stamina?: number, sanity?: number, heal?: number, battery?: number }} Effect
 * @typedef {{ name: string, icon: string, text: string, action?: 'throwFlare'|'throwLure'|'bandage', effect?: Effect, say?: string }} ItemDef
 */

/** @type {Record<string, ItemDef>} */
export const ITEMS = {
  flare: {
    name: 'Road flare',
    icon: ICONS.flare,
    text: 'Burns red where it lands and lights the dark. A team that sees it may come looking.',
    action: 'throwFlare',
  },
  lure: {
    name: 'Radio lure',
    icon: ICONS.lure,
    text: 'A spare radio keyed to static. Throw it and the Striders go to the noise, not you.',
    action: 'throwLure',
  },
  bandage: {
    name: 'Bandage',
    icon: ICONS.bandage,
    text: 'Binds a wound. The bleeding stops and you can move properly again.',
    action: 'bandage',
  },
  soda: {
    name: 'Can of soda',
    icon: ICONS.soda,
    text: 'Something orange, warm and far too sweet. Your legs stop shaking.',
    effect: { stamina: 1, sanity: 0.15 },
    say: 'you drink it · warm, flat, and it helps',
  },
  pills: {
    name: 'Painkillers',
    icon: ICONS.pills,
    text: 'A foil strip from a medicine cabinet. Takes the edge off the hum.',
    effect: { sanity: 0.12 },
    say: 'you dry-swallow two · the hum softens',
  },
  almond: {
    name: 'Almond water',
    icon: ICONS.almond,
    text: 'A sealed bottle, faintly sweet. Wanderers swear by it. Clears the head and the lungs.',
    effect: { stamina: 1, sanity: 0.3 },
    say: 'almond water · the walls stop leaning in',
  },
};

/** A bag of item stacks, in the order they were first picked up. */
export class Inventory {
  constructor() {
    /** @type {Map<string, number>} */
    this.items = new Map();
  }

  /** @param {string} id @param {number} [n] */
  add(id, n = 1) {
    if (!ITEMS[id]) throw new Error(`unknown item: ${id}`);
    if (n > 0) this.items.set(id, this.count(id) + n);
  }

  /** Remove n of an item. @param {string} id @param {number} [n] @returns {boolean} false if there weren't enough */
  take(id, n = 1) {
    const c = this.count(id);
    if (c < n) return false;
    if (c === n) this.items.delete(id);
    else this.items.set(id, c - n);
    return true;
  }

  /** @param {string} id */
  count(id) {
    return this.items.get(id) || 0;
  }

  /** @returns {Array<{ id: string, n: number, def: ItemDef }>} */
  list() {
    return [...this.items].map(([id, n]) => ({ id, n, def: ITEMS[id] }));
  }

  clear() {
    this.items.clear();
  }
}
