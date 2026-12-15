import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { DesignDocument } from '@design-ai/design-schema';
import { createEditorSession } from '@design-ai/editor-core';
import { expect, it, onTestFinished } from 'vitest';
import { McpAccess, startMcpServer } from '../src';
import { connectAgent } from './agent-fixture';
import { connectClient } from './client-fixture';

const fill = [{ type: 'color' as const, color: '#152236' }];
const page = { type: 'frame', layout: 'none', width: 100, height: 80 } as const;
const mark = { type: 'rectangle', width: 20, height: 20, fill } as const;
const design: DesignDocument = {
  version: 2,
  variables: {},
  children: [
    {
      ...page,
      id: 'page',
      clip: true,
      children: [
        { ...mark, id: 'button', x: 90 },
        { ...mark, id: 'zero', width: 0 },
        { ...mark, id: 'hidden', enabled: false },
      ],
    },
    { ...page, id: 'overlay', x: 95, children: [{ ...mark, id: 'popup' }] },
    {
      ...page,
      id: 'other',
      x: 500,
      children: [
        { ...mark, id: 'outside', x: -20 },
        { ...mark, id: 'safe', x: 30 },
      ],
    },
  ],
};

async function reader() {
  const project = await mkdtemp(path.join(tmpdir(), 'inspect-'));
  onTestFinished(() => rm(project, { force: true, recursive: true }));
  const file = path.join(project, '检查.json');
  const raw = JSON.stringify(design);
  await writeFile(file, raw);
  const access = new McpAccess();
  const { id, token } = access.createClient('只读');
  access.grant(id, project, 'read');
  access.setEnabled(true);
  const service = await startMcpServer({ preferredPort: 0, access });
  onTestFinished(() => service.close());
  const client = await connectClient(service.address, token, 'reader');
  onTestFinished(() => client.close());
  const search = await client.callTool({
    name: 'search_documents',
    arguments: {},
  });
  const { documents } = search.structuredContent as {
    documents: { documentId: string }[];
  };
  const { documentId } = documents[0];
  const inspect = (input: object = {}) =>
    client.callTool({
      name: 'inspect_layout',
      arguments: { documentId, ...input },
    });
  return { access, id, client, documentId, file, raw, inspect };
}

it('只读授权可查跨页面遮挡、祖先裁剪和零尺寸，隐藏元素和无关分支不纳入子树', async () => {
  const { access, id, client, documentId, file, raw, inspect } = await reader();
  const schema = (await client.listTools()).tools.find(
    (t) => t.name === 'inspect_layout',
  )!.inputSchema;
  expect(schema.properties).not.toHaveProperty('review');
  expect((await inspect()).structuredContent).toMatchObject({ total: 5 });
  expect(
    (await inspect({ elementId: 'page' })).structuredContent,
  ).toMatchObject({
    total: 4,
    coveredIds: ['page', 'button', 'zero'],
    nextCursor: null,
    findings: [
      {
        type: 'overflow',
        elementId: 'button',
        containerId: 'page',
        overflow: { right: 10 },
      },
      {
        type: 'clipping',
        elementId: 'button',
        source: 'ancestor',
        visibility: 'partial',
        visibleArea: 200,
      },
      { type: 'zero_size', elementId: 'zero', width: 0 },
      {
        type: 'overlap',
        elementId: 'button',
        relatedIds: ['popup'],
        bounds: { x: 95, y: 0, width: 5, height: 20 },
        area: 100,
      },
    ],
  });
  expect(
    (await inspect({ elementId: 'popup' })).structuredContent,
  ).toMatchObject({
    coveredIds: ['popup'],
    total: 1,
    findings: [{ elementId: 'button', relatedIds: ['popup'] }],
  });
  expect(
    (await inspect({ elementId: 'safe' })).structuredContent,
  ).toMatchObject({
    coveredIds: ['safe'],
    total: 0,
    findings: [],
    nextCursor: null,
  });
  for (const args of [
    { review: true },
    { elementId: 'hidden' },
    { types: ['other'] },
    { documentId: 'unavailable' },
  ]) {
    expect((await inspect(args)).isError).toBe(true);
  }
  expect(
    (
      await client.callTool({
        name: 'get_editor_state',
        arguments: { documentId },
      })
    ).structuredContent,
  ).toMatchObject({
    revision: 0,
    isOpen: false,
    permission: 'read',
    selection: [],
  });
  expect(await readFile(file, 'utf8')).toBe(raw);
  access.removeDirectory(id, access.settings().clients[0].directories[0].id);
  expect((await inspect()).isError).toBe(true);
});

it('续读按筛选条件和内容版本校验，未打开稿的等长替换同样作废游标', async () => {
  const { inspect, file, raw } = await reader();
  const args = { limit: 1, types: ['overflow'] };
  const start = (await inspect(args)).structuredContent as {
    nextCursor: string;
    version: string;
  };
  expect(start).toMatchObject({
    revision: 0,
    version: expect.any(String),
    total: 2,
    findings: [{ elementId: 'button' }],
    nextCursor: expect.any(String),
  });
  const cursor = start.nextCursor;
  expect((await inspect({ ...args, cursor })).structuredContent).toMatchObject({
    revision: 0,
    version: start.version,
    total: 2,
    findings: [{ elementId: 'outside' }],
    nextCursor: null,
  });
  const stale = {
    isError: true,
    structuredContent: { error: { code: 'STALE_CURSOR' } },
  };
  expect(await inspect({ cursor })).toMatchObject(stale);
  expect(await inspect({ ...args, elementId: 'page', cursor })).toMatchObject(
    stale,
  );
  await writeFile(file, raw.replace('"x":90', '"x":99'));
  expect(await inspect({ ...args, cursor })).toMatchObject(stale);
  expect((await inspect(args)).structuredContent).toMatchObject({
    revision: 0,
    version: expect.not.stringMatching(start.version),
    findings: [{ overflow: { right: 19 } }],
  });
});

it('超长结果可按分片续读，拼接后的下一页仍使用同一版本', async () => {
  const { inspect, file } = await reader();
  const id = '图'.repeat(27000);
  await writeFile(
    file,
    JSON.stringify({
      version: 2,
      children: [
        { ...mark, id, width: 0 },
        { ...mark, id: 'second', height: 0 },
      ],
    }),
  );
  let cursor: string | undefined;
  let data = '';
  for (;;) {
    const response = await inspect({ cursor, limit: 1 });
    expect(response.isError).toBeFalsy();
    expect(Buffer.byteLength(JSON.stringify(response))).toBeLessThanOrEqual(
      256 * 1024,
    );
    const page = response.structuredContent as {
      fragment: { data: string; last: boolean };
      nextCursor: string;
    };
    data += page.fragment.data;
    cursor = page.nextCursor;
    if (page.fragment.last) break;
  }
  expect(JSON.parse(data)).toMatchObject({
    coveredIds: [id, 'second'],
    total: 2,
    nextCursor: cursor,
    findings: [{ elementId: id }],
  });
  expect((await inspect({ cursor, limit: 1 })).structuredContent).toMatchObject(
    {
      total: 2,
      nextCursor: null,
      findings: [{ elementId: 'second' }],
    },
  );
});

it('内置查询绑定当前设计稿，使用待查对象时不改选区、提交版本或撤销历史', async () => {
  const service = await startMcpServer({ preferredPort: 0 });
  onTestFinished(() => service.close());
  const editor = createEditorSession(design);
  editor.dispatch({ type: 'select', elementIds: ['safe'] });
  const agent = await connectAgent(service, 'A', { editor });
  const before = structuredClone(editor.getSnapshot());
  const inspect = (input: object) => agent.call('inspect_layout', { ...input });
  expect((await inspect({ documentId: 'B' })).isError).toBe(true);
  expect((await inspect({ review: true })).isError).toBe(true);
  const start = await agent.call('review_checkpoint', {
    action: 'start',
    scope: 'elements',
    elementIds: ['popup'],
  });
  expect(start.structuredContent).toMatchObject({ pendingIds: ['popup'] });
  expect((await inspect({ review: true, elementId: 'other' })).isError).toBe(
    true,
  );
  expect((await inspect({ review: true })).structuredContent).toMatchObject({
    total: 1,
    coveredIds: ['popup'],
    findings: [{ type: 'overlap', elementId: 'button', relatedIds: ['popup'] }],
  });
  expect(editor.getSnapshot()).toEqual(before);
  await agent.task.session.end();
  expect(editor.canUndo()).toBe(false);
});
