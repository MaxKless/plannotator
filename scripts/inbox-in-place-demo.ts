/**
 * Records a short video of in-place answers (packages/core/inbox-in-place.ts) against the compiled binary in a
 * scratch data dir: an agent's report, the person selects a word and asks about it in place, a scripted agent
 * patches the message, and the patched spot glows; a hover shows the question and the change.
 *
 *   bun scripts/inbox-in-place-demo.ts --binary .local/plannotator --out .local/in-place-demo [--theme dark]
 *
 * Writes <out>/in-place.webm and stills of each step. Never touches the person's Inbox: the scratch HOME and data
 * dir are made here and removed after.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium, type Page } from '@playwright/test';
import { SimAgent, scratchProject } from './inbox-sim';
import { NO_BROWSER } from '../tests/helpers/no-browser';
import { markTourDecided } from '../tests/helpers/tour-decided';
import { inboxScratch, removeInboxScratch } from '../tests/e2e/inbox-scratch';

const arg = (name: string, fallback: string) => {
  const at = process.argv.indexOf(`--${name}`);
  return at >= 0 ? process.argv[at + 1]! : fallback;
};
const binary = resolve(arg('binary', '.local/plannotator'));
const out = resolve(arg('out', '.local/in-place-demo'));
const theme = arg('theme', 'light') as 'light' | 'dark';

const BODY = [
  'The sync rewrite is merged behind `SYNC_V2`, and staging has run it for two days without a single conflict report.',
  '',
  '## What changed',
  '',
  '- Writes go to the local cache first and reach the server in batches every 5 seconds.',
  '- We reconcile the two caches nightly, so a stale read lasts a day at most.',
  '- A failed batch retries three times, then parks in the outbox where the client shows it.',
  '',
  '## Next',
  '',
  'I will turn the flag on for 10% of users on Monday and watch the conflict rate. Nothing needs you before then.',
].join('\n');

const QUESTION = "What does 'reconcile' mean here?";
const FIND = 'We reconcile the two caches nightly, so a stale read lasts a day at most.';
const REPLACE =
  'We reconcile the two caches nightly (compare every key on both sides and keep the newer write; ties go to the server), so a stale read lasts a day at most.';

/** SimAgent's MCP call, for the tools it has no helper for. */
const agentCall = (agent: SimAgent, name: string, args: Record<string, unknown>) => (agent as unknown as { call: (n: string, a: Record<string, unknown>) => Promise<Record<string, any>> }).call(name, args);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Glides the mouse to a point, as a hand would, so the video shows where it goes. */
async function glide(page: Page, x: number, y: number, steps = 25) {
  await page.mouse.move(x, y, { steps });
}

async function wordBox(page: Page, messageId: string, phrase: string) {
  return page.evaluate(
    ({ id, words }) => {
      const root = document.querySelector(`[data-message-id="${id}"]`)!;
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
        const at = n.data.indexOf(words);
        if (at < 0) continue;
        const range = document.createRange();
        range.setStart(n, at);
        range.setEnd(n, at + words.length);
        const r = range.getBoundingClientRect();
        return { x1: r.left + 1, x2: r.right - 1, y: r.top + r.height / 2 };
      }
      return null;
    },
    { id: messageId, words: phrase },
  );
}

async function main() {
  const root = inboxScratch('plannotator-in-place-demo-');
  const dataDir = join(root, 'data');
  markTourDecided(dataDir);
  const env = { PATH: process.env.PATH ?? '', HOME: root, PLANNOTATOR_RELAY_URL: 'http://127.0.0.1:9', PLANNOTATOR_DATA_DIR: dataDir, PLANNOTATOR_BROWSER: NO_BROWSER, PLANNOTATOR_INBOX_CONNECT: '0' };
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const started = spawnSync(binary, ['inbox', '--background'], { env, encoding: 'utf8', timeout: 60_000 });
  if (started.status !== 0) throw new Error(started.stderr);
  const url = started.stdout.trim();
  const project = scratchProject(join(root, 'src'), 'notes-app');
  const claude = await SimAgent.connect({ binary, env, name: 'Claude', host: 'claude-code' });
  const sent = await claude.send({ project_path: project, subject: 'Sync rewrite: merged behind SYNC_V2', thread: 'sync rewrite', body: BODY });
  const id = sent.message_id as string;

  const browser = await chromium.launch();
  const size = { width: 1280, height: 760 };
  const context = await browser.newContext({ viewport: size, colorScheme: theme, recordVideo: { dir: out, size }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  await page.goto(`${url}#thread=${sent.thread_id}`);
  const body = page.locator(`[data-message-id="${id}"]`);
  await body.waitFor();
  // The browser-notifications tip is about this scratch browser, not the feature.
  await page.getByRole('button', { name: 'Hide' }).first().click({ timeout: 3000 }).catch(() => {});
  await sleep(1500);
  await page.screenshot({ path: join(out, '01-report.png') });

  // Select "reconcile" and open the comment box.
  const box = (await wordBox(page, id, 'reconcile'))!;
  await glide(page, box.x1 - 40, box.y + 30);
  await glide(page, box.x1, box.y, 15);
  await page.mouse.down();
  await page.mouse.move(box.x2, box.y, { steps: 12 });
  await page.mouse.up();
  await sleep(700);
  const comment = page.locator('.annotation-toolbar').getByRole('button', { name: 'Comment' });
  const cb = (await comment.boundingBox())!;
  await glide(page, cb.x + cb.width / 2, cb.y + cb.height / 2, 20);
  await sleep(250);
  await comment.click();
  const composer = page.locator('[data-comment-popover] textarea');
  await composer.waitFor();
  await composer.pressSequentially(QUESTION, { delay: 45 });
  await sleep(500);
  const ask = page.locator('[data-comment-extra-action]');
  const ab = (await ask.boundingBox())!;
  await glide(page, ab.x + ab.width / 2, ab.y + ab.height / 2, 20);
  await page.screenshot({ path: join(out, '02-ask.png') });
  await sleep(400);
  await ask.click();
  await sleep(300);
  await glide(page, size.width - 120, size.height - 140, 30);

  // The question is marked as asked while the agent works.
  await page.locator('[data-in-place-mark="asked"]').first().waitFor({ timeout: 10_000 });
  await sleep(1800);
  await page.screenshot({ path: join(out, '03-asked.png') });

  // The scripted agent: reads the thread, finds the question, patches its message.
  const thread = await agentCall(claude, 'read_thread', { thread_id: sent.thread_id, format: 'full' });
  const note = (thread.thread.messages as { id: string; in_place_ask?: unknown }[]).find((m) => m.in_place_ask);
  if (!note) throw new Error('the in-place question did not reach the agent');
  await agentCall(claude, 'patch_message', { message_id: id, ask_id: note.id, find: FIND, replace: REPLACE });

  // The patched spot glows, then settles.
  await page.locator('[data-in-place-mark="patch"]').first().waitFor({ timeout: 10_000 });
  await sleep(900);
  await page.screenshot({ path: join(out, '04-patched.png') });
  await sleep(2200);

  // Hover shows the question and the change.
  const mark = (await page.locator('[data-in-place-mark="patch"]').first().boundingBox())!;
  await glide(page, mark.x + Math.min(120, mark.width / 2), mark.y + mark.height / 2, 30);
  await page.locator('[data-in-place-card]').waitFor({ timeout: 5000 });
  await sleep(2600);
  await page.screenshot({ path: join(out, '05-hover.png') });

  // Show original, then back: off the spot first, so its card closes.
  await glide(page, mark.x + mark.width + 60, mark.y - 60, 20);
  await sleep(500);
  const original = page.locator('[data-in-place-original]');
  const ob = (await original.boundingBox())!;
  await glide(page, ob.x + ob.width / 2, ob.y + ob.height / 2, 30);
  await sleep(300);
  await original.click();
  await sleep(2000);
  await page.screenshot({ path: join(out, '06-original.png') });
  await original.click();
  await sleep(1500);

  const video = page.video();
  await context.close();
  await browser.close();
  await claude.close().catch(() => {});
  const path = await video?.path();
  if (path) renameSync(path, join(out, 'in-place.webm'));
  await removeInboxScratch();
  console.log(readdirSync(out).join('\n'));
}

try {
  await main();
} finally {
  await removeInboxScratch();
}
