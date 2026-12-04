import { el, formatTime } from './dom.js';

/**
 * End of a run: "YOU WERE FOUND" or "YOU NO-CLIPPED OUT", with time, distance, pages and
 * personal bests.
 */
export class EndScreen {
  /**
   * @param {{
   *   root: HTMLElement,
   *   onRetry: () => void,
   *   onNewSeed: () => void,
   *   onMenu: () => void,
   *   ui: { hover: () => void, click: () => void },
   * }} deps
   */
  constructor(deps) {
    this.deps = deps;
    this.title = el('h1.end-title');
    this.sub = el('div.end-sub');
    this.stats = el('div.end-stats');
    this.epilogue = el('div.end-epilogue');
    const btn = (label, fn) => el('button.menu-btn', { text: label, onMouseenter: () => deps.ui.hover(), onClick: () => { deps.ui.click(); fn(); } });
    this.root = el('div.overlay.hidden', {}, [
      el('div.end-box', {}, [
        this.title,
        this.sub,
        this.epilogue,
        this.stats,
        el('div.end-actions', {}, [btn('TRY AGAIN', deps.onRetry), btn('NEW SEED', deps.onNewSeed), btn('MAIN MENU', deps.onMenu)]),
      ]),
    ]);
    deps.root.appendChild(this.root);
  }

  /**
   * @param {{
   *   won: boolean, time: number, distance: number, pages: number, seed: string,
   *   records: import('../core/SaveSystem.js').Records, newBestEscape: boolean, newLongestSurvival: boolean,
   *   admin?: boolean, ending?: string, epilogue?: { title: string, sub: string, lines: string[] },
   * }} r
   */
  show(r) {
    const out = r.won && r.ending === 'outside' && r.epilogue;
    this.title.textContent = out ? r.epilogue.title : r.won ? 'YOU NO-CLIPPED OUT' : 'YOU WERE FOUND';
    this.title.className = `end-title ${r.won ? 'won' : 'dead'}`;
    this.sub.textContent = out ? r.epilogue.sub : r.won ? 'the hum stopped. somewhere, a fridge.' : `tape ends · seed ${r.seed}`;
    if (r.admin) this.sub.textContent += ' · admin run, not recorded';
    this.epilogue.replaceChildren(...(out ? r.epilogue.lines.map((l) => el('p', { text: l })) : []));
    const row = (k, v, best = false) => [el('span.k', { text: k }), el(`span${best ? '.best' : ''}`, { text: v })];
    this.stats.replaceChildren(
      ...row(r.won ? 'TIME TO ESCAPE' : 'TIME SURVIVED', formatTime(r.time), r.won ? r.newBestEscape : r.newLongestSurvival),
      ...row('DISTANCE WALKED', `${Math.round(r.distance)} m`),
      ...row('PAGES FOUND', `${r.pages} / 5`),
      ...row('BEST ESCAPE', r.records.bestEscape === null ? '--:--' : formatTime(r.records.bestEscape)),
      ...(r.records.outside ? row('WALKED OUT', `${r.records.outside}×`) : []),
      ...row('LONGEST SURVIVAL', formatTime(r.records.longestSurvival)),
      ...row('SEED', r.seed),
    );
    this.root.classList.remove('hidden');
  }

  hide() {
    this.root.classList.add('hidden');
  }
}
