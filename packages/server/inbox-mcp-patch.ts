/**
 * In-place answers for agents: the `patch_message` tool (the `plannotator_inbox` action of that name, and
 * `plannotator inbox call patch_message`). The agent answers the person's in-place question by patching its own
 * message (`InboxStore.patchMessage`); the window shows the change where it landed, with the question that asked it.
 */

import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod";
import type { InboxStore } from "@plannotator/shared/inbox/store";
import { guarded, okComplete } from "./inbox-mcp-result";

export const INBOX_PATCH_DESCRIPTION =
  "Patch your own message in place: replace exact text of it (find, once in the message) with new text. Use it to answer the person's in-place question (ask_id) where they asked, or to fix your message. The original stays kept and the person sees the change highlighted.";

export function registerInboxPatchTool(server: McpServer, context: { store: InboxStore }): void {
  server.registerTool(
    "patch_message",
    {
      title: "Patch a message in place",
      description: INBOX_PATCH_DESCRIPTION,
      inputSchema: z
        .object({
          message_id: z.string().describe("Your message to patch."),
          ask_id: z.string().optional().describe("The in-place question this answers (its id, from the question)."),
          find: z.string().describe("Exact text of your message to replace; it must appear once."),
          replace: z.string().describe("The new text (markdown): the old text with the answer worked in, or followed by it."),
          agent_session: z.string().optional().describe("Session id (filled by the connection)."),
          agent_host: z.string().optional().describe("Agent host (filled by the connection)."),
        })
        .strict(),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (input) =>
      guarded(async () => {
        const { message, patch } = context.store.patchMessage(input.message_id.trim(), {
          ask_id: input.ask_id,
          find: input.find,
          replace: input.replace,
          session: input.agent_session ?? null,
        });
        const answered = patch.ask_id ? `, answering ${patch.ask_id}` : "";
        return okComplete(`Message ${message.id} patched in place${answered}. The person sees the change highlighted.`, {
          message_id: message.id,
          patch_id: patch.id,
          ask_id: patch.ask_id,
        });
      }),
  );
}
