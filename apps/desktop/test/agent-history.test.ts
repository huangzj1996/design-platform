import type { DesignDocument, DesignElement } from '@design-ai/design-schema';
import { expect, it } from 'vitest';
import {
  changesBetween,
  historyContext,
  observeTools,
  sanitizeText,
} from '../src/electron-main/mcp/agent-history';
import type {
  ToolDetail,
  ToolEvent,
} from '../src/electron-preload/conversations';

function buttonPage(
  color: string,
  width = 120,
  title = '首页',
  name = '登录按钮',
): DesignDocument {
  const button: DesignElement = {
    id: 'submit',
    type: 'rectangle',
    name,
    width,
    height: 42,
    fill: [{ type: 'color', color }],
  };
  return {
    version: 2,
    variables: {},
    children: [
      { type: 'text', id: 'title', textStyle: { content: title } },
      { type: 'frame', id: 'form', children: [button] },
    ],
  };
}

it('只传最近十轮。短问答不补长度，长问答保留实际改色前值，切到同稿其他对话不复用', () => {
  const before = buttonPage('#008800');
  const after = buttonPage('#2255EE');
  const current = buttonPage('#2255EE', 154, '手动编辑过的标题');
  const turns = Array.from({ length: 12 }, (_, i) => ({
    prompt: '需求[' + i + ']',
    reply: '答复[' + i + ']',
    changes: [],
  }));
  const brief = historyContext(turns, current);
  expect(brief.length).toBeLessThan(1000);
  for (let i = 0; i < 12; i++) {
    expect(brief.includes(turns[i].prompt)).toBe(i >= 2);
    expect(brief.includes(turns[i].reply)).toBe(i >= 2);
  }
  const changed = {
    prompt: '改蓝' + '文'.repeat(2500),
    reply: '已改蓝' + '长'.repeat(2300),
    changes: changesBetween(before, after),
  };
  const enlarged = {
    prompt: '再大一点',
    reply: '已调整',
    changes: changesBetween(
      buttonPage('#2255EE', 120, '手动编辑过的标题'),
      current,
    ),
  };
  const context = historyContext([changed, enlarged], current);
  expect(context.length).toBeLessThanOrEqual(2000);
  expect(context.length).toBeGreaterThanOrEqual(1000);
  for (const word of [
    '改蓝',
    '已改蓝',
    '#008800',
    '#2255EE',
    '登录按钮',
    '120',
    '154',
    '再大一点',
  ])
    expect(context).toContain(word);
  expect(context).not.toContain('手动编辑过的标题');
  expect(historyContext([], current)).toBe('');
});

it('已删除、同 ID 换对象、撤销或删后重建时不把旧属性归给当前对象', () => {
  const original = buttonPage('#008800');
  const after = buttonPage('#2255EE');
  const change = {
    prompt: '改成蓝色',
    reply: '已将 submit 改为蓝色',
    changes: changesBetween(original, after),
  };
  const missing = { ...after, children: [] };
  for (const current of [
    missing,
    buttonPage('#2255EE', 120, '首页', '另一个按钮'),
  ]) {
    expect(historyContext([change], current)).not.toMatch(/#008800|submit/);
  }
  expect(historyContext([change], original)).not.toContain('#008800');
  const removed = {
    prompt: '删除',
    reply: '完成',
    changes: changesBetween(after, missing),
  };
  const created = {
    prompt: '重新生成',
    reply: '完成',
    changes: changesBetween(missing, after),
  };
  expect(historyContext([change, removed, created], after)).not.toContain(
    '#008800',
  );
  const manual = buttonPage('#EEEEEE');
  const latest = {
    prompt: '改回蓝色',
    reply: '完成',
    changes: changesBetween(manual, after),
  };
  const history = historyContext([change, latest], after);
  expect(history).toContain('#EEEEEE');
  expect(history).not.toContain('#008800');
});

it('同轮分批删掉旧元素再复用 ID 时，新元素不继承旧属性前值', () => {
  const before = buttonPage('#008800');
  const after = buttonPage('#2255EE');
  const changes = changesBetween(before, after, undefined, new Set(['submit']));
  const context = historyContext(
    [{ prompt: '换按钮', reply: '已换', changes }],
    after,
  );
  expect(context).not.toContain('#008800');
  expect(context).toContain('登录按钮 (submit) 新建');
});

it('常见设计文案和长需求保留原文，凭据及带前缀的密钥被隐藏', () => {
  const original = 'Basic typography. ' + 'title '.repeat(500);
  expect(sanitizeText(original)).toBe(original);
  const basic = btoa('user:pass');
  const safe = sanitizeText('Basic ' + basic + ' and Bearer my-token');
  expect(safe).not.toContain(basic);
  expect(safe).not.toContain('my-token');
  const secret = Buffer.alloc(32, 255).toString('base64url');
  expect(sanitizeText('我的凭据 ' + secret)).toBe('我的凭据 [已隐藏]');
});

it.each([
  '将主要按钮填充改为 design token: brand.primary，标题不变',
  '已应用 DesignToken="brand.primary" 和 spacing-token: 8px。',
  '保留类名 button-primary-color-on-brand-hover-outline',
])('保留普通设计文案 %s', (text) => {
  expect(sanitizeText(text)).toBe(text);
});

it('设计变量旁的凭据仍然隐藏，保留后续文案', () => {
  const secret = Buffer.alloc(32, 255).toString('base64url');
  const safe = sanitizeText(
    'design token: brand.primary，token=PRIVATE123456，标题不变。' +
      'accessToken: private-key；密码 password="private value"。' +
      `design token: ${secret}，design token: sk-abcdefghijklmn`,
  );
  expect(safe).toContain('design token: brand.primary，');
  expect(safe).toContain('，标题不变。');
  expect(safe).not.toMatch(/private|sk-/i);
  expect(safe).not.toContain(secret);
});

it('隐藏所有有效末位的 32 字节 MCP 令牌', () => {
  for (let last = 0; last < 16; last++) {
    const token = Buffer.alloc(32, last).toString('base64url');
    expect(sanitizeText(token)).toBe('[已隐藏]');
  }
});

it('插入和删除记录单个元素，不重复子树。有效移动保留父容器和顺序', () => {
  const page = buttonPage('#00AA00');
  const frame = page.children[1];
  if (frame.type !== 'frame') throw new Error('预期表单画框');
  const button = frame.children![0];
  const flat = {
    ...page,
    children: [page.children[0], { ...frame, children: [] }, button],
  };
  const moved = changesBetween(page, flat);
  expect(moved).toHaveLength(2);
  expect(moved).toContainEqual(
    expect.objectContaining({
      id: 'submit',
      property: 'parentId',
      before: 'form',
      after: null,
    }),
  );
  expect(moved).toContainEqual(
    expect.objectContaining({
      id: 'submit',
      property: 'index',
      before: 0,
      after: 2,
    }),
  );
  const created = changesBetween({ ...page, children: [] }, page);
  expect(created).toHaveLength(3);
  expect(created.find((c) => c.id === 'form')?.after).not.toHaveProperty(
    'children',
  );
  expect(created.find((c) => c.id === 'submit')?.after).toMatchObject({
    parentId: 'form',
    width: 120,
  });
  expect(changesBetween(page, { ...page, filePath: 'another.json' })).toEqual(
    [],
  );
});

it('工具的原图只放在专用预览字段，错误与参数保留公开信息并隐藏敏感内容', () => {
  const calls: { event: ToolEvent; detail: ToolDetail }[] = [];
  const token = 'private-grant';
  const observe = observeTools(
    (event, detail) => calls.push({ event, detail }),
    () => token,
  );
  const request = {
    id: 'first',
    name: 'get_screenshot',
    args: {
      scale: 2,
      reasoning: '私有推理',
      selection: ['选区'],
      taskId: '授权任务',
      accessToken: '敏感字段',
      nested: [{ [token]: token, authorization: '敏感字段' }],
    },
  };
  const png = 'iVBORw0KGgo-test-png';
  observe({ ...request, status: 'running' });
  observe({
    ...request,
    status: 'completed',
    durationMs: 21,
    png,
    result: {
      width: 200,
      height: 100,
      scale: 2,
      warnings: ['资源损坏', token],
      authorization: '敏感字段',
    },
  });
  observe({
    ...request,
    id: 'second',
    status: 'failed',
    durationMs: 12,
    error: '无法截图 Bearer private-secret',
  });
  expect(calls[0].detail.args).toMatchObject({ scale: 2 });
  expect(calls[1].detail.screenshot).toMatchObject({
    width: 200,
    height: 100,
    scale: 2,
    warnings: ['资源损坏', '[已隐藏]'],
    dataUrl: 'data:image/png;base64,' + png,
  });
  expect(calls[2].detail.screenshot).toBeUndefined();
  expect(calls[2].detail.error).toContain('无法截图');
  const log = JSON.stringify(calls);
  expect(log).not.toMatch(/私有推理|敏感字段|授权任务|选区|private-/);
  expect(log.split(png)).toHaveLength(2);
  const text = sanitizeText(
    '图片 ' + png + '，密码 password=private-text，认证 sk-abcdefghijklmn',
  );
  expect(text).not.toMatch(/private-|sk-/);
  expect(text).not.toContain(png);
  const changes = JSON.stringify(
    changesBetween(
      buttonPage('#000'),
      buttonPage('#111', 130, token + ' ' + png),
      token,
    ),
  );
  expect(changes).not.toContain(token);
  expect(changes).not.toContain(png);
});
