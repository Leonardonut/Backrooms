import { el } from './dom.js';
import { ICONS } from '../items/Inventory.js';

/** Item slots shown even when empty (more appear if you carry more kinds). */
const SLOTS = 8;
const COLS = 4;

/**
 * The bag (E with nothing in reach, or Tab). Equipment along the top, item slots on the left,
 * the selected item on the right. The game is paused while it's open and the mouse is free:
 * hover or arrows to select, click USE / double-click / Enter to use, 1–8 to pick a slot.
 */
export class InventoryUI {
  /**
   * @param {{
   *   root: HTMLElement,
   *   items: () => Array<{ id: string, n: number, badge?: string, def: any }>,
   *   equipment: () => Array<{ icon: string, name: string, detail: string }>,
   *   keyFor: (action: string) => string,
   *   onUse: (id: string) => void,
   *   onClose: () => void,
   *   ui: { hover: () => void, click: () => void },
   * }} deps
   */
  constructor(deps) {
    this.deps = deps;
    this.equip = el('div.inv-equip');
    this.grid = el('div.inv-grid');
    this.dIcon = el('div.inv-d-icon');
    this.dName = el('div.inv-d-name');
    this.dCount = el('div.inv-d-count');
    this.dText = el('div.inv-d-text');
    this.useBtn = el('button.inv-use', { onClick: () => this.useSelected() });
    this.detail = el('div.inv-detail', {}, [this.dIcon, this.dName, this.dCount, this.dText, this.useBtn]);
    this.root = el('div.inv.hidden', {}, [
      el('div.inv-box.interactive', {}, [
        el('div.inv-head', {}, [
          el('span.inv-title', { text: 'BAG' }),
          el('button.inv-close', { text: '✕ CLOSE', onClick: () => deps.onClose() }),
        ]),
        this.equip,
        el('div.inv-body', {}, [this.grid, this.detail]),
        el('div.inv-foot', { text: 'ARROWS select · ENTER use · 1–8 slot · E / TAB / ESC close' }),
      ]),
    ]);
    deps.root.appendChild(this.root);
    this.open = false;
    this.sel = 0;
    /** @type {Array<{ id: string, n: number, badge?: string, def: any }>} */
    this._items = [];
  }

  show() {
    this.open = true;
    this.sel = 0;
    this.render();
    this.root.classList.remove('hidden');
  }

  hide() {
    this.open = false;
    this.root.classList.add('hidden');
  }

  /** Rebuild from the inventory (after opening or using something). */
  render() {
    const d = this.deps;
    this.equip.replaceChildren(...d.equipment().map((e) =>
      el('div.inv-eq', { title: e.name }, [el('span.inv-ico', { html: e.icon }), el('span', {}, [el('b', { text: e.name }), e.detail ? ` ${e.detail}` : ''])])));
    this._items = d.items();
    if (this.sel >= this._items.length) this.sel = Math.max(0, this._items.length - 1);
    const n = Math.max(SLOTS, Math.ceil(this._items.length / COLS) * COLS);
    const slots = [];
    for (let i = 0; i < n; i++) {
      const it = this._items[i];
      const slot = el(`div.inv-slot${it ? '' : '.empty'}${it && i === this.sel ? '.sel' : ''}`, {}, it ? [
        el('span.inv-ico', { html: it.def.icon }),
        el('span.inv-n', { text: it.badge || `×${it.n}` }),
        el('span.inv-k', { text: String(i + 1) }),
      ] : []);
      if (it) {
        slot.addEventListener('mouseenter', () => this.select(i));
        slot.addEventListener('dblclick', () => this.useSelected());
      }
      slots.push(slot);
    }
    this.grid.replaceChildren(...slots);
    this._detail();
  }

  _detail() {
    const it = this._items[this.sel];
    this.detail.classList.toggle('empty', !it);
    if (!it) {
      this.dIcon.innerHTML = ICONS.page;
      this.dName.textContent = 'Nothing in the bag';
      this.dCount.textContent = '';
      this.dText.textContent = 'Search cabinets, crates, vending machines and the dead. What you find goes here.';
      this.useBtn.classList.add('hidden');
      return;
    }
    const key = it.def.action ? this.deps.keyFor(it.def.action) : '';
    this.dIcon.innerHTML = it.def.icon;
    this.dName.textContent = it.def.name;
    this.dCount.textContent = `${it.badge ? `ROUNDS ${it.badge}` : `CARRYING ${it.n}`}${key ? ` · QUICK KEY [${key}]` : ''}`;
    this.dText.textContent = it.def.text;
    this.useBtn.textContent = it.def.useLabel ? `▶ ${it.def.useLabel}  [ENTER]` : it.def.action === 'throwFlare' || it.def.action === 'throwLure' ? '▶ THROW  [ENTER]' : '▶ USE  [ENTER]';
    this.useBtn.classList.remove('hidden');
  }

  /** @param {number} i */
  select(i) {
    if (i < 0 || i >= this._items.length || i === this.sel) return;
    this.sel = i;
    this.deps.ui.hover();
    for (const [j, s] of [...this.grid.children].entries()) s.classList.toggle('sel', j === i);
    this._detail();
  }

  /** Arrow keys: move the selection on the grid. @param {number} dx @param {number} dy */
  move(dx, dy) {
    const n = this._items.length;
    if (!n) return;
    let i = this.sel + dx + dy * COLS;
    if (dy && (i < 0 || i >= n)) return;
    i = (i + n) % n;
    this.select(i);
  }

  useSelected() {
    const it = this._items[this.sel];
    if (!it) return;
    this.deps.ui.click();
    this.deps.onUse(it.id);
  }
}
