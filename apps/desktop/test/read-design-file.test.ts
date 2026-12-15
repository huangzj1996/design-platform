import { validateDesignDocument } from '@design-ai/design-schema';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readDesignFile } from '../src/electron-main/read-design-file';

let directory: string;

beforeEach(async () => {
  directory = await mkdtemp(path.join(tmpdir(), 'design-ai-open-'));
});

afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

async function writeText(name: string, contents: string): Promise<string> {
  const filePath = path.join(directory, name);
  await writeFile(filePath, contents, 'utf8');
  return filePath;
}

async function writeJson(name: string, value: unknown): Promise<string> {
  return writeText(name, JSON.stringify(value));
}

const frameWithText = {
  version: 2,
  children: [
    {
      id: 'frame-main',
      type: 'frame',
      layout: 'vertical',
      width: 640,
      height: 480,
      children: [
        { id: 'title', type: 'text', textStyle: { content: '设计标题' } },
        { id: 'caption', type: 'text', textStyle: { content: '说明文字' } },
      ],
    },
  ],
};

const pencilSample = `// Pencil 2.25 样稿，覆盖五种基础元素。
{
  "version": "2.25",
  "children": [
    {
      "id": "page",
      "type": "frame",
      "width": 320,
      "height": 200,
      "layout": "vertical",
      "padding": 12,
      "gap": 8,
      "children": [
        { "id": "label", "type": "text", "content": "来自 Pencil", "fontSize": 16 },
        { "id": "box", "type": "rectangle", "width": 40, "height": 20, "fill": "#FF0000" },
        { "id": "dot", "type": "ellipse", "width": 16, "height": 16, "fill": "#00FF00" },
        { "id": "icon", "type": "icon", "library": "lucide", "icon": "star", "width": 16, "height": 16 }
      ]
    },
    {
      "id": "unsupported",
      "type": "path",
      "children": [{ "id": "inner", "type": "text", "content": "不应导入" }]
    }
  ]
}`;

describe('readDesignFile', () => {
  it('opens a blank design document from a real temporary file', async () => {
    const filePath = await writeJson('blank.json', {
      version: 2,
      children: [],
    });

    const result = await readDesignFile(filePath);

    expect(result).toEqual({
      status: 'opened',
      filePath,
      linkIdentity: expect.any(String),
      document: { version: 2, children: [], variables: {} },
    });
    await expect(readFile(filePath, 'utf8')).resolves.toContain('"version":2');
  });

  it('opens a frame containing text and preserves ids, nesting and order', async () => {
    const filePath = await writeJson('frame.json', frameWithText);

    const result = await readDesignFile(filePath);

    expect(result.status).toBe('opened');
    if (result.status !== 'opened') {
      return;
    }

    const frame = result.document.children[0];
    expect(frame).toMatchObject({ id: 'frame-main', type: 'frame' });
    if (frame?.type !== 'frame') {
      throw new Error('Expected a frame');
    }
    expect(frame.children?.map((child) => child.id)).toEqual([
      'title',
      'caption',
    ]);
    expect(frame.children?.map((child) => child.type)).toEqual([
      'text',
      'text',
    ]);
  });

  it('rejects a native version 1 document', async () => {
    const filePath = await writeJson('legacy.json', {
      version: 1,
      children: [],
    });

    const result = await readDesignFile(filePath);

    expect(result.status).toBe('failed');
    if (result.status === 'failed') {
      expect(result.errors[0]).toMatchObject({
        code: 'unsupported_version',
        path: '$.version',
      });
    }
  });

  it('reports unparsable JSON without touching the file', async () => {
    const contents = '{ broken';
    const filePath = await writeText('broken.json', contents);

    const result = await readDesignFile(filePath);

    expect(result.status).toBe('failed');
    if (result.status === 'failed') {
      expect(result.filePath).toBe(filePath);
      expect(result.errors[0]).toMatchObject({
        code: 'invalid_json',
        path: '$',
      });
    }
    await expect(readFile(filePath, 'utf8')).resolves.toBe(contents);
  });

  it('surfaces version, structure, node and id diagnostics', async () => {
    const cases: Array<[string, unknown, string]> = [
      ['missing-version.json', { children: [] }, 'missing_version'],
      ['version-one.json', { version: 1, children: [] }, 'unsupported_version'],
      [
        'unknown-node.json',
        { version: 2, children: [{ id: 'a', type: 'chart' }] },
        'unknown_node_type',
      ],
      [
        'unknown-field.json',
        {
          version: 2,
          children: [
            {
              id: 'a',
              type: 'text',
              textStyle: { content: 'Hi' },
              shadow: {},
            },
          ],
        },
        'unknown_field',
      ],
      [
        'duplicate-id.json',
        {
          version: 2,
          children: [
            { id: 'same', type: 'text', textStyle: { content: 'One' } },
            { id: 'same', type: 'text', textStyle: { content: 'Two' } },
          ],
        },
        'duplicate_id',
      ],
      [
        'bad-structure.json',
        { version: 2, children: 'nope' },
        'invalid_structure',
      ],
      [
        'leaf-children.json',
        {
          version: 2,
          children: [
            {
              id: 'a',
              type: 'text',
              textStyle: { content: 'Hi' },
              children: [
                { id: 'b', type: 'text', textStyle: { content: 'Nested' } },
              ],
            },
          ],
        },
        'invalid_children',
      ],
    ];

    for (const [name, value, code] of cases) {
      const filePath = await writeJson(name, value);
      const result = await readDesignFile(filePath);

      expect(result.status, name).toBe('failed');
      if (result.status === 'failed') {
        expect(
          result.errors.map((error) => error.code),
          name,
        ).toContain(code);
        for (const error of result.errors) {
          expect(error.path.length, name).toBeGreaterThan(0);
          expect(error.message.length, name).toBeGreaterThan(0);
        }
      }
    }
  });

  it('reports a readable diagnostic when the file cannot be read', async () => {
    const filePath = path.join(directory, 'missing.json');

    const result = await readDesignFile(filePath);

    expect(result.status).toBe('failed');
    if (result.status === 'failed') {
      expect(result.errors[0]).toMatchObject({
        code: 'file_read_error',
        path: '$',
      });
      expect(result.errors[0]?.message.length).toBeGreaterThan(0);
    }
  });

  it('imports a Pencil 2.25 file with comments and reports conversion diagnostics', async () => {
    const filePath = await writeText('sample.pen', pencilSample);

    const result = await readDesignFile(filePath);

    expect(result.status).toBe('imported');
    if (result.status !== 'imported') {
      return;
    }

    expect(result.sourcePath).toBe(filePath);
    expect(result.document.version).toBe(2);
    expect(result.document.filePath).toBeUndefined();
    expect(result.document.children.map((child) => child.id)).toEqual(['page']);
    expect(result.warnings).toEqual([
      expect.objectContaining({
        code: 'unsupported_node',
        path: '$.children[1]',
      }),
    ]);
    expect(validateDesignDocument(result.document).ok).toBe(true);

    const page = result.document.children[0];
    if (page?.type !== 'frame') {
      throw new Error('Expected the imported page frame');
    }
    expect(page.children?.map((child) => child.id)).toEqual([
      'label',
      'box',
      'dot',
      'icon',
    ]);
    expect(page.children?.map((child) => child.type)).toEqual([
      'text',
      'rectangle',
      'ellipse',
      'icon',
    ]);
    expect(page.children?.[0]).toMatchObject({
      id: 'label',
      type: 'text',
      textStyle: { content: '来自 Pencil', fontSize: 16 },
    });
    expect(page.children?.[1]).toMatchObject({
      id: 'box',
      type: 'rectangle',
      fill: [{ type: 'color', color: '#FF0000' }],
    });
    await expect(readFile(filePath, 'utf8')).resolves.toBe(pencilSample);
  });

  it('imports hidden elements while retaining their original opacity', async () => {
    const filePath = await writeText(
      'hidden.pen',
      `{
        "version": "2.25",
        "variables": {
          "show-title": { "type": "boolean", "value": false }
        },
        "children": [
          {
            "id": "hidden-literal",
            "type": "rectangle",
            "width": 20,
            "height": 20,
            "opacity": 0.5,
            "enabled": false
          },
          {
            "id": "hidden-binding",
            "type": "text",
            "content": "隐藏标题",
            "enabled": "$show-title"
          }
        ]
      }`,
    );

    const result = await readDesignFile(filePath);

    expect(result.status).toBe('imported');
    if (result.status !== 'imported') {
      return;
    }
    expect(result.document.children).toMatchObject([
      { id: 'hidden-literal', enabled: false, opacity: 0.5 },
      { id: 'hidden-binding', enabled: false },
    ]);
    expect(result.document.children[1]).not.toHaveProperty('opacity');
    expect(result.document.variables).toEqual({
      'show-title': { type: 'boolean', value: false },
    });
  });

  it('reports Pencil parse, version and all-skipped failures', async () => {
    const cases: Array<[string, string, string]> = [
      ['broken.pen', '{ not json', 'invalid_json'],
      [
        'newer.pen',
        '{ "version": "2.26", "children": [] }',
        'unsupported_version',
      ],
      [
        'skipped.pen',
        '{ "version": "2.25", "children": [{ "id": "p", "type": "path" }] }',
        'empty_import',
      ],
    ];

    for (const [name, contents, code] of cases) {
      const filePath = await writeText(name, contents);
      const result = await readDesignFile(filePath);

      expect(result.status, name).toBe('failed');
      if (result.status === 'failed') {
        expect(result.filePath, name).toBe(filePath);
        expect(
          result.errors.map((error) => error.code),
          name,
        ).toContain(code);
        for (const error of result.errors) {
          expect(error.path.length, name).toBeGreaterThan(0);
          expect(error.message.length, name).toBeGreaterThan(0);
        }
      }
      await expect(readFile(filePath, 'utf8'), name).resolves.toBe(contents);
    }
  });
});
