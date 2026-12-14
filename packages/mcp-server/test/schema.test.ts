import {
  Client,
  StreamableHTTPClientTransport,
} from '@modelcontextprotocol/client';
import { validateDesignDocument } from '@design-ai/design-schema';
import { applyDesignOperationBatch } from '@design-ai/design-tools';
import {
  createBlankDocument,
  createEditorSession,
} from '@design-ai/editor-core';
import Ajv from 'ajv';
import { beforeAll, expect, it } from 'vitest';
import { startMcpServer } from '../src';

const client = new Client({ name: 'schema', version: '1' });
beforeAll(async () => {
  const service = await startMcpServer({ preferredPort: 0 });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(service.address), {
      requestInit: {
        headers: { Authorization: `Bearer ${service.internalToken}` },
      },
    }),
  );
  return async () => {
    await client.close();
    await service.close();
  };
});

const query = (args: Record<string, unknown>) =>
  client.callTool({ name: 'get_schema', arguments: args });

interface Definition {
  schema: object;
  examples: unknown[];
  rules: Record<string, unknown>;
}
interface Page {
  elements?: Record<string, Definition>;
  operations?: Record<string, Definition>;
  document?: Definition;
  truncated: boolean;
  nextCursor: string | null;
}

const compile = (definition: Definition) =>
  new Ajv({ allowUnionTypes: true }).compile(definition.schema);

it('returns only requested complete elements with valid examples and layout rules', async () => {
  const result = await query({ elementTypes: ['text', 'icon'] });
  expect(result.isError).not.toBe(true);
  const data = result.structuredContent as Page;
  expect(Object.keys(data.elements!)).toEqual(['text', 'icon']);
  expect(data.operations).toBeUndefined();
  const { text, icon } = data.elements!;
  for (const entry of [text, icon]) {
    expect(entry.rules).toMatchObject({
      defaults: { enabled: true, opacity: 1 },
      variables: expect.stringContaining('$'),
      layout: expect.stringContaining('fill_container'),
    });
    expect(entry.examples.length).toBeGreaterThan(0);
  }
  const accepts = compile(text);
  expect(accepts({ type: 'text', textStyle: { content: 'A' } })).toBe(false);
  expect(
    accepts({
      type: 'text',
      id: 'a',
      textStyle: { content: 'A' },
      opacity: '$fade',
    }),
  ).toBe(true);
  expect(
    accepts({
      type: 'text',
      id: 'a',
      textStyle: { content: 'A' },
      opacity: 'fade',
    }),
  ).toBe(false);
});

it('describes ID-free insert trees and update patches', async () => {
  const result = await query({ operations: ['insert', 'update'] });
  expect(result.isError).not.toBe(true);
  const data = result.structuredContent as Page;
  expect(Object.keys(data.operations!)).toEqual(['insert', 'update']);
  expect(data.elements).toBeUndefined();
  const { insert, update } = data.operations!;
  const canInsert = compile(insert);
  const child = { type: 'text', textStyle: { content: 'X' } };
  const nest = (item: object) => ({
    type: 'insert',
    parentId: null,
    element: { type: 'frame', children: [item] },
  });
  expect(canInsert(nest(child))).toBe(true);
  expect(canInsert(nest({ ...child, id: 'owned' }))).toBe(false);
  const canUpdate = compile(update);
  expect(canUpdate({ type: 'update', id: 'title' })).toBe(false);
  expect(canUpdate({ type: 'update', id: 'title', unset: [] })).toBe(false);
  expect(canUpdate({ type: 'update', id: 'title', unset: ['name'] })).toBe(
    true,
  );
  expect(
    canInsert({ type: 'insert', parentId: null, ref: ' ', element: child }),
  ).toBe(false);
  const patch = (properties: object) => ({
    type: 'update',
    id: 'title',
    properties,
  });
  expect(canUpdate(patch({ textStyle: { fontSize: 12 } }))).toBe(true);
  expect(canUpdate(patch({ children: [] }))).toBe(false);
  expect(canUpdate(patch({ id: 'other' }))).toBe(false);
  expect(
    canUpdate({ type: 'update', id: 'title', unset: ['textStyle.content'] }),
  ).toBe(false);
});

it('exposes the document and all six elements and operations through bounded complete definitions', async () => {
  const elements: string[] = [];
  const operations: string[] = [];
  let cursor: string | undefined;
  let documentCount = 0;
  do {
    const result = await query({ full: true, cursor });
    expect(result.isError).not.toBe(true);
    expect(Buffer.byteLength(JSON.stringify(result))).toBeLessThanOrEqual(
      256 * 1024,
    );
    const data = result.structuredContent as Page;
    expect(result.content).toEqual([
      { type: 'text', text: JSON.stringify(data) },
    ]);
    if (data.document) {
      documentCount++;
      const document = data.document;
      const accepts = compile(document);
      expect(
        accepts({
          version: 2,
          children: [
            { type: 'frame', id: 'root', children: [{ type: 'text' }] },
          ],
        }),
      ).toBe(false);
      for (const example of document.examples) {
        expect(accepts(example)).toBe(true);
        expect(validateDesignDocument(example).ok).toBe(true);
      }
    }
    for (const [type, entry] of Object.entries(data.elements ?? {})) {
      elements.push(type);
      const accepts = compile(entry);
      expect(entry.examples.length).toBeGreaterThan(0);
      for (const example of entry.examples) {
        expect(example).toMatchObject({ type });
        expect(accepts(example)).toBe(true);
        expect(
          validateDesignDocument({ version: 2, children: [example] }).ok,
        ).toBe(true);
      }
    }
    for (const [type, entry] of Object.entries(data.operations ?? {})) {
      operations.push(type);
      const accepts = compile(entry);
      expect(entry.examples.length).toBeGreaterThan(0);
      for (const example of entry.examples) {
        const last = (example as { operations: unknown[] }).operations.at(-1);
        expect(last).toMatchObject({ type });
        expect(accepts(last)).toBe(true);
        expect(
          applyDesignOperationBatch(
            createEditorSession(createBlankDocument()),
            example,
          ),
        ).toMatchObject({ success: true });
      }
    }
    expect(data.truncated).toBe(Boolean(data.nextCursor));
    if (data.truncated) {
      expect(data.nextCursor).toEqual(expect.any(String));
      expect(data.nextCursor).not.toBe(cursor);
    }
    cursor = data.nextCursor ?? undefined;
  } while (cursor);
  expect(documentCount).toBe(1);
  expect(elements).toEqual([
    'frame',
    'rectangle',
    'ellipse',
    'polygon',
    'icon',
    'text',
  ]);
  expect(operations).toEqual([
    'insert',
    'update',
    'copy',
    'replace',
    'move',
    'delete',
  ]);
});

it('omits examples when combining selected elements and operations', async () => {
  const result = await query({
    elementTypes: ['frame'],
    operations: ['move'],
    includeExamples: false,
  });
  expect(result.isError).not.toBe(true);
  const data = result.structuredContent as Page;
  expect(data.elements!.frame).not.toHaveProperty('examples');
  expect(data.operations!.move).not.toHaveProperty('examples');
});

it.each([
  { elementTypes: ['line'] },
  { operations: ['rotate'] },
  { full: true, cursor: '95' },
])('rejects invalid schema selectors %j', async (args) => {
  expect((await query(args)).isError).toBe(true);
});
