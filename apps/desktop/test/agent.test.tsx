// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { DesignDocument } from '@design-ai/design-schema';
import type {
  AgentInput,
  AgentProgress,
  AgentResult,
  DesignAiApi,
} from '../src/electron-preload/contract';
import { App, type StartLocalTask } from '../src/electron-render/App';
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

function input(value: string) {
  fireEvent.change(screen.getByRole('textbox', { name: '设计提示词' }), {
    target: { value },
  });
}

async function launch(document: DesignDocument = design) {
  const canvas = new TestCanvasRegistry();
  const taskRef = createRef<StartLocalTask>();
  const runs: { input: AgentInput; finish: (outcome: AgentResult) => void }[] =
    [];
  const listeners = new Set<(event: AgentProgress) => void>();
  const stop = vi.fn<DesignAiApi['stopAgent']>(async () => {});
  const canPublish = vi.fn<DesignAiApi['canPublishTask']>(async () => true);
  const save = vi.fn<DesignAiApi['saveDesignFile']>(async ({ filePath }) => ({
    status: 'saved',
    filePath: filePath!,
    fingerprint: 'saved',
  }));
  const closed = vi.fn();
  let close!: () => void;
  let receive: Parameters<DesignAiApi['onTaskRequest']>[0];
  let name = 'A.json';
  vi.stubGlobal('designAi', {
    runAgent(input) {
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
  } satisfies Partial<DesignAiApi>);
  render(
    <App
      taskRef={taskRef}
      openDesignFile={async () => ({
        status: 'opened',
        filePath: '/design/' + name,
        document: structuredClone(document),
      })}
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
      return {
        ...run,
        progress(type: AgentProgress['type'], text: string) {
          act(() =>
            listeners.forEach((listener) => listener({ binding, type, text })),
          );
        },
        async complete(reply: string) {
          await act(async () => run.finish({ status: 'completed', reply }));
        },
        async submit(operations: unknown[]) {
          const result = await receive({
            requestId: crypto.randomUUID(),
            command: 'batch-design',
            payload: { ...binding, operations },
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
    selection: [],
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

const resize = (width: number) => [
  { type: 'update', id: 'button', properties: { width } },
];

it('发送提交有效输入，保留非法草稿，已有写入任务时说明原因', async () => {
  const user = userEvent.setup();
  const app = await launch();
  act(() => app.canvas.engine!.tap('button'));
  input('检查登录按钮');
  const opacity = screen.getByLabelText('不透明度');
  opacity.focus();
  fireEvent.change(opacity, { target: { value: '130' } });
  await user.click(button('发送提示词'));
  expect(app.runs).toHaveLength(0);
  expect(opacity).toHaveFocus();
  expect(opacity).toHaveValue(130);
  expect(screen.getByTestId('input-notice')).toHaveTextContent('输入无效');
  fireEvent.change(opacity, { target: { value: '80' } });
  await user.click(button('发送提示词'));
  expect(app.runs).toHaveLength(1);
  expect(app.runs[0].input.selection).toEqual(['button']);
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

it('发送后切换选区不改变指代，删除原选区后仍能顶层新增，整轮撤销与重做', async () => {
  const app = await launch();
  act(() => app.canvas.engine!.tap('button'));
  const run = app.send('删除它，再添加说明');
  act(() => app.canvas.engine!.tap('title'));
  expect(run.input.selection).toEqual(['button']);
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
  const next = app.send('检查这些元素');
  expect(next.input.selection).toEqual(['title', 'button']);
  expect(next.input.binding.taskId).not.toBe(run.input.binding.taskId);
  expect(record()).not.toHaveTextContent('删除它');
  await act(async () => {
    expect(await next.submit(resize(180))).toMatchObject({ success: true });
    expect(await next.submit(resize(120))).toMatchObject({ success: true });
  });
  await next.complete('宽度已修改');
  expect(record()).toHaveTextContent('设计稿无变化');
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
  expect(record()).toHaveTextContent('已保留本轮已提交的修改');
  expect(screen.getByText('撤销')).toBeEnabled();
  expect(button('发送提示词')).toBeEnabled();
  expect(app.width()).toBe(150);
});

it('停止时撤销未发布的批次并立即重发，旧进度、清理和答复不干扰新轮', async () => {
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
  const pending = first.submit(resize(200));
  await started.promise;
  const queued = first.submit(resize(205));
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
});

it('两稿并行，前后台进度分别显示，关闭后台稿仅停止对应任务', async () => {
  const app = await launch();
  const first = app.send('A 的需求');
  await app.open('B.json');
  const second = app.send('B 的需求');
  first.progress('message', '查看 A 稿');
  second.progress('message', '查看 B 稿');
  expect(record()).toHaveTextContent('查看 B 稿');
  expect(record()).not.toHaveTextContent('查看 A 稿');
  await act(async () => screen.getByRole('tab', { name: 'A.json' }).click());
  expect(record()).toHaveTextContent('查看 A 稿');
  await act(async () => button('关闭 B.json').click());
  expect(app.stop).toHaveBeenCalledExactlyOnceWith(second.input.binding);
  await second.complete('B 已关闭');
  expect(button('停止')).toBeEnabled();
  await first.complete('A 已完成');
  expect(record()).toHaveTextContent('A 已完成');
  expect(record()).not.toHaveTextContent('B 已关闭');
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
