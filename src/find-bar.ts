// Find and replace: the bar at the paper's top right, and the page's side
// of it (Taylor, 2026-12-18: "we need a find and replace."; the form he
// approved is in Graphite, 2026-12-220).
//
// One bar for both views. It talks to a Finder: the page's (here, over
// find.ts) or the source view's (source-editor.ts, over CodeMirror's
// search). ⌘F opens it with the selection as the query, ⌘G and ⇧⌘G step,
// Escape closes. The replace row is behind the chevron and stays as it
// was left; it has no key of its own (⌘⌥F is the footnote's, ⇧⌘F the
// source view's focus mode).
//
// On the page a match is PAINT only: ranges in two CSS highlights
// (`::highlight()`, as the code colors are), no element and no decoration,
// so no line or page moves while the bar is open. The match in hand is
// also the editor's selection, so closing the bar leaves the caret on it.
import { Plugin, TextSelection } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { type Match, findMatches, matchFrom, replaceEvery, replaceOne } from './find';
import './find-bar.css';

/** What the bar needs of an editor. */
export interface Finder {
  /** Search for `query`; the first match at or after the caret is taken
   *  in hand. */
  search(query: string, matchCase: boolean): void;
  /** How many matches, and which one is in hand (1-based; 0 when the
   *  selection is not on one). */
  count(): { total: number; current: number };
  step(dir: 1 | -1): void;
  /** Replace the match in hand and take the next. */
  replace(text: string): void;
  /** Replace every match, as one undo step. */
  replaceAll(text: string): void;
  selectionText(): string;
  /** The matches or the selection changed under the bar. */
  watch(changed: (() => void) | null): void;
  /** The search is over: no highlights. */
  clear(): void;
  focus(): void;
}

const ALL = 'plass-find';
const HAND = 'plass-find-hand';
const canPaint = () => typeof CSS !== 'undefined' && 'highlights' in CSS && typeof Highlight !== 'undefined';
/** Past this many, a match is still found and replaced, not painted. */
const PAINT_LIMIT = 4000;

/** The page's Finder. */
class PageFinder implements Finder {
  private query = '';
  private matchCase = false;
  private matches: Match[] = [];
  private changed: (() => void) | null = null;
  private frame = 0;

  constructor(
    private view: EditorView,
    private scroller: HTMLElement,
  ) {}

  private get searching() {
    return this.query !== '';
  }

  private hand(): number {
    const { from, to } = this.view.state.selection;
    return this.matches.findIndex((m) => m.from === from && m.to === to);
  }

  private collect() {
    this.matches = this.searching ? findMatches(this.view.state.doc, this.query, { matchCase: this.matchCase }) : [];
  }

  /** Take match `k` in hand: the selection, and into view. */
  private take(k: number) {
    const m = this.matches[k];
    if (!m) return;
    const { state } = this.view;
    this.view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, m.from, m.to)));
    this.reveal(m);
  }

  /** The panel scrolled so the match shows, a third of the way down, when
   *  it is outside the panel or under the bar. */
  private reveal(m: Match) {
    let rect: { top: number; bottom: number };
    try {
      rect = this.view.coordsAtPos(m.from);
    } catch {
      return;
    }
    const box = this.scroller.getBoundingClientRect();
    if (rect.top < box.top + 64 || rect.bottom > box.bottom - 24) {
      this.scroller.scrollTop += rect.top - (box.top + box.height / 3);
    }
  }

  private paint() {
    if (!canPaint()) return;
    const all = new Highlight();
    const hand = new Highlight();
    const k = this.hand();
    const count = Math.min(this.matches.length, PAINT_LIMIT);
    for (let i = 0; i < count; i++) {
      const m = this.matches[i];
      try {
        const start = this.view.domAtPos(m.from, 1);
        const end = this.view.domAtPos(m.to, -1);
        const range = document.createRange();
        range.setStart(start.node, start.offset);
        range.setEnd(end.node, end.offset);
        (i === k ? hand : all).add(range);
      } catch {
        // A position the page has no DOM for yet: painted next pass.
      }
    }
    hand.priority = 1;
    CSS.highlights.set(ALL, all);
    CSS.highlights.set(HAND, hand);
  }

  /** The editor updated (findPlugin): the matches follow the document,
   *  the paint follows the DOM, now and once the pass has drawn. */
  pageUpdated(docChanged: boolean) {
    if (!this.searching) return;
    if (docChanged) this.collect();
    this.paint();
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(() => this.searching && this.paint());
    this.changed?.();
  }

  search(query: string, matchCase: boolean) {
    this.query = query;
    this.matchCase = matchCase;
    this.collect();
    const k = matchFrom(this.matches, this.view.state.selection.from, 1);
    if (k >= 0) this.take(k);
    this.paint();
    this.changed?.();
  }

  count() {
    return { total: this.matches.length, current: this.hand() + 1 };
  }

  step(dir: 1 | -1) {
    const { from, to } = this.view.state.selection;
    const k = matchFrom(this.matches, dir === 1 ? (this.hand() >= 0 ? to : from) : from, dir);
    if (k >= 0) this.take(k);
  }

  replace(text: string) {
    const k = this.hand();
    if (k < 0) return this.step(1);
    const { state } = this.view;
    const tr = replaceOne(state, this.matches[k], text);
    // The caret after the replacement, so the step is to the match after
    // it and never into the text just written.
    const end = tr.mapping.map(this.matches[k].to, 1);
    this.view.dispatch(tr.setSelection(TextSelection.create(tr.doc, end)));
    const next = matchFrom(this.matches, this.view.state.selection.from, 1);
    if (next >= 0) this.take(next);
  }

  replaceAll(text: string) {
    if (!this.matches.length) return;
    this.view.dispatch(replaceEvery(this.view.state, this.matches, text).scrollIntoView());
  }

  selectionText() {
    const { from, to } = this.view.state.selection;
    return this.view.state.doc.textBetween(from, to, '\n');
  }

  watch(changed: (() => void) | null) {
    this.changed = changed;
  }

  clear() {
    this.query = '';
    this.matches = [];
    cancelAnimationFrame(this.frame);
    if (canPaint()) {
      CSS.highlights.delete(ALL);
      CSS.highlights.delete(HAND);
    }
  }

  focus() {
    this.view.focus();
  }
}

/** The page finder the plugin reports to, once the bar is mounted. */
let page: PageFinder | null = null;

/** Tells the bar's page finder the editor updated. */
export function findPlugin(): Plugin {
  return new Plugin({
    view: () => ({
      update: (view, prev) => page?.pageUpdated(view.state.doc !== prev.doc),
    }),
  });
}

const ICON = {
  chevron: '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M6 3.5 10.5 8 6 12.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  up: '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M3.5 10 8 5.5 12.5 10" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  down: '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M3.5 6 8 10.5 12.5 6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  close: '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
};

export interface FindBarHooks {
  view: EditorView;
  /** The panel that scrolls the paper. */
  scroller: HTMLElement;
  /** The source view's finder while the source view is open. */
  source: () => Finder | null;
}

export interface FindBar {
  open(): void;
  close(): void;
  /** The page gave way to the source view, or the reverse. */
  modeChanged(): void;
}

export function mountFindBar(hooks: FindBarHooks): FindBar {
  page = new PageFinder(hooks.view, hooks.scroller);
  const pageFinder = page;
  const finder = (): Finder => hooks.source() ?? pageFinder;
  const mac = /Mac|iPhone|iPad/.test(navigator.platform);
  const mod = mac ? '⌘' : 'Ctrl+';
  const shift = mac ? '⇧' : 'Shift+';

  const bar = document.createElement('div');
  bar.id = 'find';
  bar.setAttribute('role', 'search');
  bar.hidden = true;
  const button = (cls: string, html: string, title: string, run: () => void) => {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = `find-btn ${cls}`;
    el.innerHTML = html;
    el.title = title;
    el.setAttribute('aria-label', title);
    // Tab moves between the two fields; a press keeps the field's focus.
    el.tabIndex = -1;
    el.addEventListener('mousedown', (e) => e.preventDefault());
    el.addEventListener('click', run);
    return el;
  };
  const field = (cls: string, label: string) => {
    const el = document.createElement('input');
    el.type = 'text';
    el.className = `find-field ${cls}`;
    el.placeholder = label;
    el.setAttribute('aria-label', label);
    el.spellcheck = false;
    el.autocomplete = 'off';
    return el;
  };

  const toggle = button('find-toggle', ICON.chevron, 'Replace', () => showReplace(replaceRow.hidden));
  const query = field('find-query', 'Find');
  const count = document.createElement('span');
  count.className = 'find-count';
  count.setAttribute('aria-live', 'polite');
  const caseBtn = button('find-case', 'Aa', 'Match case', () => {
    matchCase = !matchCase;
    caseBtn.setAttribute('aria-pressed', String(matchCase));
    run();
  });
  caseBtn.setAttribute('aria-pressed', 'false');
  const prev = button('find-prev', ICON.up, `Previous (${shift}${mod}G)`, () => step(-1));
  const next = button('find-next', ICON.down, `Next (${mod}G)`, () => step(1));
  const close = button('find-close', ICON.close, 'Close (Esc)', () => api.close());
  const replacement = field('find-replacement', 'Replace');
  const one = button('find-one', 'Replace', 'Replace this match (Enter)', () => finder().replace(replacement.value));
  const every = button('find-every', 'All', `Replace all (${mod}Enter)`, () => finder().replaceAll(replacement.value));

  const findRow = document.createElement('div');
  findRow.className = 'find-row';
  findRow.append(query, count, caseBtn, prev, next, close);
  const replaceRow = document.createElement('div');
  replaceRow.className = 'find-row find-replace';
  replaceRow.hidden = true;
  replaceRow.append(replacement, one, every);
  const rows = document.createElement('div');
  rows.className = 'find-rows';
  rows.append(findRow, replaceRow);
  bar.append(toggle, rows);
  document.body.appendChild(bar);

  let matchCase = false;
  const isOpen = () => !bar.hidden;

  const label = () => {
    const { total, current } = finder().count();
    const none = query.value !== '' && total === 0;
    count.textContent = query.value === '' ? '' : none ? 'No results' : current ? `${current} of ${total}` : String(total);
    bar.classList.toggle('find-none', none);
    for (const el of [prev, next, one, every]) el.disabled = total === 0;
  };
  const run = () => {
    finder().search(query.value, matchCase);
    label();
  };
  const step = (dir: 1 | -1) => {
    if (!isOpen() || query.value === '') return api.open();
    finder().step(dir);
    label();
  };
  const showReplace = (on: boolean) => {
    replaceRow.hidden = !on;
    toggle.setAttribute('aria-expanded', String(on));
    if (!on && document.activeElement === replacement) query.focus();
  };

  const api: FindBar = {
    open() {
      const picked = finder().selectionText();
      bar.hidden = false;
      if (picked && picked.length <= 200 && !picked.includes('\n')) query.value = picked;
      finder().watch(label);
      run();
      query.focus();
      query.select();
    },
    close() {
      if (!isOpen()) return;
      bar.hidden = true;
      const f = finder();
      f.watch(null);
      f.clear();
      pageFinder.clear();
      f.focus();
    },
    modeChanged() {
      if (!isOpen()) return;
      // The view that gave way keeps nothing; the one that took over
      // searches for what the bar holds.
      pageFinder.watch(null);
      pageFinder.clear();
      finder().watch(label);
      run();
    },
  };

  query.addEventListener('input', run);
  bar.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      api.close();
    } else if (e.key === 'Enter' && !e.isComposing) {
      e.preventDefault();
      if (e.target === replacement) {
        if (mac ? e.metaKey : e.ctrlKey) finder().replaceAll(replacement.value);
        else finder().replace(replacement.value);
        label();
      } else step(e.shiftKey ? -1 : 1);
    }
  });

  // ⌘F, ⌘G and ⇧⌘G, from either editor or the bar. Capture phase,
  // stopped here: neither editor nor the browser's own find sees them.
  // ⌘⌥F (the footnote) and ⇧⌘F (the source view's focus mode) are left
  // alone.
  window.addEventListener(
    'keydown',
    (e) => {
      if (!(mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey) || e.altKey) return;
      const key = e.key.toLowerCase();
      if (key !== 'g' && (key !== 'f' || e.shiftKey)) return;
      if (document.documentElement.classList.contains('history-inline')) return;
      e.preventDefault();
      e.stopPropagation();
      if (key === 'f') api.open();
      else step(e.shiftKey ? -1 : 1);
    },
    { capture: true },
  );

  return api;
}
