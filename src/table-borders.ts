// Cell borders (Taylor, 2026-10-21): lines on chosen sides of chosen
// cells, so a game's payoff matrix, lines round the four payoffs and none
// round the names and labels, is a native table. A border adds lines; the
// table's style keeps its own (a `plain` table has none, so its borders
// are all the lines it has).
//
// Two weights (Taylor, 2026-12-05), the row rules' (table-rules.ts): light
// (0.05em) and heavy (0.08em), a side at a time, so a schedule's Parts are
// set apart by heavier lines than the weeks inside them. A cell's `border`
// names the sides drawn and its `borderHeavy` which of those are heavy.
// Typst's `table.cell(stroke: (top: 0.05em, right: 0.08em, …))`, the sides
// drawn and no others, so the sides a cell leaves out keep the table's
// stroke.
//
// A shared edge. Typst draws a cell's stroke on an edge it shares even
// when the neighbour names none, and where both name one the right (lower)
// cell's wins. The rule here is that the heavier line wins, whichever cell
// names it: the page gets that for nothing (each cell's line is centred on
// the boundary, so the heavy one covers the light), and the exporter gets
// it by leaving a light top or left out where the cell across names that
// edge heavy (`yieldedSides`), so the heavy stroke is the one Typst draws.
// The cell panel never makes such an edge: setting an edge's weight sets
// it on every cell that names the edge (table-border-commands.ts).
//
// A `grid` table strokes every edge at 1pt, which wins on the edges whose
// priority cell is its own, so borders mean nothing there: the exporter
// writes none for a grid table, the page draws none, and the cell panel
// says why (the attributes are kept, for a style change back). Paint only,
// as every rule: nothing in the layout moves.

import type { Node as PMNode } from 'prosemirror-model';
import type { TableMap } from 'prosemirror-tables';

export type BorderSide = 'top' | 'right' | 'bottom' | 'left';

export const BORDER_SIDES: readonly BorderSide[] = ['top', 'right', 'bottom', 'left'];

export type BorderWeight = 'light' | 'heavy';

/** The stroke of a border: the light and the heavy rule's weights. */
export const BORDER_STROKE: Record<BorderWeight, string> = { light: '0.05em', heavy: '0.08em' };

/** The sides a cell's `border` attribute names: '' none, 'all' every
 *  side, else sides in any order joined by spaces or `+`. Null when a
 *  word is not a side. */
export function borderSides(value: string): Set<BorderSide> | null {
  const words = value.trim().split(/[\s+]+/).filter(Boolean);
  const sides = new Set<BorderSide>();
  for (const word of words) {
    if (word === 'all') BORDER_SIDES.forEach((s) => sides.add(s));
    else if ((BORDER_SIDES as readonly string[]).includes(word)) sides.add(word as BorderSide);
    else return null;
  }
  return sides;
}

/** The attribute value for `sides`: '' for none, 'all' for four, else the
 *  sides in top-right-bottom-left order, joined by spaces. */
export function borderValue(sides: Iterable<BorderSide>): string {
  const set = new Set(sides);
  if (set.size === 4) return 'all';
  return BORDER_SIDES.filter((s) => set.has(s)).join(' ');
}

/** A cell attribute value made canonical; '' for anything unreadable. */
export function normalizeBorder(value: unknown): string {
  if (typeof value !== 'string') return '';
  const sides = borderSides(value);
  return sides ? borderValue(sides) : '';
}

/** The Markdown word for a border value: `all`, or sides joined by `+`. */
export const borderMd = (value: string) => value.split(' ').join('+');

/** The weight of each side a cell draws: the sides `border` names, and
 *  the sides `heavy` names (drawn whether or not `border` repeats them). */
export function borderWeights(border: string, heavy: string = ''): Map<BorderSide, BorderWeight> {
  const drawn = borderSides(border) ?? new Set<BorderSide>();
  const heavySides = borderSides(heavy) ?? new Set<BorderSide>();
  const out = new Map<BorderSide, BorderWeight>();
  for (const side of BORDER_SIDES) {
    if (heavySides.has(side)) out.set(side, 'heavy');
    else if (drawn.has(side)) out.set(side, 'light');
  }
  return out;
}

/** The `stroke:` argument a bordered cell exports, in `color`; the sides
 *  `heavy` names at the heavy weight. */
export function borderStrokeArg(value: string, color: string = '', heavy: string = ''): string {
  const weights = borderWeights(value, heavy);
  if (!weights.size) return '';
  const stroke = (weight: BorderWeight) => coloredStroke(BORDER_STROKE[weight], color);
  const first = weights.get('top');
  if (weights.size === 4 && first && [...weights.values()].every((w) => w === first)) return `stroke: ${stroke(first)}`;
  return `stroke: (${BORDER_SIDES.filter((s) => weights.has(s)).map((s) => `${s}: ${stroke(weights.get(s)!)}`).join(', ')})`;
}

const weightOfStroke = (stroke: string): BorderWeight | null =>
  stroke === BORDER_STROKE.light ? 'light' : stroke === BORDER_STROKE.heavy ? 'heavy' : null;

/** The border value, its heavy sides and its colour a `stroke:`
 *  argument's expression denotes, if the exporter could have written it
 *  (one colour for every side); null for any other stroke. */
export function borderFromStroke(expr: string): { border: string; heavy: string; color: LineColor } | null {
  const e = expr.trim();
  const whole = parseColoredStroke(e);
  if (whole) {
    const weight = weightOfStroke(whole.weight);
    return weight ? { border: 'all', heavy: weight === 'heavy' ? 'all' : '', color: whole.color } : null;
  }
  const m = /^\(([\s\S]*)\)$/.exec(e);
  if (!m) return null;
  const sides = new Set<BorderSide>();
  const heavy = new Set<BorderSide>();
  let color: LineColor | null = null;
  for (const part of splitTop(m[1])) {
    const kv = /^\s*(top|right|bottom|left)\s*:([\s\S]+)$/.exec(part);
    const stroke = kv ? parseColoredStroke(kv[2]) : null;
    const weight = stroke ? weightOfStroke(stroke.weight) : null;
    if (!kv || !stroke || !weight) return null;
    if (color !== null && stroke.color !== color) return null;
    color = stroke.color;
    sides.add(kv[1] as BorderSide);
    if (weight === 'heavy') heavy.add(kv[1] as BorderSide);
  }
  return sides.size ? { border: borderValue(sides), heavy: borderValue(heavy), color: color ?? '' } : null;
}

/** The light tops and lefts the exporter leaves out, by cell offset (as
 *  `map` numbers them): a side whose cells across all name the edge, one
 *  of them heavy. Typst would draw this cell's light stroke over theirs
 *  (the lower, the right cell wins); left out, theirs are drawn, and the
 *  heavier line wins as it does on the page. Where a cell across names
 *  nothing (a merged cell facing several), the light side is kept: left
 *  out, that stretch would lose its line. */
export function yieldedSides(table: PMNode, map: TableMap): Map<number, Set<BorderSide>> {
  const weightsAt = new Map<number, Map<BorderSide, BorderWeight>>();
  const weightsOf = (offset: number) => {
    let w = weightsAt.get(offset);
    if (!w) {
      const attrs = table.nodeAt(offset)?.attrs ?? {};
      w = borderWeights(String(attrs.border || ''), String(attrs.borderHeavy || ''));
      weightsAt.set(offset, w);
    }
    return w;
  };
  const out = new Map<number, Set<BorderSide>>();
  for (const offset of new Set(map.map)) {
    const box = map.findCell(offset);
    const mine = weightsOf(offset);
    const check = (side: 'top' | 'left', facing: 'bottom' | 'right', across: number[]) => {
      if (mine.get(side) !== 'light' || !across.length) return;
      const theirs = across.map((o) => weightsOf(o).get(facing));
      if (theirs.every(Boolean) && theirs.includes('heavy')) out.set(offset, (out.get(offset) ?? new Set()).add(side));
    };
    if (box.top > 0) check('top', 'bottom', Array.from({ length: box.right - box.left }, (_, i) => map.map[(box.top - 1) * map.width + box.left + i]));
    if (box.left > 0) check('left', 'right', Array.from({ length: box.bottom - box.top }, (_, i) => map.map[(box.top + i) * map.width + box.left - 1]));
  }
  return out;
}

/** A dictionary's entries, split at its top-level commas. */
function splitTop(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') depth--;
    else if (c === ',' && depth === 0) {
      out.push(s.slice(start, i));
      start = i + 1;
    }
  }
  out.push(s.slice(start));
  return out.filter((p) => p.trim());
}

// Line colours (Taylor, 2026-10-21): a preset palette, as the fills are.
// A table's colour is every line it draws (its style's strokes and rules,
// its row rules, and its borders); a cell's border colour is that cell's
// borders only, over the table's. '' is the ink. Red is the solution
// colour (typ-serializer.ts SOLUTION_COLOR, style.css --solution-red).

export type LineColor = '' | 'red' | 'blue' | 'gray';

export const LINE_COLOR_TYPST: Record<Exclude<LineColor, ''>, string> = {
  red: 'rgb("#c00000")',
  blue: 'rgb("#1f5fbf")',
  gray: 'luma(150)',
};

// The page paints the same colours (style.css `[data-line-color]`):
// red #c00000, blue #1f5fbf, gray #969696 (= luma(150)).

export const LINE_COLORS = Object.keys(LINE_COLOR_TYPST) as Array<Exclude<LineColor, ''>>;

export const normalizeLineColor = (value: unknown): LineColor =>
  typeof value === 'string' && (LINE_COLORS as string[]).includes(value) ? (value as LineColor) : '';

/** A stroke at `weight` in `color` ('' the ink, Typst's default black). */
export const coloredStroke = (weight: string, color: LineColor | string) =>
  color && color in LINE_COLOR_TYPST ? `${weight} + ${LINE_COLOR_TYPST[color as Exclude<LineColor, ''>]}` : weight;

/** The weight and colour of a stroke the exporter writes (`0.05em`,
 *  `0.05em + rgb("#c00000")`); null for any other. */
export function parseColoredStroke(expr: string): { weight: string; color: LineColor } | null {
  const e = expr.replace(/\s+/g, '');
  const m = /^([\d.]+(?:em|pt))(?:\+(.+))?$/.exec(e);
  if (!m) return null;
  if (!m[2]) return { weight: m[1], color: '' };
  for (const color of LINE_COLORS) if (LINE_COLOR_TYPST[color].replace(/\s+/g, '') === m[2]) return { weight: m[1], color };
  return null;
}
