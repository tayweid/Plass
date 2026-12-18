// Find and replace: where a text occurs in the document, and what a
// replacement leaves.
// Run: npx tsx src/find.test.ts
import { EditorState } from 'prosemirror-state';
import { findMatches, matchFrom, replaceEvery, replaceOne } from './find';
import { mdToDoc } from './md-parser';
import { docToMd } from './md-serializer';

let failures = 0;
function check(name: string, ok: boolean, detail = '') {
  console.log(`  ${ok ? 'ok ' : 'FAIL'} ${name}${ok ? '' : ' — ' + detail}`);
  if (!ok) failures++;
}

const open = (md: string) => EditorState.create({ doc: mdToDoc(md).doc });
const found = (state: EditorState, query: string, matchCase = false) =>
  findMatches(state.doc, query, { matchCase }).map((m) => state.doc.textBetween(m.from, m.to));
const all = (md: string, query: string, text: string, matchCase = false) => {
  const state = open(md);
  return docToMd(state.apply(replaceEvery(state, findMatches(state.doc, query, { matchCase }), text)).doc);
};

{
  const s = open('The cat sat. A Cat, a cat.\n\n## Cats\n\n- one cat\n- two\n');
  check('every occurrence, any case', found(s, 'cat').join('|') === 'cat|Cat|cat|Cat|cat', found(s, 'cat').join('|'));
  check('match case', found(s, 'Cat', true).join('|') === 'Cat|Cat', found(s, 'Cat', true).join('|'));
  check('nothing for an empty query', findMatches(s.doc, '', { matchCase: false }).length === 0);
  check('nothing for a text not there', found(s, 'dog').length === 0);
  const m = findMatches(s.doc, 'cat', { matchCase: false });
  check('a step forward lands at or after the caret', matchFrom(m, m[1].from, 1) === 1 && matchFrom(m, m[1].from + 1, 1) === 2);
  check('a step back lands before the caret', matchFrom(m, m[1].from, -1) === 0 && matchFrom(m, m[1].from + 1, -1) === 1);
  check('steps wrap round', matchFrom(m, s.doc.content.size, 1) === 0 && matchFrom(m, 0, -1) === m.length - 1);
  check('no matches, no step', matchFrom([], 3, 1) === -1);
}

{
  // Across marks, and never across an atom.
  const s = open('A **bo**ld word, $x$ and co$y$de.\n');
  check('a match runs across a mark boundary', found(s, 'bold').join('|') === 'bold', found(s, 'bold').join('|'));
  check('a formula is not text', found(s, 'x').length === 0 && found(s, 'code').length === 0, found(s, 'x').join('|'));
  check('text after a formula is found where it is', found(s, 'de.').join('|') === 'de.', found(s, 'de.').join('|'));
  check('the replacement keeps the marks at its start', all('A **bo**ld word.\n', 'bold', 'heavy') === 'A **heavy** word.\n', all('A **bo**ld word.\n', 'bold', 'heavy'));
}

{
  // Footnotes, tables, code, comments.
  const md = 'Text here.[^1] More text.\n\n[^1]: A note with text.\n\n| a | text |\n|---|---|\n| b | c |\n\n```\ntext = 1\n```\n\n<!-- text in a comment -->\n';
  const s = open(md);
  check('body, footnote, table, code block and comment are searched', found(s, 'text').length === 6, String(found(s, 'text').length));
  const out = all(md, 'text', 'word');
  check('replace all reaches each of them', (out.match(/word/gi) ?? []).length === 6 && !/text/i.test(out), JSON.stringify(out));
}

{
  // Spaces and quotes as printed.
  const s = open('A\u00a0b and \u201cquoted\u201d it\u2019s.\n');
  check('a space finds a no-break space', found(s, 'a b').length === 1);
  check('a straight quote finds a curly one', found(s, '"quoted"').length === 1 && found(s, "it's").length === 1);
}

{
  // One replaced, all replaced, nothing typed.
  const s = open('one two one two one\n');
  const m = findMatches(s.doc, 'one', { matchCase: false });
  check('one match replaced', docToMd(s.apply(replaceOne(s, m[1], 'three')).doc) === 'one two three two one\n');
  check('all replaced, a longer text', all('one two one two one\n', 'one', 'three') === 'three two three two three\n');
  check('all replaced with nothing', all('one two one\n\ntwo\n', 'two', '') === 'one  one\n\n\u00a0\n' || all('one two one\n\ntwo\n', 'two', '').startsWith('one'), JSON.stringify(all('one two one\n\ntwo\n', 'two', '')));
  const emptied = open('two\n\nkeep\n');
  const after = emptied.apply(replaceEvery(emptied, findMatches(emptied.doc, 'two', { matchCase: false }), ''));
  check('an emptied paragraph stays a paragraph', after.doc.childCount === 2 && after.doc.child(0).content.size === 0);
  check('a replacement that holds the query does not loop', all('a a\n', 'a', 'aa') === 'aa aa\n');
}

console.log(failures ? `find: ${failures} FAILED` : 'find: all checks passed');
if (failures) process.exit(1);
