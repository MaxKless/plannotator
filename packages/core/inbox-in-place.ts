/**
 * In-place questions and patches: the person asks about a passage of an agent's message, and the agent answers by
 * patching that message instead of writing a new one. The pure rules, shared by the store, the MCP tool and the window.
 */
import type { InboxInPlaceAsk, InboxMessagePatch } from "./inbox-types";

export const INBOX_IN_PLACE_QUOTE_MAX = 2_000;
export const INBOX_IN_PLACE_QUESTION_MAX = 4_000;
export const INBOX_IN_PLACE_TEXT_MAX = 20_000;
/** At most this many patches on one message: past it, the agent replies instead. */
export const INBOX_IN_PLACE_PATCHES_MAX = 50;

export type InPlacePatchRefusal = "find_missing" | "find_ambiguous" | "touches_block" | "no_change";

export const IN_PLACE_REFUSAL_TEXT: Record<InPlacePatchRefusal, string> = {
  find_missing: "find: not in the message. Copy the exact text from the message as you sent it (read_thread shows it).",
  find_ambiguous: "find: appears more than once in the message. Include more of the surrounding text so it matches once.",
  touches_block: "find / replace: a patch cannot change a ::: block (questions, actions, runs). Reply with send_message instead.",
  no_change: "replace: the same as find; nothing to patch.",
};

/** The message body with `find` replaced by `replace`, or why it cannot be. `find` must appear exactly once. */
export function applyInPlacePatch(body: string, find: string, replace: string): { body: string } | { refusal: InPlacePatchRefusal } {
  if (find === replace) return { refusal: "no_change" };
  if (/^\s*:::/m.test(find) || /^\s*:::/m.test(replace)) return { refusal: "touches_block" };
  const first = find === "" ? -1 : body.indexOf(find);
  if (first < 0) return { refusal: "find_missing" };
  if (body.indexOf(find, first + 1) >= 0) return { refusal: "find_ambiguous" };
  // A patch inside a ::: block would change a question the store already parsed.
  if (insideDirective(body, first, first + find.length)) return { refusal: "touches_block" };
  return { body: body.slice(0, first) + replace + body.slice(first + find.length) };
}

/** Whether [start, end) of `body` falls inside a `:::name … :::` block. */
function insideDirective(body: string, start: number, end: number): boolean {
  const open = /^[ \t]*:::[a-z][\w-]*.*$/gm;
  for (let m = open.exec(body); m; m = open.exec(body)) {
    const blockStart = m.index;
    const close = /^[ \t]*:::[ \t]*$/gm;
    close.lastIndex = blockStart + m[0].length;
    const c = close.exec(body);
    const blockEnd = c ? c.index + c[0].length : body.length;
    if (start < blockEnd && end > blockStart) return true;
    open.lastIndex = blockEnd;
  }
  return false;
}

/** What the agent reads for an in-place question: the passage, the question, and how to answer it. */
export function inPlaceAskBody(ask: InboxInPlaceAsk, askId: string): string {
  const quote = ask.quote.split("\n").map((line) => `> ${line}`).join("\n");
  return [
    `In-place question on your message ${ask.message_id}, about:`,
    "",
    quote,
    "",
    ask.question,
    "",
    `Answer it in your message, not with a new one: call patch_message with message_id ${ask.message_id}, ask_id ${askId}, ` +
      "find (exact text of your message, usually the sentence quoted above) and replace (that text with the answer worked in, " +
      "or followed by it). Keep it short; the person sees the change highlighted where they asked. " +
      `If the answer does not fit in the text, reply with send_message reply_to ${askId} instead.`,
  ].join("\n");
}

type InPlaceThreadMessage = { id: string; author: { kind: string }; reply_to: string | null; in_place_ask?: InboxInPlaceAsk | null; patches?: readonly InboxMessagePatch[] | null };

/** The in-place questions still waiting, by the message they ask about: asked, and neither patched nor answered by a reply. */
export function pendingInPlaceAsks<T extends InPlaceThreadMessage>(messages: readonly T[]): Map<string, T[]> {
  const answered = new Set<string>();
  for (const m of messages) {
    for (const p of m.patches ?? []) if (p.ask_id) answered.add(p.ask_id);
    if (m.author.kind === "agent" && m.reply_to) answered.add(m.reply_to);
  }
  const out = new Map<string, T[]>();
  for (const m of messages) {
    const ask = m.in_place_ask;
    if (!ask || answered.has(m.id)) continue;
    const list = out.get(ask.message_id) ?? out.set(ask.message_id, []).get(ask.message_id)!;
    list.push(m);
  }
  return out;
}

/**
 * Markdown as it reads on screen, near enough to find a patch's words in the drawn text: links keep their label,
 * emphasis and code marks go, whitespace collapses.
 */
export function inPlacePlainText(markdown: string): string {
  return markdown
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__|\*|~~|`)/g, "")
    .replace(/^\s{0,3}(#{1,6}\s+|>\s?|[-*+]\s+|\d+\.\s+)/gm, "")
    .replace(/\s+/g, " ")
    .trim();
}
