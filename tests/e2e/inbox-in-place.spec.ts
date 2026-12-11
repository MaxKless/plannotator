/**
 * In-place answers (packages/core/inbox-in-place.ts) in a real browser against the compiled binary: the person
 * selects words of an agent's message and asks about them with "Ask in place"; the words show as asked; the agent
 * (through `plannotator inbox mcp`) patches its message; the window draws the new text with the patched spot marked,
 * a hover shows the question and the change, and Show original brings back the message as first sent.
 *
 * Build the binary first (see inbox.spec.ts), then `bun run test:e2e:inbox`.
 */
import { expect, test, type Browser, type BrowserContext, type Page } from './inbox-test';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { SimAgent, scratchProject } from '../../scripts/inbox-sim';
import { inboxScratch, removeInboxScratch } from './inbox-scratch';
import { NO_BROWSER } from '../helpers/no-browser';
import { markTourDecided } from '../helpers/tour-decided';

const repo = resolve(__dirname, '../..');
const binary = resolve(process.env.PLANNOTATOR_E2E_BINARY ?? join(repo, '.local/plannotator'));

const BODY = ['Sync is merged behind `SYNC_V2`.', '', '- We reconcile the two caches nightly, so a stale read lasts a day at most.', '- A failed batch retries three times.'].join('\n');
const FIND = 'We reconcile the two caches nightly,';
const REPLACE = 'We reconcile the two caches nightly (compare every key and keep the newer write),';

let world: { context: BrowserContext; page: Page; claude: SimAgent; url: string; project: string };

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ browser }: { browser: Browser }) => {
  expect(existsSync(binary), `build the binary first: ${binary}`).toBe(true);
  const root = inboxScratch('plannotator-inbox-in-place-e2e-');
  const dataDir = join(root, 'data');
  markTourDecided(dataDir);
  const env = { PATH: process.env.PATH ?? '', HOME: root, PLANNOTATOR_RELAY_URL: 'http://127.0.0.1:9', PLANNOTATOR_DATA_DIR: dataDir, PLANNOTATOR_BROWSER: NO_BROWSER, PLANNOTATOR_INBOX_CONNECT: '0' };
  const started = spawnSync(binary, ['inbox', '--background'], { env, encoding: 'utf8', timeout: 60_000 });
  expect(started.status, started.stderr).toBe(0);
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  const claude = await SimAgent.connect({ binary, env, name: 'Claude', host: 'claude-code' });
  world = { context, page, claude, url: started.stdout.trim(), project: scratchProject(join(root, 'src'), 'notes-app') };
});

test.afterAll(async () => {
  try {
    await world?.claude.close().catch(() => {});
    await world?.context.close();
  } finally {
    await removeInboxScratch();
  }
});

test('ask in place, the agent patches its message, the spot shows the question and the change', async () => {
  const { page, claude, project } = world;
  const sent = await claude.send({ project_path: project, subject: 'Sync rewrite', thread: 'sync', body: BODY });
  const id = sent.message_id as string;
  await page.goto(`${world.url}#thread=${sent.thread_id}`);
  const body = page.locator(`[data-message-id="${id}"]`);
  await expect(body).toContainText('reconcile');

  // Select "reconcile", type the question, Ask in place: no comment is made, the words show as asked.
  await body.getByText('We reconcile the two caches').evaluate((el) => {
    const text = [...el.childNodes].find((n) => n.nodeType === Node.TEXT_NODE && n.textContent!.includes('reconcile')) as Text;
    const at = text.data.indexOf('reconcile');
    const range = document.createRange();
    range.setStart(text, at);
    range.setEnd(text, at + 'reconcile'.length);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
  });
  await page.locator('.annotation-toolbar').getByRole('button', { name: 'Comment' }).click();
  await page.locator('[data-comment-popover] textarea').fill("What does 'reconcile' mean here?");
  await page.locator('[data-comment-extra-action]').click();
  await expect(page.locator('[data-comment-popover]')).toHaveCount(0);
  await expect(body.locator('mark.annotation-highlight')).toHaveCount(0);
  await expect(page.locator('[data-in-place-mark="asked"]').first()).toBeVisible();

  // The agent reads the question and patches its message.
  const { thread } = await (claude as unknown as { call: (n: string, a: Record<string, unknown>) => Promise<Record<string, any>> }).call('read_thread', { thread_id: sent.thread_id, format: 'full' });
  const ask = (thread.messages as { id: string; in_place_ask?: { question: string } }[]).find((m) => m.in_place_ask)!;
  expect(ask.in_place_ask!.question).toBe("What does 'reconcile' mean here?");
  await (claude as unknown as { call: (n: string, a: Record<string, unknown>) => Promise<unknown> }).call('patch_message', { message_id: id, ask_id: ask.id, find: FIND, replace: REPLACE });

  // The new words show, marked; the question is no longer waiting; no new message in the thread.
  await expect(body).toContainText('compare every key and keep the newer write');
  const mark = page.locator('[data-in-place-mark="patch"]').first();
  await expect(mark).toBeVisible();
  await expect(page.locator('[data-in-place-mark="asked"]')).toHaveCount(0);
  await expect(page.locator('[data-message-article]')).toHaveCount(1);

  await mark.hover();
  const card = page.locator('[data-in-place-card="patch"]');
  await expect(card).toContainText("What does 'reconcile' mean here?");
  await expect(card.locator('ins')).toContainText('compare every key');

  // Leaving the spot closes the card. Show original: the message as first sent; Show current brings the patch back.
  await page.mouse.move(5, 5);
  await expect(card).toHaveCount(0);
  await page.locator('[data-in-place-original]').click();
  await expect(body).not.toContainText('compare every key');
  await page.locator('[data-in-place-original]').click();
  await expect(body).toContainText('compare every key');
});
