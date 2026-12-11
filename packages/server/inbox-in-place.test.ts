/**
 * In-place answers (packages/core/inbox-in-place.ts) through the server's real doors: the window's ask route and the
 * agent's patch_message over MCP, on a running Inbox with its own temp data dir.
 */
import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { startInboxServer, type InboxServer } from "./inbox";

const roots: string[] = [];
const servers: InboxServer[] = [];
const clients: Client[] = [];

afterEach(async () => {
  for (const client of clients.splice(0)) await client.close().catch(() => {});
  for (const server of servers.splice(0)) server.stop();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const BODY = "Sync is done.\n\nWe reconcile the two caches nightly, so a stale read lasts a day at most.";

async function world() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "plannotator-inbox-in-place-")));
  roots.push(root);
  const project = join(root, "ledger");
  mkdirSync(project, { recursive: true });
  const server = await startInboxServer({ dataDir: join(root, "data") });
  servers.push(server);
  const client = new Client({ name: "inbox-in-place-test", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${server.port}/mcp`)));
  clients.push(client);
  const call = async (name: string, args: Record<string, unknown>) => {
    const result = (await client.callTool({ name, arguments: { agent_session: "ses_sync", agent_host: "claude-code", ...args } })) as { isError?: boolean; content: { text: string }[]; structuredContent: Record<string, any> };
    if (result.isError) throw new Error(result.content[0]!.text);
    return result.structuredContent;
  };
  const sent = await call("send_message", { project_path: project, body: BODY, agent_name: "Claude" });
  const ask = (messageId: string, body: Record<string, unknown>) =>
    fetch(`http://127.0.0.1:${server.port}/api/inbox/messages/${messageId}/ask-in-place`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const thread = async () => { const got = (await (await fetch(`http://127.0.0.1:${server.port}/api/inbox/threads/${sent.thread_id}`)).json()) as any; return got.thread as { messages: Record<string, any>[] }; };
  return { call, ask, thread, messageId: sent.message_id as string, threadId: sent.thread_id as string };
}

test("an in-place question reaches the agent and a patch answers it in the message, keeping the original", async () => {
  const w = await world();
  const asked = await w.ask(w.messageId, { quote: "reconcile", question: "What does reconcile mean here?" });
  expect(asked.status).toBe(200);
  const { ask } = (await asked.json()) as { ask: Record<string, any> };
  expect(ask.in_place_ask).toEqual({ message_id: w.messageId, quote: "reconcile", question: "What does reconcile mean here?" });
  expect(ask.deliver_now_at).toBeTruthy();

  // The agent reads the question, with how to answer it.
  const read = await w.call("read_thread", { thread_id: w.threadId, format: "full", agent_host: undefined });
  const note = read.thread.messages.find((m: Record<string, any>) => m.id === ask.id);
  expect(note.body).toContain("What does reconcile mean here?");
  expect(note.body).toContain(`patch_message with message_id ${w.messageId}, ask_id ${ask.id}`);

  const patched = await w.call("patch_message", {
    message_id: w.messageId,
    ask_id: ask.id,
    find: "We reconcile the two caches nightly,",
    replace: "We reconcile the two caches nightly (compare them and keep the newer entry of each key),",
  });
  expect(patched).toEqual({ message_id: w.messageId, patch_id: "p1", ask_id: ask.id });

  const messages = (await w.thread()).messages;
  const message = messages.find((m) => m.id === w.messageId)!;
  expect(message.body).toContain("(compare them and keep the newer entry of each key)");
  expect(message.original_body).toBe(BODY);
  expect(message.patches).toEqual([expect.objectContaining({ id: "p1", ask_id: ask.id, question: "What does reconcile mean here?", quote: "reconcile" })]);

  // One question takes one patch.
  await expect(w.call("patch_message", { message_id: w.messageId, ask_id: ask.id, find: "Sync is done.", replace: "Sync is done!" })).rejects.toThrow(/already_answered/);
});

test("only the session that wrote a message may patch it, and only text that is there once", async () => {
  const w = await world();
  await expect(w.call("patch_message", { message_id: w.messageId, find: "Sync is done.", replace: "x", agent_session: "ses_other" })).rejects.toThrow(/not_your_message/);
  await expect(w.call("patch_message", { message_id: w.messageId, find: "weekly", replace: "x" })).rejects.toThrow(/find_missing/);
  const asked = await w.ask(w.messageId, { quote: "", question: "?" });
  expect(asked.status).toBe(422);
});
