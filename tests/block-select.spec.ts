import { expect, test, type Page } from './fixture';
import { settleLocal } from './settle';

// Selecting a table or a grid to copy it (src/block-span.ts, block-keys.ts,
// the pill's Select tile). Taylor, 2026-11-30: "it's hard to select tables
// and grids to copy then paste them ... there doesn't seem to be a place to
// start the selection from." Three ways in: a selection that crosses the
// block's edge takes the whole block (Shift with an arrow, a drag), ⌘A in a
// cell selects the block before the document, and the pill's first tile
// selects it.

declare global {
  interface Window {
    view: import('prosemirror-view').EditorView;
  }
}

type Block = { p: string } | { table: string[][] };
type Spec = Array<Block | { grid: Block[][] }>;

/** Replace the document with paragraphs, tables and one-row grids. */
async function load(page: Page, spec: Spec) {
  await page.goto('/?new=1');
  await page.waitForFunction(() => Boolean(window.view));
  await page.evaluate((spec) => {
    const view = window.view;
    const s = view.state.schema;
    const n = s.nodes;
    const para = (t: string) => n.paragraph.create(null, t ? s.text(t) : undefined);
    const table = (rows: string[][]) => n.table.create(null, rows.map((r) => n.table_row.create(null, r.map((t) => n.table_cell.create(null, para(t))))));
    const block = (b: { p: string } | { table: string[][] }) => ('p' in b ? para(b.p) : table(b.table));
    const blocks = spec.map((b) => ('grid' in b ? n.grid.create({ columns: b.grid.map(() => 1), gutter: 1 }, [n.grid_row.create(null, b.grid.map((cell) => n.grid_cell.create(null, cell.map(block))))]) : block(b)));
    view.dispatch(view.state.tr.replaceWith(0, view.state.doc.content.size, blocks));
  }, spec);
  await settleLocal(page);
}

const shape = (page: Page) =>
  page.evaluate(() => {
    const out: string[] = [];
    window.view.state.doc.forEach((n) => out.push(`${n.type.name}:${n.textContent}`));
    return out;
  });

/** The selection: its kind, and the text it covers, blocks joined by `|`. */
const selected = (page: Page) =>
  page.evaluate(() => {
    const { state } = window.view;
    const sel = state.selection;
    return { kind: sel.toJSON().type as string, text: state.doc.textBetween(sel.from, sel.to, '|'), forward: sel.head >= sel.anchor };
  });

/** Where the text block holding `text` is: its text's ends and middle line. */
const place = (page: Page, text: string) =>
  page.evaluate((text) => {
    const view = window.view;
    let pos = -1;
    view.state.doc.descendants((n, p) => {
      if (pos < 0 && n.isTextblock && n.textContent === text) pos = p;
      return pos < 0;
    });
    const a = view.coordsAtPos(pos + 1);
    const b = view.coordsAtPos(pos + 1 + text.length);
    return { left: a.left, right: b.right, y: (a.top + a.bottom) / 2 };
  }, text);

/** A click at the start (end) of the text block holding `text`. */
async function clickAt(page: Page, text: string, atEnd = false) {
  const at = await place(page, text);
  await page.mouse.click(atEnd ? at.right - 0.5 : at.left + 0.5, at.y);
  // The click's caret is read from the browser a moment after the press.
  await expect.poll(() => page.evaluate(() => window.view.state.selection.empty && window.view.state.selection.$head.parent.textContent)).toBe(text);
}

async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await page.mouse.up();
}

/** Paste at the end of the document's last text. */
async function pasteAtEnd(page: Page) {
  await page.evaluate(() => {
    const { state } = window.view;
    let last = -1;
    state.doc.descendants((n, p) => {
      if (n.isTextblock) last = p + 1 + n.content.size;
    });
    const Sel = state.selection.constructor as unknown as { near: (p: unknown, bias?: number) => import('prosemirror-state').Selection };
    window.view.focus();
    window.view.dispatch(state.tr.setSelection(Sel.near(state.doc.resolve(last), -1)));
  });
  await page.keyboard.press('ControlOrMeta+v');
  await page.waitForTimeout(350);
}

const TABLE = [['a1', 'b1'], ['a2', 'b2']];
const DOC: Spec = [{ p: 'above' }, { table: TABLE }, { p: 'below' }, { p: '' }];
const GRID: Spec = [{ p: 'above' }, { grid: [[{ p: 'left' }], [{ p: 'right' }]] }, { p: 'below' }, { p: '' }];

test.beforeEach(async ({ context, browserName }) => {
  if (browserName === 'chromium') await context.grantPermissions(['clipboard-read', 'clipboard-write']);
});

test.describe('a selection across a block edge', () => {
  test('Shift-↓ from the line above a table takes the table, then the line below; Shift-↑ lets them go', async ({ page }) => {
    await load(page, DOC);
    await clickAt(page, 'above');
    await page.keyboard.press('Shift+ArrowDown');
    await expect.poll(() => selected(page)).toEqual({ kind: 'text', text: 'above|a1|b1|a2|b2', forward: true });
    // On past it, a line into the text below; back up, the table is still held.
    await page.keyboard.press('Shift+ArrowDown');
    await expect.poll(async () => (await selected(page)).text).toBe('above|a1|b1|a2|b2|below|');
    await page.keyboard.press('Shift+ArrowUp');
    await expect.poll(async () => (await selected(page)).text).toBe('above|a1|b1|a2|b2|');
    await page.keyboard.press('Shift+ArrowUp');
    await expect.poll(async () => (await selected(page)).text).toBe('above|a1|b1|a2|b2');
    await page.keyboard.press('Shift+ArrowUp');
    await expect.poll(async () => (await selected(page)).text).toBe('above');
  });

  test('Shift-↑ from the line below a table takes the table, an empty first cell too', async ({ page }) => {
    await load(page, [{ p: 'top line' }, { p: 'above' }, { table: [['', 'b1'], ['a2', '']] }, { p: 'below' }]);
    await clickAt(page, 'below');
    await page.keyboard.press('Shift+ArrowUp');
    await expect.poll(() => selected(page)).toEqual({ kind: 'text', text: '|b1|a2||', forward: false });
    await page.keyboard.press('Shift+ArrowUp');
    await expect.poll(async () => (await selected(page)).text).toMatch(/.\|above\|\|b1\|a2\|\|$/);
    // And down again from the other side, into a table whose last cell is empty.
    await clickAt(page, 'above', true);
    await page.keyboard.press('Shift+ArrowDown');
    await expect.poll(() => selected(page)).toEqual({ kind: 'text', text: '||b1|a2|', forward: true });
  });

  test('a table taken with Shift-↓ copies and pastes as a table', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'the clipboard');
    await load(page, DOC);
    await clickAt(page, 'above', true);
    await page.keyboard.press('Shift+ArrowDown');
    await expect.poll(async () => (await selected(page)).text).toBe('|a1|b1|a2|b2');
    await page.keyboard.press('ControlOrMeta+c');
    await pasteAtEnd(page);
    expect(await shape(page)).toEqual(['paragraph:above', 'table:a1b1a2b2', 'paragraph:below', 'paragraph:', 'table:a1b1a2b2']);
  });

  test('a drag from the text into a table takes the table', async ({ page }) => {
    await load(page, DOC);
    const from = await place(page, 'above');
    const to = await place(page, 'a2');
    await drag(page, { x: from.left + 0.5, y: from.y }, { x: to.left + 2, y: to.y });
    await expect.poll(() => selected(page)).toEqual({ kind: 'text', text: 'above|a1|b1|a2|b2', forward: true });
  });

  test('a drag across cells of one table is still a cell selection', async ({ page }) => {
    await load(page, DOC);
    const from = await place(page, 'a1');
    const to = await place(page, 'b2');
    await drag(page, { x: from.left + 1, y: from.y }, { x: to.right - 1, y: to.y });
    await expect.poll(async () => (await selected(page)).kind).toBe('cell');
  });

  test('Shift-↓ from the line above a grid takes the grid; from above a grid holding a table, all of it', async ({ page }) => {
    await load(page, GRID);
    await clickAt(page, 'above');
    await page.keyboard.press('Shift+ArrowDown');
    await expect.poll(async () => (await selected(page)).text).toBe('above|left|right');
    await load(page, [{ p: 'above' }, { grid: [[{ table: TABLE }], [{ p: 'right' }]] }, { p: 'below' }]);
    await clickAt(page, 'above');
    await page.keyboard.press('Shift+ArrowDown');
    await expect.poll(async () => (await selected(page)).text).toBe('above|a1|b1|a2|b2|right');
  });

  test('inside a grid cell, Shift-↓ from the line above a table takes the table alone', async ({ page }) => {
    await load(page, [{ grid: [[{ p: 'lead' }, { table: TABLE }, { p: 'tail' }], [{ p: 'right' }]] }, { p: 'below' }]);
    await clickAt(page, 'lead');
    await page.keyboard.press('Shift+ArrowDown');
    await expect.poll(async () => (await selected(page)).text).toBe('lead|a1|b1|a2|b2');
  });
});

test.describe('⌘A in a cell', () => {
  test('selects the table, then the document', async ({ page, browserName }) => {
    await load(page, DOC);
    await clickAt(page, 'b1');
    await page.keyboard.press('ControlOrMeta+a');
    expect(await selected(page)).toMatchObject({ kind: 'node', text: 'a1|b1|a2|b2' });
    if (browserName === 'chromium') {
      await page.keyboard.press('ControlOrMeta+c');
      await pasteAtEnd(page);
      expect(await shape(page)).toEqual(['paragraph:above', 'table:a1b1a2b2', 'paragraph:below', 'table:a1b1a2b2']);
      await clickAt(page, 'b1');
      await page.keyboard.press('ControlOrMeta+a');
    }
    await page.keyboard.press('ControlOrMeta+a');
    expect((await selected(page)).kind).toBe('all');
  });

  test('in a table in a grid: the table, the grid, the document; Escape goes back to the cell', async ({ page }) => {
    await load(page, [{ p: 'above' }, { grid: [[{ table: TABLE }], [{ p: 'right' }]] }, { p: 'below' }]);
    await clickAt(page, 'a2');
    await page.keyboard.press('ControlOrMeta+a');
    expect(await selected(page)).toMatchObject({ kind: 'node', text: 'a1|b1|a2|b2' });
    await page.keyboard.press('ControlOrMeta+a');
    expect(await selected(page)).toMatchObject({ kind: 'node', text: 'a1|b1|a2|b2|right' });
    await page.keyboard.press('Escape');
    expect(await page.evaluate(() => window.view.state.selection.$head.parent.textContent)).toBe('a2');
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.press('ControlOrMeta+a');
    expect((await selected(page)).kind).toBe('all');
  });

  test('outside a table or grid it selects the document', async ({ page }) => {
    await load(page, DOC);
    await clickAt(page, 'above');
    await page.keyboard.press('ControlOrMeta+a');
    expect((await selected(page)).kind).toBe('all');
  });
});

test.describe('the pill\'s Select tile', () => {
  const tile = (page: Page) => page.locator('.block-pill .tb-btn[data-tile="select"]');

  for (const [kind, doc, cell, text] of [['table', DOC, 'b1', 'a1|b1|a2|b2'], ['grid', GRID, 'right', 'left|right']] as const) {
    test(`selects the ${kind}, which then copies; pressed again, back to the cell`, async ({ page, browserName }) => {
      await load(page, doc);
      await clickAt(page, cell);
      await expect(tile(page)).toBeVisible();
      await expect(tile(page)).toHaveAttribute('aria-label', `Select ${kind}`);
      await expect(tile(page)).toHaveAttribute('aria-pressed', 'false');
      await tile(page).click();
      expect(await selected(page)).toMatchObject({ kind: 'node', text });
      await expect(tile(page)).toHaveAttribute('aria-pressed', 'true');
      // The keys are the editor's again.
      expect(await page.evaluate(() => window.view.hasFocus())).toBe(true);
      await tile(page).click();
      expect(await page.evaluate(() => window.view.state.selection.$head.parent.textContent)).toBe(cell);
      await expect(tile(page)).toHaveAttribute('aria-pressed', 'false');
      if (browserName !== 'chromium') return;
      await tile(page).click();
      await page.keyboard.press('ControlOrMeta+c');
      await pasteAtEnd(page);
      expect((await shape(page)).at(-1)).toBe(`${kind}:${text.replaceAll('|', '')}`);
    });
  }
});
