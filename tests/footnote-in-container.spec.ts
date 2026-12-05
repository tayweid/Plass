import { expect, test, type Page } from './fixture';
import { settleLocal } from './settle';

// A footnote entry is the page's: Typst sets it at the page's foot at the
// full text width wherever its marker sits. The body is absolutely
// positioned, and a grid cell, a list item and a solution block are
// positioned boxes, so an entry whose marker was in one came out as wide as
// that box (a syllabus's note from a 54% column, broken at 54%), as far
// below the foot as the box is below the editor's top, and reserved at the
// narrow entry's height. The entries of markers in those boxes must sit
// exactly where the same entries sit with their markers in plain paragraphs.

declare global {
  interface Window {
    view: import('prosemirror-view').EditorView;
  }
}

const NOTE =
  'Do not hesitate to email with questions, and when you do, be considerate of a few things, the first of which is that a direct question is the easiest to answer quickly.';

type Box = { left: number; width: number; top: number; height: number; visible: boolean };

async function entries(page: Page, nested: boolean): Promise<{ boxes: Box[]; rootWidth: number }> {
  await page.goto('/?new=1');
  const before = await page.evaluate(() => window.__pagCount());
  await page.evaluate(
    ({ note, nested }) => {
      const { state } = window.view;
      const { schema } = state;
      const n = schema.nodes;
      const marked = (text: string) => n.paragraph.create(null, [schema.text(text), n.footnote.create(null, schema.text(note))]);
      const plain = (text: string) => n.paragraph.create(null, schema.text(text));
      const blocks = nested
        ? [
            plain('A paragraph above the grid, so the cell starts below the top.'),
            n.grid.create(null, [n.grid_row.create(null, [n.grid_cell.create(null, [plain('Left.')]), n.grid_cell.create(null, [marked('Right.')])])]),
            n.bullet_list.create(null, [n.list_item.create(null, [marked('An item.')])]),
            n.blockquote.create({ kind: 'solution' }, [marked('A solution.')]),
            marked('A body paragraph.'),
          ]
        : [marked('Right.'), marked('An item.'), marked('A solution.'), marked('A body paragraph.')];
      window.view.dispatch(state.tr.replaceWith(0, state.doc.content.size, blocks));
    },
    { note: NOTE, nested },
  );
  await settleLocal(page, before);
  return page.evaluate(() => {
    const root = window.view.dom.getBoundingClientRect();
    const boxes = [...window.view.dom.querySelectorAll<HTMLElement>('.fn-body')].map((b) => {
      const r = b.getBoundingClientRect();
      return { left: r.left - root.left, width: r.width, top: r.top - root.top, height: r.height, visible: getComputedStyle(b).visibility === 'visible' };
    });
    return { boxes, rootWidth: root.width };
  });
}

test('a footnote from a grid cell, a list item or a solution block is set at the page foot, full width', async ({ page }) => {
  test.setTimeout(120_000);
  const plain = await entries(page, false);
  const nested = await entries(page, true);
  expect(plain.boxes).toHaveLength(4);
  expect(nested.boxes).toHaveLength(4);
  nested.boxes.forEach((box, i) => {
    const ref = plain.boxes[i];
    expect(box.visible, `entry ${i} shown`).toBe(true);
    expect(Math.abs(box.left), `entry ${i} left`).toBeLessThan(0.05);
    expect(Math.abs(box.width - nested.rootWidth), `entry ${i} width`).toBeLessThan(0.05);
    expect(Math.abs(box.height - ref.height), `entry ${i} height`).toBeLessThan(0.05);
    // The placement writes tops to a tenth of a pixel, twice for an entry
    // in a positioned box.
    expect(Math.abs(box.top - ref.top), `entry ${i} top`).toBeLessThan(0.25);
  });
});
