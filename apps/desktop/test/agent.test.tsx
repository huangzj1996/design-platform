// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
  waitFor,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef } from 'react';
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import type { DesignDocument } from '@design-ai/design-schema';
import type {
  AgentInput,
  AgentProgress,
  AgentResult,
  DesignAiApi,
} from '../src/electron-preload/contract';
import { App, type StartLocalTask } from '../src/electron-render/App';
import {
  publicPrompt,
  type AttemptEvent,
  type TurnEvent,
} from '../src/electron-preload/conversations';
import { ConversationStore } from '../src/electron-main/conversation-store';
import {
  changesBetween,
  historyContext,
} from '../src/electron-main/mcp/agent-history';
import { emptySession } from '../src/electron-render/workspace';
import { findSceneNode, TestCanvasRegistry } from './test-canvas-engine';

afterEach(() => {
  cleanup();
  // cspell:ignore unstub
  vi.unstubAllGlobals();
});

const design: DesignDocument = {
  version: 2,
  variables: {},
  children: [
    { id: 'button', type: 'frame', width: 120, height: 40, name: '登录' },
    { id: 'title', type: 'text', textStyle: { content: '欢迎' } },
  ],
};

function button(name: string) {
  return screen.getByRole('button', { name });
}

function record() {
  return screen.getByRole('region', { name: 'Codex 运行记录' });
}

it('区分模型回复、部分复查和未核实区域，说明工具证据不足', async () => {
  const app = await launch();
  const run = app.send('只检查订单页');
  run.progress('review', '分页已核实。购买按钮未核实，截图资源不完整。');
  await run.complete('建议检查图片资源');
  const log = within(record());
  expect(log.getByRole('note', { name: '视觉检查' })).toHaveTextContent(
    '购买按钮未核实，截图资源不完整',
  );
  expect(log.getByText('建议检查图片资源')).toBeVisible();
  expect(log.getByText('设计稿无变化')).toBeVisible();
});

function input(value: string) {
  fireEvent.change(screen.getByRole('textbox', { name: '设计提示词' }), {
    target: { value },
  });
}

async function launch(
  document: DesignDocument = design,
  store?: ConversationStore,
  initial = 'A.json',
) {
  const canvas = new TestCanvasRegistry();
  const taskRef = createRef<StartLocalTask>();
  const runs: { input: AgentInput; finish: (outcome: AgentResult) => void }[] =
    [];
  const listeners = new Set<(event: AgentProgress) => void>();
  const detail = vi.fn<DesignAiApi['toolDetail']>();
  const stop = vi.fn<DesignAiApi['stopAgent']>(async () => {});
  const canPublish = vi.fn<DesignAiApi['canPublishTask']>(async () => true);
  const root = store && mkdtempSync(path.join(tmpdir(), 'conversation-app-'));
  const file = (name: string) =>
    root ? path.join(root, name) : '/design/' + name;
  const save = vi.fn<DesignAiApi['saveDesignFile']>(async ({ filePath }) => ({
    status: 'saved',
    filePath: filePath ?? file('A.json'),
    fingerprint: 'saved',
  }));
  const closed = vi.fn();
  let close!: () => void;
  let receive: Parameters<DesignAiApi['onTaskRequest']>[0];
  let name = initial;
  if (root) {
    for (const name of ['A.json', 'B.json'])
      writeFileSync(file(name), JSON.stringify(document));
    onTestFinished(() => rmSync(root, { recursive: true }));
  }
  vi.stubGlobal('designAi', {
    publicPrompt,
    history: store ? async (command) => store.history(command) : undefined,
    writeHistory(command) {
      if (command.type === 'draft')
        store?.draft(command.sessionId, command.id, command.text);
      if (command.type === 'collaboratorLimit')
        store?.setCollaboratorLimit(
          command.sessionId,
          command.id,
          command.limit,
        );
      if (command.type === 'elements')
        store?.elementsChanged(command.sessionId, command.changes);
      if (command.type === 'finish' && store) {
        const { taskId } = command.binding;
        const { input } = runs.find(
          (run) => run.input.binding.taskId === taskId,
        )!;
        const changes = command.document
          ? changesBetween(input.document, command.document)
          : [];
        store.finish(taskId, command.outcome, changes, !!command.document);
      }
      if (command.type === 'release') store?.release(command.sessionId);
    },
    toolDetail: detail,
    runAgent(input) {
      if (input.conversationId)
        store?.begin(
          input.binding.sessionId,
          input.conversationId,
          input.binding.taskId,
          input.prompt,
        );
      listeners.forEach((listener) =>
        listener({
          binding: input.binding,
          type: 'phase',
          text: '正在启动本地 Codex',
        }),
      );
      const result = Promise.withResolvers<AgentResult>();
      runs.push({ input, finish: result.resolve });
      return result.promise;
    },
    stopAgent: stop,
    onAgentProgress(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    onTaskRequest(listener) {
      receive = listener;
      return () => {};
    },
    canPublishTask: canPublish,
    confirmExternalWrite: () => true,
  } satisfies Partial<DesignAiApi>);
  render(
    <App
      taskRef={taskRef}
      openDesignFile={async () =>
        name.endsWith('.pen')
          ? {
              status: 'imported',
              sourcePath: file(name),
              document: structuredClone(document),
              warnings: [],
            }
          : {
              status: 'opened',
              filePath: file(name),
              document: structuredClone(document),
            }
      }
      saveDesignFile={save}
      loadSession={async () => emptySession}
      saveSession={async () => {}}
      subscribeCloseRequest={(listener) => {
        close = listener;
        return () => {};
      }}
      confirmClose={closed}
      createCanvasEngine={canvas.factory}
      saveDelayMs={60000}
    />,
  );
  async function open(file: string) {
    name = file;
    await act(async () => screen.getAllByText('打开设计稿')[0].click());
  }
  await open(name);
  return {
    canvas,
    taskRef,
    runs,
    detail,
    stop,
    canPublish,
    open,
    close,
    closed,
    save,
    send(prompt: string) {
      input(prompt);
      fireEvent.click(button('发送提示词'));
      expect(runs.at(-1)?.input.prompt).toBe(prompt);
      const run = runs.at(-1)!;
      const { binding } = run.input;
      function emit(event: TurnEvent | { type: 'phase'; text: string }) {
        if (event.type !== 'phase') store?.event(binding.taskId, event);
        act(() =>
          listeners.forEach((listener) => listener({ ...event, binding })),
        );
      }
      return {
        ...run,
        emit,
        progress(
          type: Exclude<AgentProgress['type'], 'attempt' | 'subtask'>,
          text: string,
        ) {
          emit(
            type === 'tool'
              ? {
                  type,
                  text,
                  id: crypto.randomUUID(),
                  status: 'completed',
                }
              : { type, text },
          );
        },
        async complete(reply: string) {
          await act(async () => run.finish({ status: 'completed', reply }));
        },
        async submit(operations: unknown[], assignmentId?: string) {
          const result = await receive({
            requestId: crypto.randomUUID(),
            command: 'batch-design',
            payload: {
              ...binding,
              operations,
              assignment: assignmentId
                ? { assignmentId, elementIds: ['button'] }
                : undefined,
            },
          });
          return 'batch' in result ? result.batch : result;
        },
      };
    },
    width() {
      return findSceneNode(canvas.engine!.scene, 'button').box.width;
    },
  };
}

it('空白稿直接发送，公开回复和工具名称可见，设计稿变化独立核对', async () => {
  const app = await launch({ version: 2, children: [], variables: {} });
  const run = app.send('  有哪些顶层元素？  ');
  expect(run.input).toEqual({
    binding: expect.any(Object),
    revision: expect.any(Number),
    prompt: '  有哪些顶层元素？  ',
    conversationId: expect.any(String),
    collaboratorLimit: 5,
    document: expect.objectContaining({ children: [] }),
  });
  expect(record()).toHaveTextContent('有哪些顶层元素？');
  expect(screen.getByText('正在启动本地 Codex')).toBeVisible();
  run.progress('phase', '等待模型响应');
  expect(screen.getByText('等待模型响应')).toBeVisible();
  run.progress('phase', '正在重新连接模型');
  expect(screen.queryByText('等待模型响应')).not.toBeInTheDocument();
  expect(screen.getByText('正在重新连接模型')).toBeVisible();
  run.progress('tool', 'get_editor_state');
  expect(screen.queryByText('正在重新连接模型')).not.toBeInTheDocument();
  run.progress('message', '正在查看当前稿');
  expect(record()).toHaveTextContent('正在查看当前稿');
  expect(record()).toHaveTextContent('get_editor_state');
  await run.complete('当前设计稿为空');
  expect(record()).toHaveTextContent('当前设计稿为空');
  expect(record()).toHaveTextContent('设计稿无变化');
  expect(screen.getByText('撤销')).toBeDisabled();
  expect(app.stop).not.toHaveBeenCalled();
});

it('主进程在异步许可发出后终止任务，旧许可不能提交', async () => {
  const app = await launch();
  const run = app.send('改宽度');
  vi.spyOn(window.designAi!, 'confirmExternalWrite').mockReturnValueOnce(false);
  await act(async () => {
    await expect(run.submit(resize(200))).rejects.toThrow('TASK_INACTIVE');
  });
  expect(app.width()).toBe(120);
});

const resize = (width: number) => [
  { type: 'update', id: 'button', properties: { width } },
];

it('主进程未接纳需求时，保留图层面板和草稿，不插入未保存的失败轮次', async () => {
  const app = await launch();
  fireEvent.click(button('图层'));
  const run = vi.spyOn(window.designAi!, 'runAgent').mockResolvedValueOnce({
    status: 'failed',
    error: '保存对话失败，请重新打开设计稿',
  });
  input('保留这一段');
  await act(async () => button('发送提示词').click());
  expect(screen.getByText('保存对话失败，请重新打开设计稿')).toBeVisible();
  expect(button('图层')).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByRole('textbox', { name: '设计提示词' })).toHaveValue(
    '保留这一段',
  );
  fireEvent.click(button('Agent'));
  expect(record()).not.toHaveTextContent('保留这一段');
  run.mockRestore();
  await app.send('重发').complete('收到');
  expect(record()).toHaveTextContent('收到');
});

it('发送提交有效输入，保留非法草稿，已有写入任务时说明原因', async () => {
  const user = userEvent.setup();
  const app = await launch();
  act(() => app.canvas.engine!.tap('button'));
  fireEvent.click(button('图层'));
  const dock = screen.getByRole('region', { name: '提示词面板' });
  expect(dock).toHaveTextContent('新对话');
  input('检查登录按钮');
  const opacity = screen.getByLabelText('不透明度');
  opacity.focus();
  fireEvent.change(opacity, { target: { value: '130' } });
  await user.click(button('发送提示词'));
  expect(app.runs).toHaveLength(0);
  expect(button('图层')).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByLabelText('设计提示词')).toHaveValue('检查登录按钮');
  expect(opacity).toHaveFocus();
  expect(opacity).toHaveValue(130);
  expect(screen.getByTestId('input-notice')).toHaveTextContent('输入无效');
  fireEvent.change(opacity, { target: { value: '80' } });
  await user.click(button('发送提示词'));
  expect(app.runs).toHaveLength(1);
  expect(screen.getByTestId('sidebar-tab-agent')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  expect(screen.getByLabelText('设计提示词')).toHaveValue('');
  expect(app.runs[0].input).not.toHaveProperty('selection');
  expect(screen.getByText('撤销')).toBeDisabled();
  await act(async () =>
    app.runs[0].finish({ status: 'completed', reply: '符合要求' }),
  );
  expect(record()).toHaveTextContent('设计稿无变化');
  expect(screen.getByText('撤销')).toBeEnabled();
  expect(screen.getByLabelText('不透明度')).toHaveValue(80);
  fireEvent.click(screen.getByText('撤销'));
  expect(screen.getByLabelText('不透明度')).not.toHaveValue(80);
  const other = await act(async () =>
    app.taskRef.current!({ taskId: 'other', targets: 'document' }),
  );
  if (!other.ok) throw new Error(other.error.message);
  expect(button('发送提示词')).toBeDisabled();
  expect(screen.getByText(/当前设计稿已有写入任务/)).toBeVisible();
  act(() => other.complete());
  expect(button('发送提示词')).toBeEnabled();
});

it('单选和多选都不发送选区，按文字定位并保留整轮撤销与重做', async () => {
  const app = await launch();
  act(() => app.canvas.engine!.tap('button'));
  const run = app.send('删除登录按钮，再添加说明');
  act(() => app.canvas.engine!.tap('title'));
  expect(run.input).not.toHaveProperty('selection');
  await act(async () => {
    expect(await run.submit([{ type: 'delete', id: 'button' }])).toMatchObject({
      success: true,
    });
  });
  expect(app.canvas.engine!.scene!.roots).toHaveLength(1);
  await act(async () => {
    expect(
      await run.submit([
        {
          type: 'insert',
          parentId: null,
          ref: 'note',
          element: { type: 'text', textStyle: { content: '按钮已移除' } },
        },
      ]),
    ).toMatchObject({ success: true });
  });
  await run.complete('已添加说明');
  expect(app.canvas.engine!.scene!.roots.map((node) => node.text)).toEqual([
    '欢迎',
    '按钮已移除',
  ]);
  expect(record()).toHaveTextContent('设计稿已修改');
  fireEvent.click(screen.getByText('撤销'));
  expect(app.width()).toBe(120);
  expect(screen.getByText('撤销')).toBeDisabled();
  expect(screen.getByText('重做')).toBeEnabled();
  act(() => app.canvas.engine!.selectMany(['title', 'button']));
  const next = app.send('检查登录按钮和标题');
  expect(next.input).not.toHaveProperty('selection');
  expect(next.input.binding.taskId).not.toBe(run.input.binding.taskId);
  const [firstTurn, nextTurn] = within(record()).getAllByRole('article');
  expect(firstTurn).toHaveTextContent('删除登录按钮，再添加说明');
  expect(firstTurn).toHaveTextContent('已添加说明');
  expect(nextTurn).toHaveTextContent('检查登录按钮和标题');
  expect(nextTurn).not.toHaveTextContent('删除登录按钮');
  await act(async () => {
    expect(await next.submit(resize(180))).toMatchObject({ success: true });
    expect(await next.submit(resize(120))).toMatchObject({ success: true });
  });
  await next.complete('宽度已修改');
  expect(nextTurn).toHaveTextContent('设计稿无变化');
  fireEvent.click(screen.getByText('重做'));
  expect(app.canvas.engine!.scene!.roots.map((node) => node.text)).toEqual([
    '欢迎',
    '按钮已移除',
  ]);
});

it('批次被拒绝、重复设置或启动失败时给出各自结论，仍可发送', async () => {
  const app = await launch();
  const reject = app.send('尝试无效修改');
  await act(async () => {
    expect(
      await reject.submit([{ type: 'delete', id: 'unknown' }]),
    ).toMatchObject({ success: false });
  });
  reject.progress('error', '找不到元素');
  await reject.complete('未能删除指定元素');
  expect(record()).toHaveTextContent('找不到元素');
  expect(record()).toHaveTextContent('未能删除指定元素');
  expect(record()).toHaveTextContent('设计稿无变化');
  const same = app.send('宽度设为 120');
  await act(async () => {
    expect(await same.submit(resize(120))).toMatchObject({ success: true });
  });
  await same.complete('已符合要求');
  expect(record()).toHaveTextContent('已符合要求');
  expect(record()).toHaveTextContent('设计稿无变化');
  const fail = app.send('开始执行');
  await act(async () =>
    fail.finish({ status: 'failed', error: '无法启动 Codex' }),
  );
  expect(record()).toHaveTextContent('无法启动 Codex');
  expect(screen.getByText('撤销')).toBeDisabled();
  const idle = app.send('重新开始');
  await act(async () => {
    expect(await idle.submit(resize(150))).toMatchObject({ success: true });
    idle.finish({ status: 'timeout', error: '连续 5 分钟无活动' });
  });
  expect(record()).toHaveTextContent('连续 5 分钟无活动');
  expect(within(record()).getAllByRole('article')).toHaveLength(4);
  expect(within(record()).getAllByRole('article')[2]).toHaveTextContent(
    '无法启动 Codex',
  );
  expect(within(record()).getAllByRole('article')[3]).not.toHaveTextContent(
    '无法启动 Codex',
  );
  expect(record()).toHaveTextContent('已保留本轮已提交的修改');
  expect(screen.getByText('撤销')).toBeEnabled();
  expect(button('发送提示词')).toBeEnabled();
  expect(app.width()).toBe(150);
});

it.each([undefined, 'old'])(
  '停止时撤销未发布的批次并立即重发，旧进度、清理和答复不干扰新轮（分派 %s）',
  async (assignmentId) => {
    const app = await launch();
    const blocked = Promise.withResolvers<boolean>();
    const started = Promise.withResolvers<void>();
    const cleanup = Promise.withResolvers<void>();
    app.stop.mockReturnValueOnce(cleanup.promise);
    const first = app.send('旧任务');
    await act(async () => {
      expect(await first.submit(resize(160))).toMatchObject({ success: true });
    });
    app.canPublish.mockImplementationOnce(() => {
      started.resolve();
      return blocked.promise;
    });
    const pending = first.submit(resize(assignmentId ? 99 : 200), assignmentId);
    await started.promise;
    const queued = first.submit(resize(205), assignmentId);
    if (assignmentId)
      expect(app.canPublish).toHaveBeenLastCalledWith({
        ...first.input.binding,
        assignmentId,
      });
    fireEvent.click(button('停止'));
    expect(app.stop).toHaveBeenCalledExactlyOnceWith(first.input.binding);
    expect(record()).toHaveTextContent('已保留本轮已提交的修改');
    expect(app.width()).toBe(160);
    const next = app.send('新任务');
    first.progress('message', '过期的答复');
    await first.complete('过期的结果');
    await act(async () => {
      cleanup.resolve();
      blocked.resolve(true);
      expect(await pending).toMatchObject({
        success: false,
        error: { code: 'TASK_INACTIVE' },
      });
      expect(await queued).toMatchObject({
        success: false,
        error: { code: 'TASK_INACTIVE' },
      });
    });
    expect(record()).not.toHaveTextContent('过期');
    expect(button('停止')).toBeEnabled();
    expect(app.width()).toBe(160);
    await act(async () => {
      expect(await next.submit(resize(240))).toMatchObject({ success: true });
    });
    await next.complete('新宽度为 240');
    expect(app.width()).toBe(240);
    expect(record()).toHaveTextContent('新宽度为 240');
  },
);

function attempt(subtaskId: string, workerId: string): AttemptEvent {
  return {
    type: 'attempt',
    subtaskId,
    text: subtaskId,
    workerId,
    assignmentId: crypto.randomUUID(),
    startedAt: Date.now(),
    status: 'running',
  };
}

it('两稿并行，前后台进度分别显示，关闭后台稿仅停止对应任务', async () => {
  const app = await launch();
  const first = app.send('A 的需求');
  first.emit(attempt('导航', 'one'));
  await app.open('B.json');
  const second = app.send('B 的需求');
  expect(screen.queryByTestId('agent-running-count')).not.toBeInTheDocument();
  second.emit(attempt('列表', 'one'));
  second.emit(attempt('分页', 'two'));
  expect(screen.getByTestId('agent-running-count')).toHaveTextContent('2');
  first.progress('message', '查看 A 稿');
  second.progress('message', '查看 B 稿');
  expect(record()).toHaveTextContent('查看 B 稿');
  expect(record()).not.toHaveTextContent('查看 A 稿');
  await act(async () => screen.getByRole('tab', { name: 'A.json' }).click());
  expect(record()).toHaveTextContent('查看 A 稿');
  expect(screen.getByTestId('agent-running-count')).toHaveTextContent('1');
  await act(async () => button('关闭 B.json').click());
  expect(screen.getByTestId('agent-running-count')).toHaveTextContent('1');
  expect(app.stop).toHaveBeenCalledExactlyOnceWith(second.input.binding);
  await second.complete('B 已关闭');
  expect(button('停止')).toBeEnabled();
  await first.complete('A 已完成');
  expect(screen.queryByTestId('agent-running-count')).not.toBeInTheDocument();
  expect(record()).toHaveTextContent('A 已完成');
  expect(record()).not.toHaveTextContent('B 已关闭');
});

it('Agent 标签不计排队、暂停和待重试的工作，过期进度不会恢复人数', async () => {
  const app = await launch();
  const run = app.send('绘制订单页');
  const count = () => screen.queryByTestId('agent-running-count');
  const list = attempt('订单列表', 'one');
  const queued = {
    type: 'subtask',
    status: 'queued',
    subtaskId: '筛选区',
    text: '筛选区',
  } as const;
  run.emit(queued);
  run.emit(list);
  run.emit(list);
  expect(count()).toHaveTextContent('1');
  run.emit({ ...list, status: 'paused' });
  run.emit(list);
  expect(count()).not.toBeInTheDocument();
  const resumed = attempt('订单列表', 'two');
  run.emit(resumed);
  expect(count()).toHaveTextContent('1');
  run.emit({ ...resumed, status: 'failed' });
  run.emit({
    type: 'subtask',
    status: 'retrying',
    subtaskId: list.subtaskId,
    text: list.text,
  });
  expect(count()).not.toBeInTheDocument();
  const filter = attempt('筛选区', 'two');
  run.emit(filter);
  run.emit(resumed);
  expect(count()).toHaveTextContent('1');
  fireEvent.click(button('停止'));
  expect(count()).not.toBeInTheDocument();
  const next = app.send('只检查订单页');
  run.emit(filter);
  await run.complete('迟到结果');
  expect(count()).not.toBeInTheDocument();
  await next.complete('检查完毕');
  run.emit(list);
  expect(count()).not.toBeInTheDocument();
});

it('退出前停止两稿，保存失败只重试未保存的内容，不恢复旧任务', async () => {
  const app = await launch();
  const background = app.send('修改 A');
  await app.open('B.json');
  const active = app.send('修改 B');
  await act(async () => {
    expect(await background.submit(resize(180))).toMatchObject({
      success: true,
    });
    expect(await active.submit(resize(220))).toMatchObject({ success: true });
  });
  app.save.mockResolvedValueOnce({
    status: 'failed',
    filePath: '/design/B.json',
    errors: [{ code: 'file_write_error', path: '$', message: '磁盘已满' }],
  });
  act(app.close);
  expect(await screen.findByText('保存失败')).toBeVisible();
  expect(app.closed).not.toHaveBeenCalled();
  expect(app.stop).toHaveBeenCalledWith(active.input.binding);
  expect(app.stop).toHaveBeenCalledWith(background.input.binding);
  expect(app.stop.mock.invocationCallOrder[1]).toBeLessThan(
    app.save.mock.invocationCallOrder[0],
  );
  expect(await background.submit(resize(300))).toEqual({
    error: 'TASK_INACTIVE',
  });
  fireEvent.click(button('重试保存'));
  await waitFor(() => expect(app.closed).toHaveBeenCalledTimes(1));
  expect(app.runs).toHaveLength(2);
  expect(
    app.save.mock.calls.map(([input]) => {
      const frame = input.document.children[0];
      return [input.filePath, frame.type === 'frame' && frame.width];
    }),
  ).toEqual([
    ['/design/B.json', 220],
    ['/design/B.json', 220],
    ['/design/A.json', 180],
  ]);
});

it('中文组词、换行与重复按键不会误发，停止前写好的下一条仍要手动发出', async () => {
  const user = userEvent.setup();
  const app = await launch();
  const field = screen.getByLabelText('设计提示词');
  expect(screen.queryByRole('button', { name: '加速 6 倍' })).toBeNull();
  const limit = screen.getByRole('combobox', { name: '协作者人数上限' });
  expect(limit).toHaveValue('5');
  expect(
    within(limit)
      .getAllByRole('option')
      .map((item) => item.getAttribute('value')),
  ).toEqual(['1', '2', '3', '4', '5']);
  await user.selectOptions(limit, '1');
  expect(limit).toHaveValue('1');
  expect(button('使用本地 Codex 配置')).toBeDisabled();
  await user.type(field, '  {Enter}');
  await user.click(button('发送提示词'));
  expect(app.runs).toHaveLength(0);
  expect(field).toHaveValue('  ');
  expect(limit).toHaveValue('1');
  expect(screen.getByRole('alert')).toHaveTextContent('请输入设计需求');
  await user.clear(field);
  fireEvent.compositionStart(field);
  await user.keyboard('登录按钮');
  fireEvent.keyDown(field, { key: 'Enter' });
  fireEvent.compositionEnd(field);
  fireEvent.keyDown(field, { key: 'Enter', isComposing: true });
  fireEvent.keyDown(field, { key: 'Enter', keyCode: 229 });
  fireEvent.keyDown(field, { key: 'Enter', repeat: true });
  expect(app.runs).toHaveLength(0);
  expect(field).toHaveValue('登录按钮');
  await user.keyboard('{Shift>}{Enter}{/Shift}改为蓝色');
  expect(field).toHaveValue('登录按钮\n改为蓝色');
  expect(app.runs).toHaveLength(0);
  await user.keyboard('{Enter}');
  expect(app.runs).toHaveLength(1);
  expect(app.runs[0].input.prompt).toBe('登录按钮\n改为蓝色');
  expect(app.runs[0].input.collaboratorLimit).toBe(1);
  expect(field).toHaveValue('');
  await user.type(field, '再大一点{Enter}');
  expect(app.stop).not.toHaveBeenCalled();
  expect(app.runs).toHaveLength(1);
  await user.click(button('停止'));
  expect(field).toHaveValue('再大一点');
  expect(app.runs).toHaveLength(1);
  await user.keyboard('{Enter}');
  expect(app.runs).toHaveLength(2);
  expect(app.runs[1].input.prompt).toBe('再大一点');
  input('失败时保留');
  await act(async () =>
    app.runs[1].finish({ status: 'failed', error: '执行失败' }),
  );
  expect(field).toHaveValue('失败时保留');
  expect(app.runs).toHaveLength(2);
});

it('需求保留原文，公开回复按 Markdown 排版，可分别复制且不影响草稿或画布', async () => {
  const user = userEvent.setup();
  const app = await launch();
  const prompt = '# 文字 **原样**';
  const run = app.send(prompt);
  const reply = [
    '# 结果',
    '',
    '- **颜色**',
    '- `#185ADB`',
    '',
    '```json',
    '{"name":"登录"}',
    '```',
    '',
    '| 元素 | 宽度 |',
    '| --- | --- |',
    '| 登录 | 120 |',
    '',
    '<img src="https://example.invalid/x.png" onerror="alert(1)">',
    '',
    '![缩略图](https://example.invalid/external.png)',
  ].join('\n');
  run.progress('tool', 'batch_get');
  run.progress('message', reply);
  await run.complete(reply);
  input('还未发出');
  const history = within(record());
  expect(history.getByText(prompt)).toBeVisible();
  expect(history.getByRole('heading', { name: '结果' })).toBeVisible();
  expect(history.getAllByRole('listitem')).toHaveLength(2);
  expect(history.getByText('颜色', { selector: 'strong' })).toBeVisible();
  expect(history.getByText('#185ADB', { selector: 'code' })).toBeVisible();
  expect(
    history.getByText('{"name":"登录"}', { selector: 'pre code' }),
  ).toBeVisible();
  expect(history.getByRole('table')).toHaveTextContent('登录120');
  expect(record().querySelector('img')).toBeNull();
  await user.click(button('复制需求'));
  expect(await navigator.clipboard.readText()).toBe(prompt);
  button('复制回复').focus();
  await user.keyboard('{Enter}');
  expect(await navigator.clipboard.readText()).toBe(reply);
  expect(screen.getByLabelText('设计提示词')).toHaveValue('还未发出');
  expect(app.runs).toHaveLength(1);
  expect(app.width()).toBe(120);
  expect(screen.getByText('撤销')).toBeDisabled();
});

it('工具独立按需展开，缺失详情提示重试，截图释放后仍可查看警告', async () => {
  const app = await launch();
  const run = app.send('核对截图');
  run.progress('tool', 'get_screenshot');
  run.progress('tool', 'get_screenshot');
  await run.complete('截图已核对');
  const [first, second] = within(record()).getAllByRole('button', {
    name: /get_screenshot/,
  });
  expect(first).toHaveAttribute('aria-expanded', 'false');
  expect(second).toHaveAttribute('aria-expanded', 'false');
  expect(app.detail).not.toHaveBeenCalled();
  app.detail
    .mockResolvedValueOnce({
      args: { elementId: 'card' },
      durationMs: 32,
      result: { revision: 6 },
      screenshot: {
        width: 320,
        height: 128,
        scale: 2,
        warnings: ['图片未找到'],
      },
    })
    .mockRejectedValueOnce(new Error('文件不可用'));
  fireEvent.click(first);
  const details = await screen.findByTestId('agent-tool-detail');
  expect(details).toHaveTextContent('截图未保留');
  expect(details).toHaveTextContent('320 × 128');
  expect(details).toHaveTextContent('2x');
  expect(details).toHaveTextContent('图片未找到');
  expect(details).toHaveTextContent('32 ms');
  expect(details).toHaveTextContent('"elementId": "card"');
  expect(details).toHaveTextContent('"revision": 6');
  expect(app.detail).toHaveBeenCalledTimes(1);
  fireEvent.click(second);
  expect(await screen.findByRole('alert')).toHaveTextContent(
    '无法读取工具记录',
  );
  expect(app.detail.mock.calls[1][2]).not.toBe(app.detail.mock.calls[0][2]);
  fireEvent.click(first);
  expect(screen.queryByText('截图未保留')).not.toBeInTheDocument();
  expect(screen.getByRole('alert')).toBeVisible();
});

function launchWithHistory(initial?: string) {
  const store = new ConversationStore(':memory:');
  onTestFinished(() => store.close());
  return launch(design, store, initial);
}

it('首条进度到达前从标签栏停止，当前对话和新对话均可再次发送', async () => {
  const app = await launchWithHistory();
  vi.spyOn(window.designAi!, 'onAgentProgress').mockReturnValueOnce(() => {});
  const first = app.send('提前停止');
  const limit = screen.getByRole('combobox', { name: '协作者人数上限' });
  await userEvent.setup().selectOptions(limit, '2');
  expect(first.input.collaboratorLimit).toBe(5);
  fireEvent.click(button('停止 内置 Agent 对 A.json 的写入'));
  expect(record()).toHaveTextContent('已停止');
  expect(button('发送提示词')).toBeEnabled();
  expect(screen.getByLabelText('设计提示词')).toHaveValue('');
  expect(limit).toHaveValue('2');
  const retry = app.send('当前对话重发');
  expect(retry.input.collaboratorLimit).toBe(2);
  await retry.complete('收到');
  await act(async () => button('新建对话').click());
  const next = app.send('换个话题');
  await first.complete('迟到的结果');
  await next.complete('新回复');
  expect(record()).toHaveTextContent('新回复');
  expect(record()).not.toHaveTextContent('迟到的结果');
});

it('导入稿首次保存后关闭重开，保留输入框中已有的草稿', async () => {
  const app = await launchWithHistory('导入.pen');
  act(() => app.canvas.engine!.tap('button'));
  const opacity = screen.getByLabelText('不透明度');
  fireEvent.change(opacity, { target: { value: '80' } });
  fireEvent.blur(opacity);
  input('已有草稿');
  await act(async () => {
    fireEvent.keyDown(window, { key: 's', ctrlKey: true });
  });
  expect(screen.getByRole('tab', { name: 'A.json' })).toBeVisible();
  expect(screen.getByLabelText('设计提示词')).toHaveValue('已有草稿');
  await act(async () => button('关闭 A.json').click());
  await app.open('A.json');
  expect(screen.getByLabelText('设计提示词')).toHaveValue('已有草稿');
});

it('导入稿首次保存时保留运行中的任务，重开原生稿可查看保存后的对话和草稿', async () => {
  const app = await launchWithHistory('导入.pen');
  const running = app.send('调整登录按钮');
  await act(async () => {
    expect(await running.submit(resize(150))).toMatchObject({ success: true });
  });
  await act(async () => {
    fireEvent.keyDown(window, { key: 's', ctrlKey: true });
  });
  expect(screen.getByRole('tab', { name: 'A.json' })).toBeVisible();
  running.progress('message', '正在核对登录按钮');
  expect(record()).toHaveTextContent('正在核对登录按钮');
  expect(button('停止')).toBeEnabled();
  await act(async () => button('新建对话').click());
  expect(record()).not.toHaveTextContent('正在核对登录按钮');
  await act(async () => button('返回运行中的对话').click());
  expect(record()).toHaveTextContent('正在核对登录按钮');
  input('下一轮需求');
  await running.complete('按钮已调整');
  expect(record()).toHaveTextContent('按钮已调整');
  expect(screen.getByLabelText('设计提示词')).toHaveValue('下一轮需求');
  await app.send('保存后提问').complete('保存后回复');
  expect(screen.getByTestId('agent-title')).toHaveTextContent('保存后提问');
  input('保存后草稿');
  await act(async () => button('关闭 A.json').click());
  await app.open('A.json');
  expect(record()).toHaveTextContent('保存后回复');
  expect(screen.getByTestId('agent-title')).toHaveTextContent('保存后提问');
  expect(screen.getByLabelText('设计提示词')).toHaveValue('保存后草稿');
});

it('重命名回执到达前输入的新草稿在任务结束及重开后保留', async () => {
  const app = await launchWithHistory();
  const user = userEvent.setup();
  const run = app.send('核对按钮');
  const api = window.designAi!;
  const history = api.history;
  const pending = Promise.withResolvers<void>();
  vi.spyOn(api, 'history').mockImplementationOnce(async (command) => {
    const result = await history(command);
    await pending.promise;
    return result;
  });
  await user.click(screen.getByTestId('agent-title'));
  await user.click(button('重命名 核对按钮'));
  const name = screen.getByRole('textbox', { name: '对话名称' });
  await user.clear(name);
  await user.type(name, '登录页{Enter}');
  input('继续修复按钮');
  await act(async () => pending.resolve());
  await run.complete('已检查');
  expect(screen.getByLabelText('设计提示词')).toHaveValue('继续修复按钮');
  await act(async () => button('关闭 A.json').click());
  await app.open('A.json');
  expect(screen.getByLabelText('设计提示词')).toHaveValue('继续修复按钮');
});

it('后台任务结束和继续编辑当前草稿都按最近活动重排对话', async () => {
  const app = await launchWithHistory();
  const user = userEvent.setup();
  const first = app.send('先提问');
  await user.click(button('新建对话'));
  input('后写草稿');
  await first.complete('最后完成');
  await user.click(screen.getByTestId('agent-title'));
  const history = within(screen.getByRole('dialog', { name: '对话历史' }));
  expect(history.getAllByRole('listitem')[0]).toHaveTextContent('先提问');
  await user.keyboard('{Escape}');
  expect(screen.getByLabelText('设计提示词')).toHaveValue('后写草稿');
  input('继续编辑');
  await user.click(screen.getByTestId('agent-title'));
  expect(screen.getAllByRole('listitem')[0]).toHaveTextContent('新对话草稿');
});

it('连续发送超过一页后切换对话，仍能看到已读的第一轮', async () => {
  const app = await launchWithHistory();
  const user = userEvent.setup();
  for (let n = 1; n <= 21; n++)
    await app.send('第 ' + n + ' 轮').complete('完成 ' + n);
  expect(record()).toHaveTextContent('第 1 轮');
  await user.click(button('新建对话'));
  await user.click(screen.getByTestId('agent-title'));
  await user.click(button('第 1 轮'));
  expect(record()).toHaveTextContent('第 1 轮');
  await user.click(button('新建对话'));
  await user.click(screen.getByTestId('agent-title'));
  await user.click(button('删除 新对话'));
  await user.click(button('确认删除'));
  expect(record()).toHaveTextContent('第 1 轮');
});

it('同稿切换对话保留草稿、历史和运行归属，另一稿的同名对话互不影响', async () => {
  const user = userEvent.setup();
  const app = await launchWithHistory();
  const title = () => screen.getByTestId('agent-title');
  const field = () => screen.getByLabelText('设计提示词');
  const history = async () => {
    await user.click(title());
    return within(screen.getByRole('dialog', { name: '对话历史' }));
  };
  await user.click(button('新建对话'));
  const blank = await history();
  expect(blank.getAllByRole('button', { name: '新对话' })).toHaveLength(1);
  await user.click(blank.getByRole('button', { name: '新对话' }));
  input('先写草稿');
  await user.click(button('新建对话'));
  expect(field()).toHaveValue('');
  const prompt = '0123456789登录页面里需要调整主按钮背景配色';
  const first = app.send(prompt);
  const short = prompt.slice(0, 20);
  expect(title()).toHaveTextContent(short);
  input('接着改颜色');
  const topics = await history();
  expect(topics.getByRole('button', { name: '删除 ' + short })).toBeDisabled();
  await user.click(topics.getByRole('button', { name: '新对话' }));
  expect(field()).toHaveValue('先写草稿');
  first.progress('message', '正在改色');
  expect(record()).not.toHaveTextContent('正在改色');
  expect(button('发送提示词')).toBeDisabled();
  await user.type(field(), '，不发送{Enter}');
  expect(app.runs).toHaveLength(1);
  await user.click(button('返回运行中的对话'));
  expect(field()).toHaveValue('接着改颜色');
  expect(record()).toHaveTextContent('正在改色');
  await first.complete('已修改');
  const menu = await history();
  await user.click(menu.getByRole('button', { name: '重命名 ' + short }));
  const name = menu.getByRole('textbox', { name: '对话名称' });
  await user.clear(name);
  await user.type(name, '登录页{Enter}');
  expect(title()).toHaveTextContent('登录页');
  await user.click(button('切换左侧面板'));
  await user.click(button('切换左侧面板'));
  expect(field()).toHaveValue('接着改颜色');
  await app.open('B.json');
  expect(field()).toHaveValue('');
  input('另一稿草稿');
  await user.click(screen.getByRole('tab', { name: 'A.json' }));
  expect(field()).toHaveValue('接着改颜色');
  await user.click(button('图层'));
  expect(screen.getByRole('region', { name: '提示词面板' })).toHaveTextContent(
    '登录页',
  );
  await user.click(screen.getByTestId('sidebar-tab-agent'));
  const manage = await history();
  await user.click(manage.getByRole('button', { name: '删除 登录页' }));
  await user.click(manage.getByRole('button', { name: '取消' }));
  expect(title()).toHaveTextContent('登录页');
  await user.click(manage.getByRole('button', { name: '删除 登录页' }));
  await user.click(manage.getByRole('button', { name: '确认删除' }));
  expect(field()).toHaveValue('先写草稿，不发送');
  expect(record()).not.toHaveTextContent(prompt);
  const last = await history();
  await user.click(last.getByRole('button', { name: '删除 新对话' }));
  await user.click(last.getByRole('button', { name: '确认删除' }));
  expect(field()).toHaveValue('');
  expect(title()).toHaveTextContent('新对话');
  await user.click(screen.getByRole('tab', { name: 'B.json' }));
  expect(field()).toHaveValue('另一稿草稿');
  expect(app.runs).toHaveLength(1);
});

it('跨对话分批删除重建同 ID 元素时只保留其他元素的属性前值', async () => {
  const store = new ConversationStore(':memory:');
  onTestFinished(() => store.close());
  const user = userEvent.setup();
  const element = {
    type: 'rectangle' as const,
    x: 20,
    y: 40,
    width: 110,
    height: 50,
  };
  const id = 'rectangle-1';
  const app = await launch(
    {
      ...design,
      children: [...design.children, { ...element, id }],
    },
    store,
  );
  const first = app.send('调整宽度');
  await act(async () => {
    expect(
      await first.submit([
        ...resize(180),
        { type: 'update', id, properties: { width: 200 } },
      ]),
    ).toMatchObject({ success: true });
  });
  await first.complete('已调整');
  await user.click(button('新建对话'));
  const next = app.send('换一个矩形');
  const { sessionId } = first.input.binding;
  const context = (document: DesignDocument) =>
    historyContext(
      store.recent(sessionId, first.input.conversationId),
      document,
    );
  const remove = { type: 'delete', id };
  await act(async () => {
    expect(await next.submit([remove, remove])).toMatchObject({
      success: false,
    });
    expect(context(next.input.document)).toContain('110 → 200');
    expect(await next.submit([remove])).toMatchObject({ success: true });
    expect(
      await next.submit([
        {
          type: 'insert',
          parentId: null,
          ref: 'rect',
          element: { ...element, x: 400, width: 200 },
        },
      ]),
    ).toMatchObject({ success: true, references: { rect: id } });
  });
  await next.complete('已换');
  await user.click(screen.getByTestId('agent-title'));
  await user.click(button('调整宽度'));
  const follow = app.send('恢复原来的宽度');
  expect(follow.input.conversationId).toBe(first.input.conversationId);
  const prompt = context(follow.input.document);
  await follow.complete('已核对');
  expect(prompt).toContain('120 → 180');
  expect(prompt).not.toContain('110 → 200');
});

it('撤销迟到的子任务许可不会释放本轮写入权，接手者可以继续提交', async () => {
  const app = await launch();
  const run = app.send('调整登录按钮');
  const confirm = vi
    .spyOn(window.designAi!, 'confirmExternalWrite')
    .mockReturnValueOnce(false);
  await act(async () => {
    expect(await run.submit(resize(200), 'old')).toMatchObject({
      success: false,
      error: { code: 'TASK_INACTIVE' },
    });
  });
  expect(app.canPublish).toHaveBeenCalledWith({
    ...run.input.binding,
    assignmentId: 'old',
  });
  expect(confirm).toHaveBeenCalledWith({
    ...run.input.binding,
    assignmentId: 'old',
  });
  expect(app.width()).toBe(120);
  expect(button('停止')).toBeEnabled();
  await act(async () => {
    expect(await run.submit(resize(180), 'new')).toMatchObject({
      success: true,
      revision: 1,
    });
  });
  expect(app.width()).toBe(180);
  await run.complete('已调整');
  expect(screen.getByText('撤销')).toBeEnabled();
});
