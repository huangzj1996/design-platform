import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseDesignDocument } from '@design-ai/design-schema';
import { expect, it, onTestFinished } from 'vitest';
import {
  McpAccess,
  startMcpServer,
  type McpHost,
  WriteResultUnknown,
} from '../src';
import { connectClient, grantWriter } from './client-fixture';

const blank = '{"version":2,"children":[]}';

async function fixture(
  withRename?: McpHost['withRename'],
  renderScreenshot?: McpHost['renderScreenshot'],
) {
  const root = await mkdtemp(path.join(tmpdir(), 'search-'));
  onTestFinished(() => rm(root, { force: true, recursive: true }));
  const project = path.join(root, '商城');
  await mkdir(project);
  const access = new McpAccess();
  const { id, token } = grantWriter(access, project, '设计师');
  const open: string[] = [];
  const service = await startMcpServer({
    preferredPort: 0,
    access,
    openDocumentState: (file) => (open.includes(file) ? 'idle' : undefined),
    withRename,
    renderScreenshot,
  });
  onTestFinished(() => service.close());
  const client = await connectClient(service.address, token, 'search');
  onTestFinished(() => client.close());
  async function search(args: Record<string, unknown> = {}) {
    const result = await client.callTool({
      name: 'search_documents',
      arguments: args,
    });
    expect(result.isError, JSON.stringify(result.content)).toBeFalsy();
    expect(Buffer.byteLength(JSON.stringify(result))).toBeLessThanOrEqual(
      256 * 1024,
    );
    return result.structuredContent as {
      documents: { documentId: string; relativePath: string }[];
      nextCursor: string | null;
      truncated: boolean;
      total: number;
    };
  }
  async function create(name: string, extra: Record<string, unknown> = {}) {
    const directoryId = access.settings().clients[0].directories[0].id;
    return client.callTool({
      name: 'create_document',
      arguments: { directoryId, name, ...extra },
    });
  }
  return { project, root, open, access, id, search, create, client, service };
}

it('桌面删除后同路径新建的设计稿使用新 ID，旧 ID 不再允许改名', async () => {
  const { project, search, client, service, create } = await fixture();
  const filePath = path.join(project, '原稿.json');
  await writeFile(filePath, blank);
  const { documentId } = (await search()).documents[0];
  await rm(filePath);
  service.documentDeleted(filePath);
  const created = await create('原稿');
  expect(created.isError).toBeFalsy();
  expect((await search()).documents[0].documentId).not.toBe(documentId);
  const result = await client.callTool({
    name: 'rename_document',
    arguments: { documentId, newName: '不应改名' },
  });
  expect(result.isError).toBe(true);
  expect((await search()).documents).toMatchObject([created.structuredContent]);
});

it('重命名未打开稿后，原 ID 和搜索结果都指向同目录的新名称', async () => {
  const { project, search, client } = await fixture();
  await mkdir(path.join(project, '首页'));
  await writeFile(path.join(project, '首页', '原稿.json'), blank);
  const { documentId } = (await search()).documents[0];
  const result = await client.callTool({
    name: 'rename_document',
    arguments: { documentId, newName: '新稿' },
  });
  expect(result.structuredContent).toEqual({
    documentId,
    name: '新稿',
    relativePath: '首页/新稿.json',
  });
  expect((await search()).documents).toMatchObject([result.structuredContent]);
  const state = await client.callTool({
    name: 'get_editor_state',
    arguments: { documentId },
  });
  expect(state.structuredContent).toMatchObject({
    name: '新稿',
    isOpen: false,
  });
});

it('改名时复查权限和实际文件，失败后原 ID、路径与同名文件不变', async () => {
  const { project, search, client, access, id } = await fixture();
  const source = path.join(project, '原稿.json');
  await writeFile(source, blank);
  await writeFile(path.join(project, '已有.json'), '保留');
  const { documentId } = (await search()).documents[0];
  async function rejected(newName: string) {
    const result = await client.callTool({
      name: 'rename_document',
      arguments: { documentId, newName },
    });
    expect(result.isError, newName).toBe(true);
    expect(JSON.stringify(result.content)).not.toContain(project);
  }
  for (const name of [
    '已有',
    '../改名',
    '目录\\文件',
    '交付.page.json',
    'NUL',
    ' ',
  ])
    await rejected(name);
  const grant = access.settings().clients[0].directories[0];
  access.setPermission(id, grant.id, 'read');
  await rejected('只读');
  expect((await search()).documents).toMatchObject([
    { documentId, name: '原稿' },
  ]);
  expect(await readFile(source, 'utf8')).toBe(blank);
  expect(await readFile(path.join(project, '已有.json'), 'utf8')).toBe('保留');
  access.setPermission(id, grant.id, 'read-write');
  await writeFile(source, '{}');
  await rejected('已替换为普通 JSON');
  expect(await readFile(source, 'utf8')).toBe('{}');
});

it('改名确认超时返回结果未定，仍可用原 ID 查询实际名称', async () => {
  const { project, client, search } = await fixture(async (_, __, commit) => {
    await commit();
    throw new WriteResultUnknown('RENAME_RESULT_UNKNOWN');
  });
  await writeFile(path.join(project, '原稿.json'), blank);
  const { documentId } = (await search()).documents[0];
  const result = await client.callTool({
    name: 'rename_document',
    arguments: { documentId, newName: '新稿' },
  });
  expect(result).toMatchObject({
    isError: true,
    structuredContent: { error: { code: 'RENAME_RESULT_UNKNOWN' } },
  });
  const state = await client.callTool({
    name: 'get_editor_state',
    arguments: { documentId },
  });
  expect(state.structuredContent).toMatchObject({ documentId, name: '新稿' });
});

it('等待自动保存时撤销写权限，排队中的改名不会生效', async () => {
  const { access, id, project, client, search } = await fixture(
    async (_, __, commit) => {
      const grant = access.settings().clients[0].directories[0];
      access.setPermission(id, grant.id, 'read');
      await commit();
    },
  );
  await writeFile(path.join(project, '原稿.json'), blank);
  const { documentId } = (await search()).documents[0];
  const result = await client.callTool({
    name: 'rename_document',
    arguments: { documentId, newName: '新稿' },
  });
  expect(result.isError).toBe(true);
  expect((await search()).documents).toMatchObject([
    { documentId, name: '原稿' },
  ]);
});

it('按授权读取未加载稿的概览，移除目录后旧 ID 不再可用', async () => {
  const { project, access, id, search, client } = await fixture();
  const frame = {
    type: 'frame',
    id: 'card',
    name: '登录',
    width: 80,
    height: 50,
  };
  await writeFile(
    path.join(project, '首页.json'),
    JSON.stringify({ version: 2, children: [frame] }),
  );
  const { documentId } = (await search()).documents[0];
  const read = () =>
    client.callTool({ name: 'get_editor_state', arguments: { documentId } });
  expect((await read()).structuredContent).toMatchObject({
    documentId,
    name: '首页',
    revision: 0,
    isOpen: false,
    isActive: false,
    permission: 'read-write',
    selection: [],
    task: { status: 'idle' },
    topLevelElements: [{ ...frame, childCount: 0 }],
  });
  access.removeDirectory(id, access.settings().clients[0].directories[0].id);
  expect((await read()).isError).toBe(true);
});

it('区域截图拒绝非法取景和冲突参数，未打开稿的等长改动更新版本', async () => {
  const region = { x: -24.5, y: -2, width: 64, height: 32 };
  let renders = 0;
  const { project, search, client } = await fixture(
    undefined,
    async (input) => {
      renders++;
      return {
        data: 'AAAA',
        bounds: input.region!,
        width: 64,
        height: 32,
        scale: 1,
        warnings: [],
      };
    },
  );
  const save = (content: string) =>
    writeFile(
      path.join(project, '截图.json'),
      JSON.stringify({
        version: 2,
        children: [{ type: 'text', id: 'label', textStyle: { content } }],
      }),
    );
  await save('甲');
  const { documentId } = (await search()).documents[0];
  const capture = (options: object = {}) =>
    client.callTool({
      name: 'get_screenshot',
      arguments: { documentId, region, ...options },
    });
  for (const invalid of [
    { elementId: 'label' },
    { region: { ...region, x: Infinity } },
    { region: { ...region, y: NaN } },
    { region: { ...region, width: 0 } },
    { region: { ...region, height: -1 } },
    { region: { x: 0, y: 0, width: 1 } },
  ]) {
    expect((await capture(invalid)).isError).toBe(true);
  }
  expect(renders).toBe(0);
  const before = (await capture()).structuredContent as { version: string };
  expect(before).toMatchObject({
    bounds: region,
    revision: 0,
    version: expect.any(String),
    incomplete: false,
  });
  expect((await capture()).structuredContent).toEqual(before);
  await save('乙');
  const after = (await capture()).structuredContent as { version: string };
  expect(after).toMatchObject({
    bounds: region,
    revision: 0,
    version: expect.any(String),
  });
  expect(after.version).not.toBe(before.version);
});

it('截图警告可以分页，JSON 上限不计 PNG 数据', async () => {
  const warnings = Array.from(
    { length: 4000 },
    () => '图片加载失败，已显示占位图',
  );
  const data = 'A'.repeat(300000);
  const { project, search, client } = await fixture(undefined, async () => ({
    data,
    warnings,
    bounds: { x: 0, y: 0, width: 1, height: 1 },
    width: 1,
    height: 1,
    scale: 1,
  }));
  await writeFile(path.join(project, '首页.json'), blank);
  const { documentId } = (await search()).documents[0];
  let cursor: string | null = null;
  const received: string[] = [];
  do {
    const response = await client.callTool({
      name: 'get_screenshot',
      arguments: { documentId, cursor: cursor ?? undefined },
    });
    const image = response.content.find((item) => item.type === 'image');
    expect(image?.data).toBe(data);
    expect(
      Buffer.byteLength(JSON.stringify(response)) - data.length,
    ).toBeLessThanOrEqual(256 * 1024);
    const page = response.structuredContent as {
      warnings: string[];
      nextCursor: string | null;
    };
    received.push(...page.warnings);
    cursor = page.nextCursor;
  } while (cursor);
  expect(received).toEqual(warnings);
});

it('150 KiB 文案连同 MCP 文本副本按 256 KiB 分片，无损续读', async () => {
  const { project, search, client } = await fixture();
  const content = '稿'.repeat(50 * 1024);
  const children = [{ id: 'a', type: 'text', textStyle: { content } }];
  await writeFile(
    path.join(project, '长文.json'),
    JSON.stringify({ version: 2, children }),
  );
  const { documentId } = (await search()).documents[0];
  let cursor: string | null = null;
  let json = '';
  do {
    const response = await client.callTool({
      name: 'batch_get',
      arguments: { documentId, elementIds: ['a'], cursor: cursor ?? undefined },
    });
    expect(Buffer.byteLength(JSON.stringify(response))).toBeLessThanOrEqual(
      256 * 1024,
    );
    const page = response.structuredContent as {
      fragment: { data: string; last: boolean };
      nextCursor: string | null;
    };
    expect(page.fragment.last).toBe(page.nextCursor === null);
    json += page.fragment.data;
    cursor = page.nextCursor;
  } while (cursor);
  expect(JSON.parse(json)).toMatchObject({ elements: children });
});

it('未加载稿的等长文案被替换后，拒绝用旧分片游标续读', async () => {
  const { project, search, client } = await fixture();
  const file = path.join(project, '长文.json');
  const save = (content: string) =>
    writeFile(
      file,
      JSON.stringify({
        version: 2,
        children: [{ id: 'a', type: 'text', textStyle: { content } }],
      }),
    );
  await save('甲'.repeat(50 * 1024));
  const { documentId } = (await search()).documents[0];
  const read = (cursor?: unknown) =>
    client.callTool({
      name: 'batch_get',
      arguments: { documentId, elementIds: ['a'], cursor },
    });
  const first = (await read()).structuredContent as { nextCursor: string };
  expect(first).toMatchObject({
    fragment: { last: false },
    nextCursor: expect.any(String),
  });
  await save('乙'.repeat(50 * 1024));
  const stale = await read(first.nextCursor);
  expect(stale.isError).toBe(true);
  expect(stale.structuredContent).toMatchObject({
    error: { code: 'STALE_CURSOR' },
  });
});

it('顶层元素摘要按 UTF-8 字节截断并可续读', async () => {
  const { project, search, client } = await fixture();
  const children = ['a', 'b'].map((id) => ({
    id,
    type: 'frame',
    name: '稿'.repeat(30000),
    width: 1,
    height: 2,
  }));
  await writeFile(
    path.join(project, '首页.json'),
    JSON.stringify({ version: 2, children }),
  );
  const { documentId } = (await search()).documents[0];
  async function read(cursor?: unknown) {
    const response = await client.callTool({
      name: 'get_editor_state',
      arguments: { documentId, cursor },
    });
    expect(Buffer.byteLength(JSON.stringify(response))).toBeLessThanOrEqual(
      256 * 1024,
    );
    return response.structuredContent as { nextCursor: string | null };
  }
  const first = await read();
  expect(first).toMatchObject({
    truncated: true,
    topLevelElements: [{ id: 'a' }],
  });
  expect(await read(first?.nextCursor)).toMatchObject({
    truncated: false,
    nextCursor: null,
    topLevelElements: [{ id: 'b' }],
  });
});

it('search_elements 默认模糊匹配，多个类型取并集并保留元素树顺序', async () => {
  const { project, search, client } = await fixture();
  const element = { name: 'Login 按钮', width: 32, height: 32 };
  const children = [
    {
      ...element,
      type: 'frame',
      id: 'card',
      enabled: false,
      children: [
        { ...element, type: 'rectangle', id: 'button' },
        { ...element, type: 'ellipse', id: 'dot' },
        { ...element, type: 'rectangle', id: 'cancel', name: '取消' },
      ],
    },
    { ...element, type: 'rectangle', id: 'outside' },
  ];
  await writeFile(
    path.join(project, '参考.json'),
    JSON.stringify({ version: 2, children }),
  );
  const { documentId } = (await search()).documents[0];
  const find = (options = {}) =>
    client.callTool({
      name: 'search_elements',
      arguments: {
        documentId,
        name: 'login',
        types: ['rectangle', 'frame'],
        ...options,
      },
    });
  expect((await find()).structuredContent).toMatchObject({
    total: 3,
    results: [
      {
        id: 'card',
        parentId: null,
        path: [],
        childCount: 3,
        enabled: false,
        hiddenBy: 'card',
      },
      {
        id: 'button',
        parentId: 'card',
        path: ['Login 按钮'],
        hiddenBy: 'card',
      },
      { id: 'outside', isVisible: true },
    ],
  });
  expect(
    (await find({ includeHidden: false })).structuredContent,
  ).toMatchObject({
    total: 1,
    results: [{ id: 'outside' }],
  });
  expect((await find({ parentId: 'card' })).structuredContent).toMatchObject({
    total: 2,
    results: [{ id: 'card' }, { id: 'button' }],
  });
  expect((await find({ parentId: 'button' })).isError).toBe(true);
  expect((await find({ parentId: 'missing' })).isError).toBe(true);
  expect((await find({ types: ['unknown'] })).isError).toBe(true);
  expect((await find({ limit: 201 })).isError).toBe(true);
});

it('get_variables 允许只读访问空变量表，撤掉该稿目录权限后拒绝原 ID', async () => {
  const { project, root, search, client, access, id } = await fixture();
  await writeFile(path.join(project, '空白稿.json'), blank);
  const grant = access.settings().clients[0].directories[0];
  access.setPermission(id, grant.id, 'read');
  const { documentId } = (await search()).documents[0];
  const read = () =>
    client.callTool({ name: 'get_variables', arguments: { documentId } });
  expect((await read()).structuredContent).toMatchObject({
    variables: {},
    total: 0,
  });

  const other = path.join(root, '另一项目');
  await mkdir(other);
  access.grant(id, other, 'read');
  access.removeDirectory(id, grant.id);
  expect((await read()).isError).toBe(true);
});

it('get_variables 保留四种变量定义，按名称集合、类型集合和模糊名称取交集', async () => {
  const { project, search, client } = await fixture();
  const variables = {
    'button-color': { type: 'color', value: '#1677FF' },
    'button-gap': { type: 'number', value: 0 },
    'button-label': { type: 'string', value: '$title' },
    'button-clip': { type: 'boolean', value: false },
    title: { type: 'string', value: '标题' },
  };
  await writeFile(
    path.join(project, '样式.json'),
    JSON.stringify({ version: 2, variables, children: [] }),
  );
  const { documentId } = (await search()).documents[0];
  async function read(filters = {}) {
    const response = await client.callTool({
      name: 'get_variables',
      arguments: { documentId, ...filters },
    });
    expect(response.isError, JSON.stringify(response.content)).toBeFalsy();
    return (response.structuredContent as { variables: unknown }).variables;
  }
  expect(await read()).toEqual(variables);
  expect(
    await read({
      names: ['button-gap', 'button-label', 'button-clip', 'title'],
      types: ['color', 'string', 'boolean'],
      query: 'BUTTON',
    }),
  ).toEqual({
    'button-label': variables['button-label'],
    'button-clip': variables['button-clip'],
  });
});

it('get_variables 按 UTF-8 字节数截断，续页可还原完整变量表', async () => {
  const { project, search, client } = await fixture();
  const variables = {
    title: { type: 'string', value: '主'.repeat(30000) },
    subtitle: { type: 'string', value: '副'.repeat(30000) },
  };
  await writeFile(
    path.join(project, '长文.json'),
    JSON.stringify({ version: 2, variables, children: [] }),
  );
  const { documentId } = (await search()).documents[0];
  async function read(cursor?: string | null) {
    const response = await client.callTool({
      name: 'get_variables',
      arguments: { documentId, cursor },
    });
    expect(response.isError).toBeFalsy();
    expect(Buffer.byteLength(JSON.stringify(response))).toBeLessThanOrEqual(
      256 * 1024,
    );
    return response.structuredContent as {
      variables: Record<string, unknown>;
      nextCursor: string | null;
      truncated: boolean;
    };
  }
  const first = await read();
  expect(first.truncated).toBe(true);
  const last = await read(first.nextCursor);
  expect(last.truncated).toBe(false);
  expect(last.nextCursor).toBeNull();
  expect({ ...first.variables, ...last.variables }).toEqual(variables);
});

it('batch_get 一次最多读取 50 个起点且拒绝非法深度', async () => {
  const { project, search, client } = await fixture();
  const children = Array.from({ length: 51 }, (_, i) => ({
    id: String(i),
    type: 'rectangle',
    width: 1,
    height: 1,
  }));
  await writeFile(
    path.join(project, '参考.json'),
    JSON.stringify({ version: 2, children }),
  );
  const { documentId } = (await search()).documents[0];
  const ids = children.map(({ id }) => id);
  const read = (count: number, depth = 0) =>
    client.callTool({
      name: 'batch_get',
      arguments: { documentId, elementIds: ids.slice(0, count), depth },
    });
  expect((await read(50)).structuredContent).toMatchObject({ total: 50 });
  expect((await read(51)).isError).toBe(true);
  expect((await read(0)).isError).toBe(true);
  expect((await read(1, -2)).isError).toBe(true);
  expect((await read(1, 1.5)).isError).toBe(true);
});

it('在空目录新建原生空白稿，搜索复用创建时的 ID', async () => {
  const { project, search, create } = await fixture();
  const result = await create('商城首页');
  expect(result.structuredContent).toEqual({
    documentId: expect.any(String),
    name: '商城首页',
    relativePath: '商城首页.json',
  });
  const json = await readFile(path.join(project, '商城首页.json'), 'utf8');
  expect(parseDesignDocument(json).ok).toBe(true);
  expect(JSON.parse(json)).toMatchObject({ version: 2, children: [] });
  expect((await search()).documents).toMatchObject([result.structuredContent]);
});

it('并发同名创建只成功一次，保留已有文件内容和显式扩展名', async () => {
  const { project, create, search } = await fixture();
  const attempts = await Promise.all([create('登录.json'), create('登录')]);
  expect(attempts.filter((attempt) => !attempt.isError)).toHaveLength(1);
  expect((await search()).documents).toMatchObject([
    { relativePath: '登录.json' },
  ]);
  const original = path.join(project, '原稿.JSON');
  await writeFile(original, blank);
  const collision = await create('原稿.JSON');
  expect(collision.isError).toBe(true);
  expect(JSON.stringify(collision)).not.toContain(
    JSON.stringify(project).slice(1, -1),
  );
  expect(await readFile(original, 'utf8')).toBe(blank);
});

it('只接受原生设计稿名称，不允许传入路径或初始内容', async () => {
  const { project, root, create } = await fixture();
  for (const name of [
    ' ',
    '.',
    '..',
    '.json',
    '导出.page',
    '导出.PAGE.JSON',
    '../越界',
    '..\\越界',
    '盘符:文件',
    '末尾.',
    '无效*',
    'NUL',
  ]) {
    expect((await create(name)).isError, name).toBe(true);
  }
  expect(
    (await create('非空', { children: [{ type: 'frame' }] })).isError,
  ).toBe(true);
  expect(await readdir(project)).toEqual([]);
  expect(await readdir(root)).toEqual(['商城']);
});

it('按实际目录复核写权限，拒绝只读子目录和授权后被链接替换的目录', async () => {
  const { root, project, access, id, create } = await fixture();
  const nested = path.join(project, '只读');
  await mkdir(nested);
  access.grant(id, nested, 'read');
  const directoryId = access.settings().clients[0].directories[1].id;
  expect((await create('首页', { directoryId })).isError).toBe(true);
  expect(await readdir(nested)).toEqual([]);
  const other = path.join(root, '其他目录');
  await mkdir(other);
  await rename(project, path.join(root, '备份'));
  await symlink(other, project, 'junction');
  expect((await create('越界')).isError).toBe(true);
  expect(await readdir(other)).toEqual([]);
});

it('递归列举同名稿，按最具体的授权区分目录和权限，保留打开状态和 ID', async () => {
  const { project, open, access, id, search } = await fixture();
  const nested = path.join(project, '交付');
  await mkdir(path.join(nested, '移动端'), { recursive: true });
  access.grant(id, nested, 'read');
  const [rootGrant, nestedGrant] = access.settings().clients[0].directories;
  const home = path.join(project, '首页.json');
  await writeFile(home, blank);
  await writeFile(path.join(nested, '移动端', '首页.json'), blank);
  open.push(home);
  const { documents } = await search();
  expect(documents).toHaveLength(2);
  expect(documents).toEqual(
    expect.arrayContaining([
      {
        documentId: expect.any(String),
        name: '首页',
        directoryId: rootGrant.id,
        relativePath: '首页.json',
        permission: 'read-write',
        isOpen: true,
      },
      {
        documentId: expect.any(String),
        name: '首页',
        directoryId: nestedGrant.id,
        relativePath: '移动端/首页.json',
        permission: 'read',
        isOpen: false,
      },
    ]),
  );
  expect(documents[0].documentId).not.toEqual(documents[1].documentId);
  expect((await search()).documents).toEqual(documents);
});

it('只列出通过 DSL v2 校验的原生 JSON，不跟随目录链接', async () => {
  const { project, root, search } = await fixture();
  await writeFile(path.join(root, '机密.json'), blank);
  await symlink(root, path.join(project, '外部'), 'junction');
  await writeFile(path.join(project, '原稿.JSON'), blank);
  await writeFile(path.join(project, '导出.PAGE.JSON'), blank);
  await writeFile(path.join(project, '转换.pen'), blank);
  await writeFile(path.join(project, '普通.json'), '{}');
  await writeFile(path.join(project, '损坏.json'), '{');
  await writeFile(
    path.join(project, '非法元素.json'),
    '{"version":2,"children":[{}]}',
  );
  expect((await search()).documents.map((d) => d.relativePath)).toEqual([
    '原稿.JSON',
  ]);
});

it('按文件名精确或模糊匹配，续页不遗漏同名结果', async () => {
  const { project, search } = await fixture();
  await mkdir(path.join(project, '副本'));
  for (const name of ['登录', '登录页', '副本/登录', '首页']) {
    await writeFile(path.join(project, name + '.json'), blank);
  }
  const exact = await search({ query: '登录', match: 'exact' });
  expect(exact.documents.map((d) => d.relativePath)).toEqual([
    '副本/登录.json',
    '登录.json',
  ]);
  const first = await search({ query: '登录', limit: 2 });
  expect(first).toMatchObject({
    documents: exact.documents,
    total: 3,
    truncated: true,
    nextCursor: expect.any(String),
  });
  const last = await search({
    query: '登录',
    match: 'fuzzy',
    cursor: first.nextCursor,
  });
  expect(last).toMatchObject({
    documents: [{ relativePath: '登录页.json' }],
    total: 3,
    truncated: false,
    nextCursor: null,
  });
});

it('按 UTF-8 字节数截断长路径，使用游标可以读完全部设计稿', async () => {
  const { project, search } = await fixture();
  const folder = path.join(project, ...Array<string>(7).fill('设'.repeat(70)));
  await mkdir(folder, { recursive: true });
  await Promise.all(
    Array.from({ length: 180 }, (_, i) =>
      writeFile(path.join(folder, i + '.json'), blank),
    ),
  );
  const first = await search({ limit: 200 });
  expect(first).toMatchObject({
    total: 180,
    truncated: true,
    nextCursor: expect.any(String),
  });
  const documents = [...first.documents];
  let cursor = first.nextCursor;
  while (cursor) {
    const page = await search({ limit: 200, cursor });
    documents.push(...page.documents);
    cursor = page.nextCursor;
  }
  expect(documents).toHaveLength(180);
  expect(new Set(documents.map((d) => d.relativePath)).size).toBe(180);
}, 15000);
