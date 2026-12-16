// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, onTestFinished } from 'vitest';
import { ConversationStore } from '../src/electron-main/conversation-store';
import { observeTools } from '../src/electron-main/mcp/agent-history';
import type { AttemptEvent } from '../src/electron-preload/conversations';
import { AgentSubtasks } from '../src/electron-render/AgentSubtasks';

afterEach(cleanup);

it('排队和暂停都计入总数，分派后只更新对应子任务，整轮停止后不再等待', async () => {
  const user = userEvent.setup();
  const queued = {
    type: 'subtask',
    status: 'queued',
    subtaskId: 'list',
    text: '列表',
  } as const;
  const first = {
    ...queued,
    type: 'attempt',
    assignmentId: 'a',
    workerId: 'one',
    status: 'running',
    startedAt: 100,
  } as const;
  const waiting = { ...queued, subtaskId: 'filter', text: '筛选区' };
  const events = [
    queued,
    waiting,
    first,
    { ...first, status: 'paused', durationMs: 30 } as const,
  ];
  const turn = {
    taskId: 'turn',
    prompt: '绘制订单页',
    events,
    status: 'running',
  } as const;
  const detail = async () => undefined;
  const { rerender } = render(<AgentSubtasks turn={turn} detail={detail} />);
  await user.click(screen.getByRole('button', { name: /已完成 0\/2/ }));
  expect(screen.getByRole('button', { name: /列表.*已暂停/ })).toBeVisible();
  expect(screen.getByRole('button', { name: /筛选区.*排队中/ })).toBeVisible();
  rerender(
    <AgentSubtasks
      turn={{ ...turn, status: 'stopped', changed: false }}
      detail={detail}
    />,
  );
  expect(screen.getAllByRole('button', { name: /已停止/ })).toHaveLength(2);
});

it('重开后一次完成只计一项，重试和改派按次保留公开结果与脱敏工具记录', async () => {
  const user = userEvent.setup();
  const root = mkdtempSync(path.join(tmpdir(), 'design-ai-attempts-'));
  const filePath = path.join(root, '订单.json');
  writeFileSync(filePath, '{"version":2,"variables":{},"children":[]}');
  const db = path.join(root, 'conversations.sqlite');
  let store = new ConversationStore(db);
  onTestFinished(() => {
    store.close();
    rmSync(root, { recursive: true });
  });
  const open = { type: 'open', filePath, sessionId: 'one' } as const;
  const { current } = store.history(open);
  store.begin('one', current.id, 'first', '绘制订单列表');
  const first: AttemptEvent = {
    type: 'attempt',
    subtaskId: 'orders',
    text: '订单列表',
    assignmentId: 'a',
    workerId: 'worker-a',
    status: 'running',
    startedAt: 100,
  };
  store.event('first', first);
  const tool = observeTools(
    (event, detail) =>
      store.event('first', { ...event, assignmentId: 'a' }, detail),
    () => 'private-worker',
  );
  tool({
    id: 'batch-a',
    name: 'batch_design',
    args: { batchId: 'table', reasoning: '内部推理', note: 'private-worker' },
    status: 'failed',
    result: { error: { message: '超出范围 Bearer private-tool' } },
    durationMs: 15,
  });
  store.event('first', {
    ...first,
    status: 'failed',
    durationMs: 100,
    error: '列表未完成',
  });
  const retry: AttemptEvent = {
    ...first,
    assignmentId: 'b',
    workerId: 'worker-b',
    startedAt: 300,
  };
  store.event('first', retry);
  const done: AttemptEvent = {
    ...retry,
    status: 'completed',
    durationMs: 240,
    reply: '已补齐数据行',
  };
  store.event('first', done);
  store.event('first', done);
  store.finish(
    'first',
    { status: 'completed', reply: '订单列表已就绪' },
    [],
    false,
  );
  store.close();
  store = new ConversationStore(db);
  const { turns } = store.history(open);
  render(
    <AgentSubtasks
      turn={turns[0]}
      detail={async (id) => store.detail('one', current.id, id)}
    />,
  );
  await user.click(screen.getByRole('button', { name: /已完成 1\/1/ }));
  await user.click(screen.getByRole('button', { name: /订单列表.*已完成/ }));
  const attempts = screen.getAllByTestId('agent-attempt');
  expect(attempts).toHaveLength(2);
  expect(attempts[0]).toHaveTextContent(
    /协作者 1.*执行失败.*100 ms.*列表未完成/,
  );
  expect(attempts[1]).toHaveTextContent(
    /重试.*协作者 2.*已完成.*240 ms.*已补齐数据行/,
  );
  expect(attempts[1]).not.toHaveTextContent('batch_design');
  const log = within(attempts[0]);
  await user.click(log.getByRole('button', { name: /batch_design/ }));
  expect(await log.findByTestId('agent-tool-detail')).toHaveTextContent(
    '超出范围 [已隐藏]',
  );
  expect(attempts[0]).not.toHaveTextContent(/private-|内部推理/);
  expect(readFileSync(db, 'utf8')).not.toMatch(/private-|内部推理/);
});
