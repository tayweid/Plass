import { expect, test } from './fixture';
import { settleLocal } from './settle';

declare global {
  interface Window {
    view: import('prosemirror-view').EditorView;
    __sourceView: {
      enter: () => Promise<boolean>;
      isActive: () => boolean;
      text: () => string | null;
    };
  }
}

// Find and replace (src/find-bar.ts): the bar's keys, the match in hand,
// the paint that moves nothing, and the replacements, on the page and in
// the source view. src/find.test.ts has what is searched.

type Page = import('./fixture').Page;

const paragraphs = (page: Page) =>
  page.evaluate(() => {
    const out: string[] = [];
    window.view.state.doc.forEach((node) => out.push(node.textContent));
    return out;
  });
const inHand = (page: Page) =>
  page.evaluate(() => {
    const { doc, selection } = window.view.state;
    return doc.textBetween(selection.from, selection.to);
  });
const tops = (page: Page) =>
  page.evaluate(() => [...document.querySelectorAll('#editor > .ProseMirror[contenteditable="true"] > *')].map((el) => el.getBoundingClientRect().top));
const painted = (page: Page) =>
  page.evaluate(() =>
    'highlights' in CSS ? [CSS.highlights.get('plass-find')?.size ?? 0, CSS.highlights.get('plass-find-hand')?.size ?? 0] : null,
  );

async function twoParagraphs(page: Page) {
  await page.goto('/?new=1');
  await page.locator('#editor > .ProseMirror[contenteditable="true"]').click();
  await page.keyboard.type('one two one');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Two one');
  await settleLocal(page);
}

test('⌘F finds on the page: the count, the steps, the paint that moves nothing, Escape back to the text', async ({ page }) => {
  await twoParagraphs(page);
  const before = await tops(page);
  const bar = page.locator('#find');
  const query = bar.locator('.find-query');
  const count = bar.locator('.find-count');
  await expect(bar).toBeHidden();

  await page.keyboard.press('ControlOrMeta+f');
  await expect(bar).toBeVisible();
  await expect(query).toBeFocused();
  await expect(bar.locator('.find-replace')).toBeHidden();
  await page.keyboard.type('one');
  // The caret was at the end: the search wraps to the first match.
  await expect(count).toHaveText('1 of 3');
  expect(await inHand(page)).toBe('one');
  const paint = await painted(page);
  if (paint) expect(paint).toEqual([2, 1]);
  // Typing in the bar went to the bar, and nothing on the page moved.
  expect(await paragraphs(page)).toEqual(['one two one', 'Two one']);
  expect(await tops(page)).toEqual(before);

  await page.keyboard.press('Enter');
  await expect(count).toHaveText('2 of 3');
  await page.keyboard.press('ControlOrMeta+g');
  await expect(count).toHaveText('3 of 3');
  await page.keyboard.press('ControlOrMeta+g');
  await expect(count).toHaveText('1 of 3');
  await page.keyboard.press('Shift+Enter');
  await expect(count).toHaveText('3 of 3');
  await page.keyboard.press('ControlOrMeta+Shift+g');
  await expect(count).toHaveText('2 of 3');

  // Any case unless the case matters.
  // (The search runs on from the match in hand, the last "one" of the
  // first paragraph, so the second paragraph's "Two" is the one taken.)
  await query.fill('two');
  await expect(count).toHaveText('2 of 2');
  await bar.locator('.find-case').click();
  await expect(count).toHaveText('1 of 1');
  expect(await inHand(page)).toBe('two');
  await query.fill('nothing like it');
  await expect(count).toHaveText('No results');
  await bar.locator('.find-case').click();

  // Escape: the bar goes, the paint goes, and the caret is on the match.
  await query.fill('Two');
  await expect(count).toHaveText('1 of 2');
  await page.keyboard.press('Enter');
  await expect(count).toHaveText('2 of 2');
  await page.keyboard.press('Escape');
  await expect(bar).toBeHidden();
  await expect(page.locator('#editor > .ProseMirror[contenteditable="true"]')).toBeFocused();
  const cleared = await painted(page);
  if (cleared) expect(cleared).toEqual([0, 0]);
  await page.keyboard.type('2');
  expect(await paragraphs(page)).toEqual(['one two one', '2 one']);

  // ⌘F again takes the selection as the query.
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('Shift+ArrowRight');
  await expect.poll(() => inHand(page)).toBe(' one');
  await page.keyboard.press('ControlOrMeta+f');
  await expect(query).toHaveValue(' one');
  await page.keyboard.press('Escape');

  // ⌘⌥F is still the footnote's.
  await page.keyboard.press('ControlOrMeta+Alt+f');
  await expect(bar).toBeHidden();
  expect(await page.evaluate(() => window.view.state.doc.child(1).lastChild?.type.name ?? window.view.state.doc.child(1).toString())).toContain('footnote');
});

test('Replace takes the match in hand and moves on; Replace All is one undo step', async ({ page }) => {
  await twoParagraphs(page);
  const bar = page.locator('#find');
  await page.keyboard.press('ControlOrMeta+f');
  await bar.locator('.find-toggle').click();
  await expect(bar.locator('.find-replace')).toBeVisible();
  // The row stays as it was left.
  await page.keyboard.press('Escape');
  await page.keyboard.press('ControlOrMeta+f');
  await expect(bar.locator('.find-replace')).toBeVisible();
  await bar.locator('.find-query').fill('one');
  await expect(bar.locator('.find-count')).toHaveText('1 of 3');
  await page.keyboard.press('Tab');
  await expect(bar.locator('.find-replacement')).toBeFocused();
  await page.keyboard.type('1');
  await page.keyboard.press('Enter');
  expect(await paragraphs(page)).toEqual(['1 two one', 'Two one']);
  await expect(bar.locator('.find-count')).toHaveText('1 of 2');
  expect(await inHand(page)).toBe('one');

  await bar.locator('.find-every').click();
  expect(await paragraphs(page)).toEqual(['1 two 1', 'Two 1']);
  await expect(bar.locator('.find-count')).toHaveText('No results');
  await expect(bar.locator('.find-every')).toBeDisabled();

  await page.keyboard.press('Escape');
  await page.keyboard.press('ControlOrMeta+z');
  expect(await paragraphs(page)).toEqual(['1 two one', 'Two one']);
  await page.keyboard.press('ControlOrMeta+z');
  expect(await paragraphs(page)).toEqual(['one two one', 'Two one']);
});

test('The same bar finds and replaces in the source view', async ({ page }) => {
  await twoParagraphs(page);
  await page.evaluate(() => window.__sourceView.enter());
  await expect(page.locator('#source .cm-content')).toBeVisible();
  const bar = page.locator('#find');
  await page.keyboard.press('ControlOrMeta+f');
  await expect(bar).toBeVisible();
  // CodeMirror's own panel is not the one that opens.
  await expect(page.locator('.cm-search')).toHaveCount(0);
  await page.keyboard.type('one');
  await expect(bar.locator('.find-count')).toHaveText(/^\d of 3$/);
  await expect(page.locator('#source .cm-searchMatch')).toHaveCount(3);
  await expect(page.locator('#source .cm-searchMatch-selected')).toHaveCount(1);
  await page.keyboard.press('Enter');
  await expect(bar.locator('.find-count')).toHaveText(/^\d of 3$/);

  await bar.locator('.find-toggle').click();
  await bar.locator('.find-replacement').fill('1');
  await bar.locator('.find-every').click();
  expect(await page.evaluate(() => window.__sourceView.text())).toBe('1 two 1\n\nTwo 1\n');
  await expect(bar.locator('.find-count')).toHaveText('No results');

  await page.keyboard.press('Escape');
  await expect(bar).toBeHidden();
  await expect(page.locator('#source .cm-content')).toBeFocused();
  await expect(page.locator('#source .cm-searchMatch')).toHaveCount(0);
});
