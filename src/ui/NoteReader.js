import { el } from './dom.js';

/**
 * Full-screen reader for a log page: handwritten text on aged paper (pure CSS). The game is
 * paused while it's open; E, Esc or a click puts it away.
 */
export class NoteReader {
  /**
   * @param {{ root: HTMLElement, onClose: () => void }} deps
   */
  constructor(deps) {
    this.deps = deps;
    this.title = el('h2');
    this.body = el('p');
    this.hint = el('p.hint');
    this.root = el('div.reader.hidden', { onClick: () => this.close() }, [
      el('div.paper', {}, [this.title, this.body, this.hint]),
      el('div.reader-close', { text: '[E] / CLICK TO PUT IT AWAY' }),
    ]);
    deps.root.appendChild(this.root);
    this.open = false;
  }

  /**
   * @param {{ title: string, text: string, hint: string, count?: number, tape?: boolean }} note
   *   (a page has a count; a tape or a scientist's notes don't)
   */
  show(note) {
    this.title.textContent = note.count !== undefined ? `${note.title} · ${note.count}/5` : note.title;
    this.root.classList.toggle('tape', !!note.tape);
    this.body.textContent = note.text;
    this.hint.textContent = note.hint;
    this.root.classList.remove('hidden');
    this.open = true;
  }

  close() {
    if (!this.open) return;
    this.open = false;
    this.root.classList.add('hidden');
    this.deps.onClose();
  }
}
