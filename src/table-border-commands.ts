// The cell panel's Border row (block-chrome.ts): borders set on the
// selected cells, as a spreadsheet sets them. All boxes every selected
// cell; Outside draws the selection's outline; Top, Bottom, Left and Right
// turn that edge of the selection on, or off when it is all on already;
// None takes every line in and round the selection away.
//
// A line between two cells can be either cell's (the upper cell's bottom
// or the lower cell's top, table-borders.ts). An edge turned on goes on
// the selected cell's side; turned off, both sides lose it, so it is
// really gone.
//
// The tiles draw at the Weight row's weight, light or heavy: an edge
// already drawn at the other weight changes to it, on every cell that
// names it, so the two sides of an edge never disagree. A side tile turns
// its edge off only when it is all drawn at that weight already.

import type { Command, EditorState } from 'prosemirror-state';
import { isInTable, selectedRect, type TableRect } from 'prosemirror-tables';
import { BORDER_SIDES, borderValue, borderWeights, type BorderSide, type BorderWeight } from './table-borders';

export type BorderAction = 'all' | 'outside' | 'none' | BorderSide;

interface Edits {
  rect: TableRect;
  /** Cell offset (from tableStart) → its sides, as edited so far. */
  sides: Map<number, Set<BorderSide>>;
  /** Cell offset → which of its sides are heavy, as edited so far. */
  heavy: Map<number, Set<BorderSide>>;
}

function begin(state: EditorState): Edits | null {
  if (!isInTable(state)) return null;
  try {
    const rect = selectedRect(state);
    if (rect.table.attrs.style === 'grid') return null;
    return { rect, sides: new Map(), heavy: new Map() };
  } catch {
    return null;
  }
}

/** A cell's drawn sides and, of them, the heavy ones. */
function load(e: Edits, offset: number): void {
  if (e.sides.has(offset)) return;
  const attrs = e.rect.table.nodeAt(offset)?.attrs ?? {};
  const weights = borderWeights(String(attrs.border ?? ''), String(attrs.borderHeavy ?? ''));
  e.sides.set(offset, new Set(weights.keys()));
  e.heavy.set(offset, new Set(BORDER_SIDES.filter((s) => weights.get(s) === 'heavy')));
}

function sidesOf(e: Edits, offset: number): Set<BorderSide> {
  load(e, offset);
  return e.sides.get(offset)!;
}

function heavyOf(e: Edits, offset: number): Set<BorderSide> {
  load(e, offset);
  return e.heavy.get(offset)!;
}

/** The cell at grid position (row, col), with its own rectangle. */
function cellAt(e: Edits, row: number, col: number) {
  const { map } = e.rect;
  if (row < 0 || col < 0 || row >= map.height || col >= map.width) return null;
  const offset = map.map[row * map.width + col];
  return { offset, box: map.findCell(offset) };
}

/** The two cells either side of one edge segment: horizontal at row
 *  boundary `y` over column `c`, or vertical at column boundary `x` beside
 *  row `r`. Each only when its own edge lies on the boundary. */
function sidesAt(e: Edits, axis: 'h' | 'v', line: number, at: number) {
  if (axis === 'h') {
    const before = cellAt(e, line - 1, at);
    const after = cellAt(e, line, at);
    return {
      before: before && before.box.bottom === line ? { offset: before.offset, side: 'bottom' as const } : null,
      after: after && after.box.top === line ? { offset: after.offset, side: 'top' as const } : null,
    };
  }
  const before = cellAt(e, at, line - 1);
  const after = cellAt(e, at, line);
  return {
    before: before && before.box.right === line ? { offset: before.offset, side: 'right' as const } : null,
    after: after && after.box.left === line ? { offset: after.offset, side: 'left' as const } : null,
  };
}

function edgeOn(e: Edits, axis: 'h' | 'v', line: number, at: number): boolean {
  const { before, after } = sidesAt(e, axis, line, at);
  return Boolean((before && sidesOf(e, before.offset).has(before.side)) || (after && sidesOf(e, after.offset).has(after.side)));
}

/** The weight one edge segment is drawn at, the heavier of its two
 *  sides'; null when neither cell draws it. */
function edgeWeight(e: Edits, axis: 'h' | 'v', line: number, at: number): BorderWeight | null {
  const { before, after } = sidesAt(e, axis, line, at);
  const named = [before, after].filter((s) => s && sidesOf(e, s.offset).has(s.side));
  if (!named.length) return null;
  return named.some((s) => heavyOf(e, s!.offset).has(s!.side)) ? 'heavy' : 'light';
}

/** Turn one edge segment on at `weight` (on the `prefer` side's cell, when
 *  neither draws it yet; at that weight on every cell that does) or off
 *  (on both). */
function setEdge(e: Edits, axis: 'h' | 'v', line: number, at: number, on: boolean, prefer: 'before' | 'after', weight: BorderWeight = 'light') {
  const { before, after } = sidesAt(e, axis, line, at);
  if (on) {
    if (!edgeOn(e, axis, line, at)) {
      const target = (prefer === 'before' ? before : after) ?? before ?? after;
      if (target) sidesOf(e, target.offset).add(target.side);
    }
    for (const s of [before, after]) {
      if (!s || !sidesOf(e, s.offset).has(s.side)) continue;
      if (weight === 'heavy') heavyOf(e, s.offset).add(s.side);
      else heavyOf(e, s.offset).delete(s.side);
    }
    return;
  }
  for (const s of [before, after]) {
    if (!s) continue;
    sidesOf(e, s.offset).delete(s.side);
    heavyOf(e, s.offset).delete(s.side);
  }
}

/** The segments of one edge of the selection. */
function selectionEdge(rect: TableRect, side: BorderSide): Array<{ axis: 'h' | 'v'; line: number; at: number; prefer: 'before' | 'after' }> {
  const out: Array<{ axis: 'h' | 'v'; line: number; at: number; prefer: 'before' | 'after' }> = [];
  if (side === 'top' || side === 'bottom') {
    const line = side === 'top' ? rect.top : rect.bottom;
    for (let c = rect.left; c < rect.right; c++) out.push({ axis: 'h', line, at: c, prefer: side === 'top' ? 'after' : 'before' });
  } else {
    const line = side === 'left' ? rect.left : rect.right;
    for (let r = rect.top; r < rect.bottom; r++) out.push({ axis: 'v', line, at: r, prefer: side === 'left' ? 'after' : 'before' });
  }
  return out;
}

/** The selected cells' offsets (each once, however many positions). */
function selectedCells(rect: TableRect): number[] {
  const cells = new Set<number>();
  for (let r = rect.top; r < rect.bottom; r++) {
    for (let c = rect.left; c < rect.right; c++) cells.add(rect.map.map[r * rect.map.width + c]);
  }
  return [...cells];
}

function apply(e: Edits, state: EditorState, dispatch: Parameters<Command>[1]): boolean {
  if (!dispatch) return true;
  const tr = state.tr;
  for (const [offset, set] of e.sides) {
    const cell = e.rect.table.nodeAt(offset);
    if (!cell) continue;
    const border = borderValue(set);
    const borderHeavy = borderValue(heavyOf(e, offset));
    if (border !== (cell.attrs.border || '') || borderHeavy !== (cell.attrs.borderHeavy || '')) {
      tr.setNodeMarkup(e.rect.tableStart + offset, undefined, { ...cell.attrs, border, borderHeavy });
    }
  }
  if (tr.docChanged) dispatch(tr);
  return true;
}

/** Every edge segment in and round the selection. */
function eachEdge(rect: TableRect, f: (axis: 'h' | 'v', line: number, at: number) => void): void {
  for (let y = rect.top; y <= rect.bottom; y++) for (let c = rect.left; c < rect.right; c++) f('h', y, c);
  for (let x = rect.left; x <= rect.right; x++) for (let r = rect.top; r < rect.bottom; r++) f('v', x, r);
}

/** The Border row's command for `action`, drawing at `weight`. False
 *  (disabled) outside a table and in a grid table, whose strokes box every
 *  cell already. */
export function setCellBorders(action: BorderAction, weight: BorderWeight = 'light'): Command {
  return (state, dispatch) => {
    const e = begin(state);
    if (!e) return false;
    const { rect } = e;
    if (action === 'all') {
      for (const offset of selectedCells(rect)) {
        const set = sidesOf(e, offset);
        BORDER_SIDES.forEach((s) => set.add(s));
      }
      // Every edge is drawn now: each at the weight, on both its sides.
      eachEdge(rect, (axis, line, at) => setEdge(e, axis, line, at, true, 'after', weight));
    } else if (action === 'none') {
      eachEdge(rect, (axis, line, at) => setEdge(e, axis, line, at, false, 'after'));
    } else if (action === 'outside') {
      for (const side of BORDER_SIDES) {
        for (const s of selectionEdge(rect, side)) setEdge(e, s.axis, s.line, s.at, true, s.prefer, weight);
      }
    } else {
      const segments = selectionEdge(rect, action);
      const on = !segments.every((s) => edgeWeight(e, s.axis, s.line, s.at) === weight);
      for (const s of segments) setEdge(e, s.axis, s.line, s.at, on, s.prefer, weight);
    }
    return apply(e, state, dispatch);
  };
}

/** Whether the selection's `side` edge is drawn all along it (a side
 *  tile's checked state); null outside a table or in a grid table. */
export function selectionEdgeOn(state: EditorState, side: BorderSide): boolean | null {
  const e = begin(state);
  if (!e) return null;
  return selectionEdge(e.rect, side).every((s) => edgeOn(e, s.axis, s.line, s.at));
}

/** Whether no line is drawn in or round the selection (None's checked
 *  state). */
export function selectionUnbordered(state: EditorState): boolean | null {
  const e = begin(state);
  if (!e) return null;
  const { rect } = e;
  let none = true;
  eachEdge(rect, (axis, line, at) => {
    if (edgeOn(e, axis, line, at)) none = false;
  });
  return none;
}

/** Whether every selected cell is boxed (All's checked state). */
export function selectionAllBordered(state: EditorState): boolean | null {
  const e = begin(state);
  if (!e) return null;
  return selectedCells(e.rect).every((offset) => sidesOf(e, offset).size === 4);
}
