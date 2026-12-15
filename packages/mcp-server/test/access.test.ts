import {
  mkdtemp,
  symlink,
  writeFile,
  readFile,
  mkdir,
  rm,
} from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import type { Client } from '@modelcontextprotocol/client';
import { expect, it, onTestFinished } from 'vitest';
import { McpAccess, startMcpServer } from '../src';
import { agentTask } from './agent-fixture';
import { connectClient } from './client-fixture';

async function connect(address: string, token: string) {
  const client = await connectClient(address, token, 'same-name');
  onTestFinished(() => client.close());
  return client;
}

async function list(client: Client) {
  const result = await client.callTool({
    name: 'list_directories',
    arguments: {},
  });
  return result.structuredContent;
}

async function fixture() {
  const root = await mkdtemp(path.join(tmpdir(), 'access-'));
  onTestFinished(() => rm(root, { force: true, recursive: true }));
  const project = path.join(root, 'project');
  const nested = path.join(project, 'empty');
  await mkdir(nested, { recursive: true });
  const file = path.join(root, 'settings.json');
  const access = new McpAccess(file);
  return { project, nested, file, access };
}

it('项目目录为目录联接时，授权客户端与真实目录的授权客户端访问同一份设计稿', async () => {
  const { project } = await fixture();
  const alias = project + '-link';
  await symlink(project, alias, 'junction');
  const access = new McpAccess();
  const writer = access.createClient('写入');
  access.grant(writer.id, alias, 'read-write');
  const reader = access.createClient('校对');
  access.grant(reader.id, project, 'read');
  access.setEnabled(true);
  const service = await startMcpServer({ preferredPort: 0, access });
  onTestFinished(() => service.close());
  const editor = await connect(service.address, writer.token);
  const external = await connect(service.address, reader.token);
  const created = await editor.callTool({
    name: 'create_document',
    arguments: {
      directoryId: access.settings().clients[0].directories[0].id,
      name: '首页',
    },
  });
  expect(created.structuredContent).toMatchObject({
    documentId: expect.any(String),
    relativePath: '首页.json',
  });
  for (const client of [editor, external]) {
    const search = await client.callTool({
      name: 'search_documents',
      arguments: {},
    });
    expect(search.structuredContent).toMatchObject({
      documents: [created.structuredContent],
    });
  }
});

it('路径不存在或被普通文件占用时不授予目录权限', async () => {
  const { project, access } = await fixture();
  const occupied = path.join(project, 'occupied');
  const owner = access.createClient('写入');
  expect(() => access.grant(owner.id, occupied, 'read-write')).toThrow();
  await writeFile(occupied, '');
  expect(() => access.grant(owner.id, occupied, 'read-write')).toThrow();
  expect(access.settings().clients[0].directories).toEqual([]);
});

it('按 Bearer 身份分别列举授权目录，含空目录，不泄露路径', async () => {
  const { project, nested, access } = await fixture();
  const service = await startMcpServer({ preferredPort: 0, access });
  onTestFinished(() => service.close());
  const a = access.createClient('A');
  const b = access.createClient('B');
  access.grant(a.id, project, 'read-write');
  access.grant(a.id, nested, 'read');
  access.grant(b.id, project, 'read');
  await expect(
    fetch(service.address, { headers: { Authorization: 'Bearer ' + a.token } }),
  ).resolves.toMatchObject({ status: 401 });
  access.setEnabled(true);
  const first = await connect(service.address, a.token);
  const second = await connect(service.address, b.token);
  expect(await list(first)).toEqual({
    directories: [
      { id: expect.any(String), name: 'project', permission: 'read-write' },
      { id: expect.any(String), name: 'empty', permission: 'read' },
    ],
  });
  expect(await list(second)).toEqual({
    directories: [
      { id: expect.any(String), name: 'project', permission: 'read' },
    ],
  });
});

it('授权目录超过 256 KiB 时按工具结果分页，续读保留顺序', async () => {
  const { project } = await fixture();
  const access = new McpAccess();
  const reader = access.createClient('查询');
  const names = Array.from({ length: 480 }, (_, i) => '项'.repeat(70) + i);
  await Promise.all(names.map((name) => mkdir(path.join(project, name))));
  for (const name of names)
    access.grant(reader.id, path.join(project, name), 'read');
  access.setEnabled(true);
  const service = await startMcpServer({ preferredPort: 0, access });
  onTestFinished(() => service.close());
  const client = await connect(service.address, reader.token);
  const received: string[] = [];
  let cursor: string | null = null;
  do {
    const response = await client.callTool({
      name: 'list_directories',
      arguments: { cursor: cursor ?? undefined },
    });
    expect(Buffer.byteLength(JSON.stringify(response))).toBeLessThanOrEqual(
      256 * 1024,
    );
    const page = response.structuredContent as {
      directories: { name: string }[];
      truncated: boolean;
      nextCursor: string | null;
    };
    received.push(...page.directories.map((d) => d.name));
    expect(page.truncated).toBe(received.length < names.length);
    cursor = page.nextCursor;
  } while (cursor);
  expect(received).toEqual(names);
}, 15000);

it('重启保留开关、授权和校验信息，换令牌、撤权、关闭访问即时生效', async () => {
  const { file, access, project } = await fixture();
  const a = access.createClient('A');
  const b = access.createClient('B');
  access.grant(a.id, project, 'read');
  access.setEnabled(true);
  const persisted = await readFile(file, 'utf8');
  expect(persisted).not.toContain(a.token);
  expect(persisted).not.toContain(b.token);
  const restored = new McpAccess(file);
  expect(restored.settings()).toMatchObject({
    enabled: true,
    clients: [{ name: 'A' }, { name: 'B' }],
  });
  const service = await startMcpServer({ preferredPort: 0, access: restored });
  onTestFinished(() => service.close());
  const first = await connect(service.address, a.token);
  const second = await connect(service.address, b.token);
  const internal = await connect(
    service.address,
    service.issueAgent(agentTask().task).token,
  );
  expect(await list(first)).toMatchObject({
    directories: [{ name: 'project', permission: 'read' }],
  });
  const replacement = restored.rotate(a.id);
  await expect(list(first)).rejects.toThrow();
  const current = await connect(service.address, replacement.token);
  expect(await list(current)).toMatchObject({
    directories: [{ name: 'project' }],
  });
  restored.revoke(a.id);
  await expect(list(current)).rejects.toThrow();
  expect(await list(second)).toEqual({ directories: [] });
  restored.setEnabled(false);
  await expect(list(second)).rejects.toThrow();
  expect(
    (await internal.callTool({ name: 'get_editor_state', arguments: {} }))
      .structuredContent,
  ).toMatchObject({ name: '登录' });
});

it('每次按实际文件目标检查最具体的授权，不能通过目录链接越权', async () => {
  const { project, nested, access } = await fixture();
  const other = project + '-other';
  await mkdir(other);
  const outside = path.join(project, 'outside');
  await symlink(other, outside, 'junction');
  const alias = path.join(project, 'alias');
  await symlink(nested, alias, 'junction');
  await writeFile(path.join(nested, 'test.json'), '{}');
  const a = access.createClient('A');
  access.grant(a.id, project, 'read-write');
  access.grant(a.id, nested, 'read');
  access.setEnabled(true);
  const identity = access.authenticate(a.token)!;
  expect(access.directoryFor(identity, project)?.permission).toBe('read-write');
  expect(
    access.directoryFor(identity, path.join(alias, 'test.json'))?.permission,
  ).toBe('read');
  expect(access.directoryFor(identity, outside)).toBeUndefined();
  const grant = access.directoryFor(identity, nested)!;
  access.setPermission(a.id, grant.id, 'read-write');
  expect(access.directoryFor(identity, nested)?.permission).toBe('read-write');
  access.removeDirectory(a.id, access.directoryFor(identity, project)!.id);
  expect(access.directoryFor(identity, project)).toBeUndefined();
  await rm(nested, { recursive: true });
  await symlink(other, nested, 'junction');
  expect(access.directoryFor(identity, nested)).toBeUndefined();
});
