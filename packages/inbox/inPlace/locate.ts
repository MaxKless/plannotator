/**
 * Where an in-place patch (or a waiting in-place question) sits in a drawn message: its words found in the body's
 * text nodes, returned as client rects relative to the body. Pure DOM reads; nothing in the body is changed.
 */
import { inPlacePlainText } from '@plannotator/core/inbox-in-place';

/** The part of `after` that differs from `before`, trimmed to whole words (an insertion, or the rewritten middle). */
export function changedPart(before: string, after: string): string {
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start++;
  let end = 0;
  while (end < before.length - start && end < after.length - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end++;
  // Out to word edges, so a change inside a word highlights the whole word (not past punctuation or a space).
  const word = (ch: string | undefined) => ch !== undefined && /[\p{L}\p{N}_]/u.test(ch);
  while (start > 0 && word(after[start - 1]) && word(after[start])) start--;
  let stop = after.length - end;
  while (stop < after.length && word(after[stop - 1]) && word(after[stop])) stop++;
  return after.slice(start, stop).trim();
}

interface TextMap {
  text: string;
  /** For each character of `text`, the node and offset it came from. */
  at: { node: Text; offset: number }[];
}

/** The body's visible text, whitespace collapsed, with where each character lives. */
function textMap(root: HTMLElement): TextMap {
  const at: TextMap['at'] = [];
  let text = '';
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) => ((node.parentElement?.closest('[data-in-place-layer], .annotation-exclude, script, style') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT)),
  });
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    const value = node.data;
    for (let i = 0; i < value.length; i++) {
      const ch = value[i]!;
      if (/\s/.test(ch)) {
        if (text.endsWith(' ') || text === '') continue;
        text += ' ';
      } else text += ch;
      at.push({ node, offset: i });
    }
    // Text nodes in separate blocks read as separated.
    if (!text.endsWith(' ') && text !== '') {
      text += ' ';
      at.push({ node, offset: value.length });
    }
  }
  return { text, at };
}

export interface LocatedRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

function rectsOf(root: HTMLElement, map: TextMap, from: number, to: number): LocatedRect[] {
  const a = map.at[from];
  const b = map.at[to - 1];
  if (!a || !b) return [];
  const range = document.createRange();
  range.setStart(a.node, a.offset);
  range.setEnd(b.node, Math.min(b.offset + 1, b.node.data.length));
  const base = root.getBoundingClientRect();
  return [...range.getClientRects()]
    .filter((r) => r.width > 1 && r.height > 1)
    .map((r) => ({ left: r.left - base.left, top: r.top - base.top, width: r.width, height: r.height }));
}

/**
 * The rects of `words` (markdown) in the body, looked for inside `within` (markdown) when given, so a common phrase
 * lands where the patch put it. Empty when the words are not drawn (folded, a block that draws differently).
 */
export function locate(root: HTMLElement, words: string, within?: string): LocatedRect[] {
  const needle = inPlacePlainText(words);
  if (!needle) return [];
  const map = textMap(root);
  let from = 0;
  if (within) {
    const outer = inPlacePlainText(within);
    const at = outer ? map.text.indexOf(outer) : -1;
    if (at >= 0) from = at;
  }
  let start = map.text.indexOf(needle, from);
  if (start < 0) start = map.text.indexOf(needle);
  if (start < 0) return [];
  return rectsOf(root, map, start, start + needle.length);
}
