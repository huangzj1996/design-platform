import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  Client,
  StreamableHTTPClientTransport,
} from '@modelcontextprotocol/client';
import { expect, it, onTestFinished } from 'vitest';
import { McpAccess, startMcpServer } from '../src';

const blank = '{"version":2,"children":[]}';

async function fixture() {
  const root = await mkdtemp(path.join(tmpdir(), 'search-'));
  onTestFinished(() => rm(root, { force: true, recursive: true }));
  const project = path.join(root, '商城');
  await mkdir(project);
  const access = new McpAccess();
  const { id, token } = access.createClient('设计师');
  access.grant(id, project, 'read-write');
  access.setEnabled(true);
  const open: string[] = [];
  const service = await startMcpServer({
    preferredPort: 0,
    access,
    openDocumentPaths: () => open,
  });
  onTestFinished(() => service.close());
  const client = new Client({ name: 'search', version: '1' });
  onTestFinished(() => client.close());
  await client.connect(
    new StreamableHTTPClientTransport(new URL(service.address), {
      requestInit: { headers: { Authorization: 'Bearer ' + token } },
    }),
  );
  async function search(args: Record<string, unknown> = {}) {
    const result = await client.callTool({
      name: 'search_documents',
      arguments: args,
    });
    expect(result.isError, JSON.stringify(result.content)).toBeFalsy();
    return result.structuredContent as {
      documents: { documentId: string; relativePath: string }[];
      nextCursor: string | null;
      truncated: boolean;
      total: number;
    };
  }
  return { project, root, open, access, id, search, client };
}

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

it('顶层元素摘要按 UTF-8 字节截断并可续读', async () => {
  const { project, search, client } = await fixture();
  const children = ['a', 'b'].map((id) => ({
    id,
    type: 'frame',
    name: '稿'.repeat(45000),
    width: 1,
    height: 2,
  }));
  await writeFile(
    path.join(project, '首页.json'),
    JSON.stringify({ version: 2, children }),
  );
  const { documentId } = (await search()).documents[0];
  async function read(cursor?: unknown) {
    const { structuredContent } = await client.callTool({
      name: 'get_editor_state',
      arguments: { documentId, cursor },
    });
    expect(
      Buffer.byteLength(JSON.stringify(structuredContent)),
    ).toBeLessThanOrEqual(256 * 1024);
    return structuredContent as { nextCursor: string | null };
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
  expect(Buffer.byteLength(JSON.stringify(first))).toBeLessThanOrEqual(
    256 * 1024,
  );
  expect(first).toMatchObject({
    total: 180,
    truncated: true,
    nextCursor: expect.any(String),
  });
  const last = await search({ limit: 200, cursor: first.nextCursor });
  expect(last.nextCursor).toBeNull();
  expect(
    new Set([...first.documents, ...last.documents].map((d) => d.relativePath))
      .size,
  ).toBe(180);
}, 15000);
