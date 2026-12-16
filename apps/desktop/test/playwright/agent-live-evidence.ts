import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { parse } from 'smol-toml';
import { ask, evidence, expandSubtasks, stop } from './agent-ui';
import { expect } from './desktop';

export async function liveRequest(scenario: string, prompt: string) {
  const dir = process.env.DESIGN_AI_EVIDENCE;
  if (!dir) throw new Error('请设置 DESIGN_AI_EVIDENCE，保留验收结果');
  await mkdir(dir, { recursive: true });
  const home = process.env.CODEX_HOME || path.join(homedir(), '.codex');
  const config = parse(await readFile(path.join(home, 'config.toml'), 'utf8'));
  const hash = async (file: string) =>
    createHash('sha256')
      .update(
        await readFile(
          path.resolve(__dirname, '../../out/playwright/build', file),
        ),
      )
      .digest('hex');
  const request = {
    prompt,
    model: config.model,
    effort: config.model_reasoning_effort,
    main: await hash('main.cjs'),
    design: await hash('design/SKILL.md'),
    review: await hash('design-review/SKILL.md'),
  };
  await writeFile(
    path.join(dir, scenario + '.request.json'),
    JSON.stringify(request, null, 2),
    { flag: 'wx' },
  );
}

export async function liveTurn(page: Page, scenario: string, prompt: string) {
  const dir = process.env.DESIGN_AI_EVIDENCE!;
  const file = (suffix: string) => path.join(dir, scenario + suffix);
  const turn = page.getByTestId('agent-turn').last();
  const count = page.getByTestId('agent-running-count');
  const started = Date.now();
  const timeline: {
    ms: number;
    running: number;
    tools: string[];
    progress: string;
  }[] = [];
  await ask(page, prompt);
  await expect(stop(page)).toBeVisible();
  await expect
    .poll(
      async () => {
        const running = Number((await count.allTextContents())[0] ?? 0);
        const progress = (
          await turn.getByTestId('agent-subtasks').allTextContents()
        ).join();
        const tools = await turn.getByTestId('agent-tool').allTextContents();
        const last = timeline.at(-1);
        if (
          running !== last?.running ||
          progress !== last.progress ||
          tools.join() !== last.tools.join()
        ) {
          if (running > 0 && !timeline.some((row) => row.running === running))
            await evidence(page, scenario + '-running-' + running);
          timeline.push({ ms: Date.now() - started, running, progress, tools });
          await writeFile(
            file('.timeline.json'),
            JSON.stringify(timeline, null, 2),
          );
        }
        return stop(page).isHidden();
      },
      { timeout: 20 * 60_000, intervals: [250, 500] },
    )
    .toBe(true);
  if (await turn.getByTestId('agent-subtasks').count())
    await expandSubtasks(turn);
  const transcript = await turn.innerText();
  expect(transcript).not.toMatch(/data:image|Bearer \S+|[a-z]:\\Users\\/i);
  await writeFile(file('.txt'), transcript);
  const log = await readPublicTools(turn);
  await writeFile(file('.tools.json'), JSON.stringify(log, null, 2));
  return { turn, log, peak: Math.max(...timeline.map((row) => row.running)) };
}

export async function readPublicTools(turn: Locator) {
  const log = [];
  for (const tool of await turn.getByTestId('agent-tool').all()) {
    const name = await tool.innerText();
    const { actor, attempt } = await tool.evaluate((el) => {
      const selector = '[data-testid="agent-attempt"]';
      const section = el.closest(selector);
      if (!section) return { actor: '主智能体' };
      const attempts = el
        .closest('[data-testid="agent-turn"]')!
        .querySelectorAll(selector);
      const actor = section.querySelector('span')!.textContent!;
      return { actor, attempt: Array.from(attempts).indexOf(section) + 1 };
    });
    await tool.press('Enter');
    const detail = turn.getByTestId('agent-tool-detail');
    await expect(detail).toBeVisible();
    const details = await detail.locator('pre').allTextContents();
    const record = details.join('\n');
    expect(record).not.toMatch(
      /data:image|Bearer \S+|[a-z]:\\+Users\\+|"(?:token|reasoning|password|dataUrl)"/i,
    );
    log.push({
      actor,
      attempt,
      name,
      details: details.map(
        (value) => JSON.parse(value) as Record<string, unknown>,
      ),
    });
    await tool.press('Enter');
    await expect(detail).toHaveCount(0);
  }
  return log;
}

export function checkDrawing(log: Awaited<ReturnType<typeof liveTurn>>['log']) {
  const coordinator = log.filter((entry) => entry.actor === '主智能体');
  const workers = log.filter((entry) => entry.actor.includes('协作者'));
  expect(
    coordinator.some((entry) => entry.name.startsWith('batch_design')),
  ).toBe(false);
  expect(
    workers.some((entry) => entry.name.startsWith('review_checkpoint')),
  ).toBe(false);
  const frame = coordinator.findIndex(
    (entry) => entry.name === 'create_page_frame\n成功',
  );
  const first = coordinator.findIndex(
    (entry) => entry.name === 'delegate_task\n成功',
  );
  expect(frame).toBeGreaterThanOrEqual(0);
  expect(first).toBeGreaterThan(frame);
  const revisions = workers
    .filter((entry) => entry.name === 'batch_design\n成功')
    .map((entry) => entry.details[1].revision);
  expect(revisions.length).toBeGreaterThan(0);
  const checks = coordinator.filter(
    (entry) => entry.name === 'review_checkpoint\n成功',
  );
  expect(checks[0].details[0].action).toBe('start');
  expect(checks.at(-1)?.details[0].action).toBe('finish');
  const latest = Math.max(...revisions.map(Number));
  const review = coordinator.slice(
    coordinator.indexOf(checks.at(-2)!) + 1,
    coordinator.indexOf(checks.at(-1)!),
  );
  for (const tool of ['inspect_layout', 'get_screenshot']) {
    expect(
      review.some(
        (entry) =>
          entry.name === tool + '\n成功' &&
          entry.details[1].revision === latest,
      ),
    ).toBe(true);
  }
}
