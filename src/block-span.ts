// A selection that crosses a table's or a grid's edge takes the whole
// block. Taylor, 2026-11-30: "it's hard to select tables and grids to copy
// then paste them ... there doesn't seem to be a place to start the
// selection from."
//
// A text selection with one end in a table or grid and the other outside
// it used to go nowhere: Shift-↓ from the line above a table put the head
// at the start of the first cell, which prosemirror-tables reads as a
// triple click's overshoot (`isTextSelectionAcrossCells`) and collapses to
// the paragraph it began in, so the selection never moved; a drag from the
// text into a table did the same. Here such a selection is made whole: the
// end inside the block goes to the block's far text end (the last cell's
// last text for a selection running down, the first cell's first text for
// one running up), so the block is all in it and copies as a block. The
// outermost block the other end is outside of is the one taken: from
// above a grid into a table in one of its cells, the grid.
//
// The keys step over the block the same way: Shift with an arrow away from
// the anchor at the block's far end goes on into the text after it, and
// one toward the anchor lets the whole block go (the head to the text
// before it). A head that comes back into a block from beyond it (Shift-↑
// from the line below) stops at the block's far end, the block still held.
//
// prosemirror-tables' selection normalizer is kept off a selection that
// crosses a block's edge (`tableEditingKeepingSpans`): it would collapse
// one whose far end is at the start of its text (an empty last cell, an
// anchor at the head of the line below). Its table repairs still run.
// Model only: nothing here reads geometry or writes style.

import type { Node as PMNode, ResolvedPos } from 'prosemirror-model';
import { Plugin, Selection, TextSelection, type EditorState } from 'prosemirror-state';
import { fixTables, tableEditing } from 'prosemirror-tables';
import { schema } from './schema';

const isBlock = (node: PMNode) => node.type.spec.tableRole === 'table' || node.type === schema.nodes.grid;

interface Span {
  from: number;
  to: number;
}

/** The outermost table or grid that holds `$inside` and not `other`. */
function blockAround($inside: ResolvedPos, other: number): Span | null {
  for (let depth = 1; depth <= $inside.depth; depth++) {
    if (!isBlock($inside.node(depth))) continue;
    const from = $inside.before(depth);
    const to = $inside.after(depth);
    if (other <= from || other >= to) return { from, to };
  }
  return null;
}

/** The first (`dir` 1) or last (-1) text position inside a block. */
function textEdge(doc: PMNode, block: Span, dir: 1 | -1): number | null {
  const found = Selection.findFrom(doc.resolve(dir > 0 ? block.from + 1 : block.to - 1), dir, true);
  return found && found.head > block.from && found.head < block.to ? found.head : null;
}

/** The nearest text position outside a block, after (`dir` 1) or before it. */
function textBeyond(doc: PMNode, block: Span, dir: 1 | -1): number | null {
  return Selection.findFrom(doc.resolve(dir > 0 ? block.to : block.from), dir, true)?.head ?? null;
}

/** Whether a text selection has one end in a table or grid the other end
 *  is outside of. */
export function crossesBlockEdge(selection: Selection): boolean {
  if (!(selection instanceof TextSelection) || selection.empty) return false;
  return !!(blockAround(selection.$head, selection.anchor) || blockAround(selection.$anchor, selection.head));
}

/** The selection made whole, or null when it is whole (or cannot be). */
function whole(state: EditorState): Selection | null {
  const selection = state.selection;
  if (!(selection instanceof TextSelection) || selection.empty) return null;
  const { doc } = state;
  const down = selection.head > selection.anchor;
  let { anchor, head } = selection;
  const anchorBlock = blockAround(selection.$anchor, head);
  if (anchorBlock) anchor = textEdge(doc, anchorBlock, down ? 1 : -1) ?? anchor;
  const headBlock = blockAround(selection.$head, anchor);
  if (headBlock) head = textEdge(doc, headBlock, down ? -1 : 1) ?? head;
  if (anchor === selection.anchor && head === selection.head) return null;
  return TextSelection.create(doc, anchor, head);
}

const SHIFT_ARROWS: Record<string, 1 | -1> = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };

/** The plugin: before the table and grid plugins, whose Shift-arrows would
 *  turn a selection that holds a whole block into a cell selection. */
export function blockSpan(): Plugin {
  return new Plugin({
    appendTransaction(trs, _old, state) {
      if (!trs.some((tr) => tr.selectionSet)) return null;
      const made = whole(state);
      return made ? state.tr.setSelection(made) : null;
    },
    props: {
      handleKeyDown(view, event) {
        const move = SHIFT_ARROWS[event.key];
        if (!move || !event.shiftKey || event.metaKey || event.ctrlKey || event.altKey) return false;
        const { state } = view;
        const selection = state.selection;
        if (!(selection instanceof TextSelection) || selection.empty) return false;
        const block = blockAround(selection.$head, selection.anchor);
        if (!block) return false;
        const dir = selection.head > selection.anchor ? 1 : -1;
        // Toward the anchor: the block goes, the head to the text before
        // it. Away from it: on into the text after the block, and for ↓ / ↑
        // one line into it, as the key moves anywhere else (the browser's
        // own line step, which ProseMirror then reads).
        const away = move === dir;
        const target = textBeyond(state.doc, block, away ? dir : dir > 0 ? -1 : 1);
        if (target === null || target === selection.head) return true;
        view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, selection.anchor, target)).scrollIntoView());
        if (away && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
          view.dom.ownerDocument.getSelection()?.modify('extend', dir > 0 ? 'forward' : 'backward', 'line');
        }
        return true;
      },
    },
  });
}

/** prosemirror-tables' editing plugin, its selection normalizer kept off a
 *  selection that crosses a block's edge. Escape selects a table as a
 *  block (block-keys.ts), outlined, with its pill: the library's default
 *  turns that into a cell selection. */
export function tableEditingKeepingSpans(): Plugin {
  const plugin = tableEditing({ allowTableNodeSelection: true });
  const normalize = plugin.spec.appendTransaction!;
  plugin.spec.appendTransaction = function (trs, old, state) {
    if (crossesBlockEdge(state.selection)) return fixTables(state, old);
    return normalize.call(this, trs, old, state);
  };
  return plugin;
}
