// Find and replace over the document: where a text occurs, and the
// transactions that replace it. No DOM and no CSS, so the node tests load
// it; the bar and the painted highlights are find-bar.ts.
//
// What is searched is what can be typed into on the page: every node with
// inline content (a paragraph, heading, list item's paragraph, table or
// grid cell's, a code block, a figure's caption, a footnote's body, an
// editorial comment's line). An inline atom (a formula, a citation, an
// image) is one character no query can hold, so a match never spans one;
// a footnote's body is searched on its own, its marker being such a
// character in the paragraph around it.
import type { Node as PMNode } from 'prosemirror-model';
import type { EditorState, Transaction } from 'prosemirror-state';

export interface Match {
  from: number;
  to: number;
}

export interface FindOptions {
  matchCase: boolean;
}

/** Stands in for an inline node that is not text. */
const ATOM = '\ufffc';

/** The text as the search compares it, character for character (the
 *  length never changes, so an offset in the folded text is an offset in
 *  the text): a no-break space is a space and a curly quote its straight
 *  one, since the page prints either from either; letters are lowered
 *  unless the case matters. */
export function fold(text: string, matchCase: boolean): string {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    let c = text[i];
    if (c === '\u00a0') c = ' ';
    else if (c === '\u2018' || c === '\u2019') c = "'";
    else if (c === '\u201c' || c === '\u201d') c = '"';
    else if (!matchCase) {
      const lower = c.toLowerCase();
      if (lower.length === 1) c = lower;
    }
    out += c;
  }
  return out;
}

/** Every occurrence of `query` in the document, in order, none
 *  overlapping. */
export function findMatches(doc: PMNode, query: string, opts: FindOptions): Match[] {
  const matches: Match[] = [];
  const needle = fold(query, opts.matchCase);
  if (!needle || needle.includes(ATOM)) return matches;
  doc.descendants((node, pos) => {
    if (!node.inlineContent) return true;
    // The node's text, and for each child its start in the text and in
    // the document.
    let text = '';
    const starts: { at: number; pos: number; text: boolean }[] = [];
    node.forEach((child, offset) => {
      starts.push({ at: text.length, pos: pos + 1 + offset, text: child.isText });
      text += child.isText ? child.text! : ATOM;
    });
    const hay = fold(text, opts.matchCase);
    const docPos = (at: number, end: boolean): number => {
      // The child holding the character before `at` for an end, at `at`
      // for a start.
      const target = end ? at - 1 : at;
      let k = starts.length - 1;
      while (k > 0 && starts[k].at > target) k--;
      return starts[k].pos + (at - starts[k].at);
    };
    for (let at = hay.indexOf(needle); at >= 0; at = hay.indexOf(needle, at + needle.length)) {
      matches.push({ from: docPos(at, false), to: docPos(at + needle.length, true) });
    }
    return true;
  });
  return matches;
}

/** The match a step lands on from a caret at `pos`: the first at or after
 *  it going forward, the last before it going back, wrapping round. -1
 *  with no matches. */
export function matchFrom(matches: readonly Match[], pos: number, dir: 1 | -1): number {
  if (!matches.length) return -1;
  if (dir === 1) {
    const k = matches.findIndex((m) => m.from >= pos);
    return k < 0 ? 0 : k;
  }
  for (let k = matches.length - 1; k >= 0; k--) if (matches[k].from < pos) return k;
  return matches.length - 1;
}

function put(tr: Transaction, match: Match, text: string): Transaction {
  // The replacement takes the marks of the text it replaces (insertText's
  // marksAcross); nothing typed is a plain delete, never deleteRange,
  // which would take the emptied block with it.
  return text ? tr.insertText(text, match.from, match.to) : tr.delete(match.from, match.to);
}

/** One match replaced. */
export function replaceOne(state: EditorState, match: Match, text: string): Transaction {
  return put(state.tr, match, text);
}

/** Every match replaced in one transaction (one undo step), last first so
 *  the earlier positions hold. */
export function replaceEvery(state: EditorState, matches: readonly Match[], text: string): Transaction {
  let tr = state.tr;
  for (let k = matches.length - 1; k >= 0; k--) tr = put(tr, matches[k], text);
  return tr;
}
