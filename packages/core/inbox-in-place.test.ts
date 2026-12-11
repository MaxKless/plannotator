import { expect, test } from "bun:test";
import { applyInPlacePatch, inPlacePlainText, pendingInPlaceAsks } from "./inbox-in-place";

const BODY = "We reconcile the two caches nightly.\n\n:::question\nShip it?\n\n- [ ] Yes\n- [ ] No\n:::\n\nDone.";

test("a patch replaces the one place its text appears", () => {
  const out = applyInPlacePatch(BODY, "the two caches nightly.", "the two caches nightly (compare both, keep the newer entry).");
  expect(out).toEqual({ body: BODY.replace("nightly.", "nightly (compare both, keep the newer entry).") });
});

test("a patch is refused when its text is missing, repeated, unchanged or inside a ::: block", () => {
  expect(applyInPlacePatch(BODY, "weekly", "x")).toEqual({ refusal: "find_missing" });
  expect(applyInPlacePatch("a b a", "a", "c")).toEqual({ refusal: "find_ambiguous" });
  expect(applyInPlacePatch(BODY, "Done.", "Done.")).toEqual({ refusal: "no_change" });
  expect(applyInPlacePatch(BODY, "Ship it?", "Ship it now?")).toEqual({ refusal: "touches_block" });
  expect(applyInPlacePatch(BODY, "Done.", ":::action\nGo\n:::")).toEqual({ refusal: "touches_block" });
});

test("an ask waits until a patch answers it or the agent replies to it", () => {
  const agent = { kind: "agent" };
  const person = { kind: "person" };
  const ask = (id: string) => ({ id, author: person, reply_to: "m1", in_place_ask: { message_id: "m1", quote: "reconcile", question: "?" } });
  const messages = [
    { id: "m1", author: agent, reply_to: null, patches: [{ id: "p1", ask_id: "a1", question: "?", quote: "reconcile", find: "x", replace: "y", at: "" }] },
    ask("a1"),
    ask("a2"),
    ask("a3"),
    { id: "m2", author: agent, reply_to: "a3" },
  ];
  expect(pendingInPlaceAsks(messages).get("m1")?.map((m) => m.id)).toEqual(["a2"]);
});

test("plain text keeps words that markdown wraps, and snake_case names", () => {
  expect(inPlacePlainText("Run **`sync_all`** — see [the doc](x.md)\n\nnow")).toBe("Run sync_all — see the doc now");
});
