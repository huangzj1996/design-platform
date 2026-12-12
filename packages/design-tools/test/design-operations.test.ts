import { expect, it } from 'vitest';
import { validateDesignDocument } from '@design-ai/design-schema';
import {
  designOperationFailure,
  designOperationSuccess,
  invalidDocumentError,
  parseDesignOperationRequest,
  validateDesignOperationRequest,
  type DesignOperation,
} from '../src';

const minimal = [
  { type: 'insert', parentId: null, element: { type: 'frame' } },
  { type: 'update', id: 'title', properties: { name: '标题' } },
  { type: 'copy', id: 'title', parentId: null },
  { type: 'replace', id: 'title', element: { type: 'rectangle' } },
  { type: 'move', id: 'title', parentId: null },
  { type: 'delete', id: 'title' },
] satisfies DesignOperation[];

it.each(minimal)(
  'parses a minimal $type without filling omitted fields',
  (operation) => {
    const request = { operations: [operation] };
    expect(parseDesignOperationRequest(JSON.stringify(request))).toStrictEqual({
      ok: true,
      request,
    });
  },
);

it('preserves identifiers, partial objects and unresolved v2 bindings', () => {
  const request = {
    operations: [
      {
        type: 'insert',
        ref: 'card',
        parentId: null,
        index: 0,
        element: {
          type: 'frame',
          layout: 'vertical',
          padding: 24,
          children: [
            {
              type: 'text',
              textStyle: { content: '@card', fontSize: '$size' },
            },
            { type: 'icon', library: 'lucide', icon: 'star' },
          ],
        },
      },
      {
        type: 'copy',
        ref: 'copy',
        id: '@@card',
        parentId: '@card',
        overrides: {
          stroke: { width: 2 },
          fill: [{ type: 'color', color: '$brand' }],
        },
      },
      {
        type: 'update',
        id: ' title ',
        properties: { textStyle: { fontSize: 24 } },
        unset: ['textStyle.letterSpacing', 'cornerRadius'],
      },
      { type: 'update', id: '@copy', unset: ['stroke.width'] },
      { type: 'move', id: '@missing', parentId: '@@real', index: 3 },
    ],
  };
  expect(parseDesignOperationRequest(JSON.stringify(request))).toStrictEqual({
    ok: true,
    request,
  });
});

it.each([
  ['{', '$'],
  ['null', '$'],
  ['[]', '$'],
  ['{}', '$.operations'],
  ['{"operations":[]}', '$.operations'],
  ['{"operations":{}}', '$.operations'],
])(
  'rejects invalid JSON or request shape %s without an operation index',
  (text, path) => {
    expect(parseDesignOperationRequest(text)).toStrictEqual({
      ok: false,
      error: { code: 'INVALID_OPERATION', path, message: expect.any(String) },
    });
  },
);

it.each([
  'windowId',
  'sessionId',
  'documentId',
  'taskId',
  'scope',
  'filePath',
  'version',
  'revision',
  'variables',
  'history',
  '__proto__',
])('rejects caller-supplied %s on both request and operation', (key) => {
  const extra = { [key]: 'forged' };
  for (const [request, path] of [
    [{ operations: minimal, ...extra }, `$.${key}`],
    [{ operations: [{ ...minimal[0], ...extra }] }, `$.operations[0].${key}`],
  ] as const) {
    expect(parseDesignOperationRequest(JSON.stringify(request))).toMatchObject({
      ok: false,
      error: { code: 'INVALID_OPERATION', path },
    });
  }
});

const update = { type: 'update', id: 'title' };
const copy = { type: 'copy', id: 'title', parentId: null };
const replace = { type: 'replace', id: 'title' };

it.each([
  [null, ''],
  [{}, '.type'],
  [{ type: 'rename' }, '.type'],
  [{ type: 'insert', element: { type: 'frame' } }, '.parentId'],
  [{ type: 'insert', parentId: null }, '.element'],
  [{ ...copy, ref: ' ' }, '.ref'],
  [{ ...copy, id: 1 }, '.id'],
  [{ ...copy, overrides: { children: [] } }, '.overrides.children'],
  [
    { ...copy, overrides: { stroke: { unknown: 1 } } },
    '.overrides.stroke.unknown',
  ],
  [{ ...replace, element: { type: 'rectangle', id: 'forged' } }, '.element.id'],
  [
    { ...replace, element: { type: 'text', textStyle: {} } },
    '.element.textStyle.content',
  ],
  [
    {
      ...replace,
      element: {
        type: 'frame',
        children: [
          { type: 'frame', children: [{ type: 'rectangle', id: 'forged' }] },
        ],
      },
    },
    '.element.children[0].children[0].id',
  ],
  [
    {
      ...minimal[0],
      element: { type: 'frame', children: [{ type: 'ellipse', id: 'forged' }] },
    },
    '.element.children[0].id',
  ],
  [{ type: 'move', id: 'title', parentId: 1 }, '.parentId'],
  [{ type: 'move', id: 'title', parentId: '  ' }, '.parentId'],
  [{ type: 'delete', id: '' }, '.id'],
  [{ type: 'delete', id: 'title', index: 0 }, '.index'],
  [update, ''],
  [{ ...update, properties: {}, unset: [] }, ''],
  [{ ...update, properties: { textStyle: {} } }, ''],
  [{ ...update, properties: { id: 'other' } }, '.properties.id'],
  [{ ...update, properties: { type: 'text' } }, '.properties.type'],
  [{ ...update, properties: { visible: true } }, '.properties.visible'],
  [{ ...update, properties: { name: undefined } }, '.properties.name'],
  [
    { ...update, properties: { textStyle: { content: undefined } } },
    '.properties.textStyle.content',
  ],
  [
    { ...update, properties: { textStyle: { fontSize: false } } },
    '.properties.textStyle.fontSize',
  ],
  [
    { ...update, properties: { fill: [{ type: 'color' }] } },
    '.properties.fill[0].color',
  ],
  [{ ...update, properties: { name: '标题' }, unset: ['name'] }, '.unset[0]'],
  [
    { ...update, properties: { stroke: { width: 1 } }, unset: ['stroke'] },
    '.unset[0]',
  ],
  [
    {
      ...update,
      properties: { textStyle: { fontSize: 12 } },
      unset: ['gap', 'textStyle.fontSize'],
    },
    '.unset[1]',
  ],
  [{ ...update, unset: ['textStyle.content'] }, '.unset[0]'],
  [{ ...update, unset: ['stroke.fill'] }, '.unset[0]'],
  [{ ...update, unset: ['fill.0.color'] }, '.unset[0]'],
  [{ ...update, unset: ['unknown'] }, '.unset[0]'],
] as const)(
  'locates invalid second operation %j at %s',
  (operation, suffix) => {
    const result = validateDesignOperationRequest({
      operations: [minimal[0], operation],
    });
    expect(result).toStrictEqual({
      ok: false,
      error: {
        code: 'INVALID_OPERATION',
        operationIndex: 1,
        path: `$.operations[1]${suffix}`,
        message: expect.any(String),
      },
    });
  },
);

it.each([-1, 1.5, '0', null])(
  'rejects invalid index %j and preserves the revision',
  (index) => {
    const result = validateDesignOperationRequest({
      operations: [{ ...copy, index }],
    });
    if (result.ok) throw new Error('Expected invalid index');
    expect(designOperationFailure(7, result.error)).toStrictEqual({
      success: false,
      revision: 7,
      error: {
        code: 'INVALID_INDEX',
        operationIndex: 0,
        path: '$.operations[0].index',
        message: expect.any(String),
      },
    });
  },
);

it('reports the revision, references and summary on success', () => {
  const references = { card: 'frame-1', title: 'text-1' };
  const summary = { created: 2, updated: 0, deleted: 0 };
  expect(designOperationSuccess(1, references, summary)).toStrictEqual({
    success: true,
    revision: 1,
    references,
    summary,
  });
});

it('keeps all v2 diagnostics without inventing a request path or operation index', () => {
  const result = validateDesignDocument({
    version: 2,
    children: [
      { type: 'frame', id: 'card', width: '$missing', height: '$other' },
    ],
  });
  if (result.ok) throw new Error('Expected unresolved variables');
  expect(result.errors).toHaveLength(2);
  expect(
    designOperationFailure(1, invalidDocumentError(result.errors)),
  ).toStrictEqual({
    success: false,
    revision: 1,
    error: {
      code: 'INVALID_DOCUMENT',
      message: expect.any(String),
      diagnostics: result.errors,
    },
  });
});
