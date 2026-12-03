import {
  validateDesignDocument,
  type DesignDocument,
} from '@design-ai/design-schema';
import { shaderFillKey } from '@design-ai/editor-core';
import { describe, expect, it } from 'vitest';
import {
  buildCanvasScene,
  collectCanvasIconKeys,
  collectCanvasImageUrls,
  collectCanvasShaderFills,
  collectSceneSubtreeIds,
  findCanvasDropTarget,
  findCanvasSelection,
  loadCanvasIconPaints,
} from '../src/electron-render/canvas-scene';
import { findSceneNode } from './test-canvas-engine';

function documentFrom(input: unknown): DesignDocument {
  const result = validateDesignDocument(input);
  if (!result.ok) {
    throw new Error(JSON.stringify(result.errors));
  }
  return result.document;
}

const fiveElementDocument = {
  version: 2,
  children: [
    {
      id: 'frame',
      type: 'frame',
      layout: 'vertical',
      width: 400,
      height: 300,
      padding: [16, 16, 16, 16],
      gap: 8,
      fill: [{ type: 'color', color: '#ffffff' }],
      children: [
        {
          id: 'rectangle',
          type: 'rectangle',
          width: 100,
          height: 40,
          fill: [{ type: 'color', color: '#ff0000' }],
          stroke: { fill: [{ type: 'color', color: '#000000' }], width: 2 },
          cornerRadius: 4,
        },
        {
          id: 'ellipse',
          type: 'ellipse',
          width: 40,
          height: 40,
          fill: [{ type: 'color', color: '#00ff00' }],
        },
        {
          id: 'text',
          type: 'text',
          textStyle: {
            content: '标题',
            textGrowth: 'fixed-width-height',
            width: 40,
            height: 30,
            fontSize: 20,
            fontWeight: 700,
            lineHeight: 1.5,
            textAlign: 'center',
          },
          fill: [{ type: 'color', color: '#111111' }],
        },
        {
          id: 'icon',
          type: 'icon',
          library: 'lucide',
          icon: 'arrow-right',
          width: 24,
          height: 24,
        },
      ],
    },
  ],
};

describe('buildCanvasScene', () => {
  it('adapts the document with nesting, sibling order and layout boxes', () => {
    const scene = buildCanvasScene(documentFrom(fiveElementDocument));

    expect(scene).toMatchObject({ width: 400, height: 300 });
    expect(scene.roots).toHaveLength(1);

    const frame = findSceneNode(scene, 'frame');
    expect(frame.type).toBe('frame');
    expect(frame.box).toEqual({ x: 0, y: 0, width: 400, height: 300 });
    expect(frame.children.map((child) => child.id)).toEqual([
      'rectangle',
      'ellipse',
      'text',
      'icon',
    ]);
    expect(frame.children.map((child) => child.type)).toEqual([
      'rectangle',
      'ellipse',
      'text',
      'icon',
    ]);

    expect(findSceneNode(scene, 'rectangle').box).toEqual({
      x: 16,
      y: 16,
      width: 100,
      height: 40,
    });
    expect(findSceneNode(scene, 'ellipse').box).toEqual({
      x: 16,
      y: 64,
      width: 40,
      height: 40,
    });
    expect(findSceneNode(scene, 'text').box).toEqual({
      x: 16,
      y: 112,
      width: 40,
      height: 30,
    });
    expect(findSceneNode(scene, 'icon').box).toEqual({
      x: 16,
      y: 150,
      width: 24,
      height: 24,
    });
  });

  it('loads icon paints and draws them inside the icon element', async () => {
    const document = documentFrom(fiveElementDocument);

    expect(collectCanvasIconKeys(document)).toEqual(['lucide/arrow-right']);
    const icons = await loadCanvasIconPaints(collectCanvasIconKeys(document));
    expect(icons['lucide/arrow-right']?.map((paint) => paint.filled)).toEqual([
      false,
      false,
    ]);

    const icon = findSceneNode(buildCanvasScene(document, icons), 'icon');
    expect(icon.node.children?.map((child) => child.tag)).toEqual([
      'Path',
      'Path',
    ]);
  });

  it('resolves icon keys through variables and deduplicates them', () => {
    const document = documentFrom({
      version: 2,
      variables: {
        'icon-name': { type: 'string', value: 'Star' },
      },
      children: [
        {
          id: 'first-icon',
          type: 'icon',
          library: 'lucide',
          icon: '$icon-name',
          width: 24,
          height: 24,
        },
        {
          id: 'second-icon',
          type: 'icon',
          library: 'lucide',
          icon: 'star',
          width: 24,
          height: 24,
        },
      ],
    });

    expect(collectCanvasIconKeys(document)).toEqual(['lucide/star']);
  });

  it('maps stroke alignment and line style onto shape and text nodes', () => {
    const document = documentFrom({
      version: 2,
      variables: {
        'stroke-color': { type: 'color', value: '#3366ff' },
      },
      children: [
        {
          id: 'inner-dashed',
          type: 'rectangle',
          width: 40,
          height: 20,
          stroke: {
            fill: [{ type: 'color', color: '$stroke-color' }],
            width: 2,
            alignment: 'inner',
            style: 'dashed',
          },
        },
        {
          id: 'default-center',
          type: 'ellipse',
          width: 20,
          height: 20,
          stroke: { fill: [{ type: 'color', color: '#000000' }] },
        },
        {
          id: 'outer-dotted',
          type: 'rectangle',
          width: 30,
          height: 30,
          stroke: {
            fill: [{ type: 'color', color: '#ff0000' }],
            width: 4,
            alignment: 'outer',
            style: 'dotted',
          },
        },
        {
          id: 'text-stroke',
          type: 'text',
          textStyle: { content: '描边文字' },
          fill: [{ type: 'color', color: '#111111' }],
          stroke: {
            fill: [{ type: 'color', color: '#00aa00' }],
            width: 1,
            style: 'solid',
          },
        },
      ],
    });

    const scene = buildCanvasScene(document);
    expect(findSceneNode(scene, 'inner-dashed').node).toMatchObject({
      stroke: '#3366ff',
      strokeWidth: 2,
      strokeAlign: 'inside',
      dashPattern: [4, 4],
    });
    expect(findSceneNode(scene, 'inner-dashed').node.strokeCap).toBe('none');
    expect(findSceneNode(scene, 'default-center').node).toMatchObject({
      strokeWidth: 1,
      strokeAlign: 'center',
    });
    expect(
      findSceneNode(scene, 'default-center').node.dashPattern,
    ).toBeUndefined();
    expect(findSceneNode(scene, 'outer-dotted').node).toMatchObject({
      strokeAlign: 'outside',
      dashPattern: [1, 3],
      strokeCap: 'round',
    });
    expect(findSceneNode(scene, 'text-stroke').node).toMatchObject({
      stroke: '#00aa00',
      strokeWidth: 1,
      strokeAlign: 'center',
    });
    expect(
      findSceneNode(scene, 'text-stroke').node.dashPattern,
    ).toBeUndefined();
  });

  it('resolves variable values for the scene while the document keeps references', () => {
    const document = documentFrom({
      version: 2,
      variables: {
        'color-brand': { type: 'color', value: '#3366ff' },
        'label-title': { type: 'string', value: '欢迎' },
        'space-gap': { type: 'number', value: 8 },
        'size-width': { type: 'number', value: 120 },
      },
      children: [
        {
          id: 'variable-frame',
          type: 'frame',
          layout: 'vertical',
          width: 240,
          height: 200,
          padding: [10, 10, 10, 10],
          gap: '$space-gap',
          children: [
            {
              id: 'brand-block',
              type: 'rectangle',
              width: '$size-width',
              height: 20,
              fill: [{ type: 'color', color: '$color-brand' }],
            },
            {
              id: 'variable-title',
              type: 'text',
              textStyle: { content: '$label-title' },
              fill: [{ type: 'color', color: '$color-brand' }],
            },
          ],
        },
      ],
    });

    const scene = buildCanvasScene(document);

    expect(findSceneNode(scene, 'brand-block')).toMatchObject({
      box: { x: 10, y: 10, width: 120 },
    });
    expect(findSceneNode(scene, 'brand-block').node.fill).toBe('#3366ff');
    expect(findSceneNode(scene, 'variable-title').text).toBe('欢迎');
    expect(findSceneNode(scene, 'variable-title').node.fill).toBe('#3366ff');
    expect(findSceneNode(scene, 'variable-title').box.y).toBe(38);

    const frame = document.children[0];
    expect(frame).toMatchObject({ gap: '$space-gap' });
    if (frame?.type === 'frame') {
      expect(frame.children?.[0]).toMatchObject({
        width: '$size-width',
        fill: [{ type: 'color', color: '$color-brand' }],
      });
    }
  });
});

describe('findCanvasSelection', () => {
  const scene = buildCanvasScene(documentFrom(fiveElementDocument));

  it('describes the selected element outline and size tag', () => {
    const selection = findCanvasSelection(scene, 'rectangle');

    expect(selection).not.toBeNull();
    if (selection === null) {
      return;
    }

    expect(selection.box).toEqual({ x: 16, y: 16, width: 100, height: 40 });
    expect(selection.rotation).toBe(0);
    expect(selection.outline).toEqual({ color: '#4592FF', strokeWidth: 3 });
    expect(selection.sizeTag).toMatchObject({
      text: '100 × 40',
      fill: '#4592FF',
      color: '#FFFFFF',
      fontSize: 13,
      fontWeight: 600,
      cornerRadius: 7,
    });
    expect(selection.sizeTag.box).toMatchObject({ height: 24 });
    expect(selection.sizeTag.box.y).toBe(16 + 40 + 7);
    expect(
      selection.sizeTag.box.x + selection.sizeTag.box.width / 2,
    ).toBeCloseTo(16 + 100 / 2);
  });

  it('accumulates nested offsets for the selected element', () => {
    const selection = findCanvasSelection(scene, 'text');

    expect(selection?.box).toEqual({ x: 16, y: 112, width: 40, height: 30 });
    expect(selection?.sizeTag.text).toBe('40 × 30');
  });

  it('returns null for a missing selection or an unknown element', () => {
    expect(findCanvasSelection(scene, null)).toBeNull();
    expect(findCanvasSelection(scene, 'missing')).toBeNull();
  });
});

describe('findCanvasDropTarget', () => {
  const containers = documentFrom({
    version: 2,
    variables: {
      'do-clip': { type: 'boolean', value: true },
    },
    children: [
      {
        id: 'board',
        type: 'frame',
        layout: 'none',
        width: 400,
        height: 300,
        padding: [10, 10, 10, 10],
        children: [
          {
            id: 'card',
            type: 'frame',
            layout: 'none',
            x: 20,
            y: 20,
            width: 200,
            height: 120,
            padding: [10, 10, 10, 10],
            children: [
              {
                id: 'chip',
                type: 'rectangle',
                x: 30,
                y: 30,
                width: 40,
                height: 40,
              },
            ],
          },
          {
            id: 'overlay',
            type: 'frame',
            layout: 'none',
            x: 150,
            y: 30,
            width: 100,
            height: 100,
          },
        ],
      },
      {
        id: 'clipped',
        type: 'frame',
        layout: 'none',
        x: 500,
        y: 0,
        width: 100,
        height: 100,
        clip: '$do-clip',
        children: [
          {
            id: 'hidden',
            type: 'frame',
            layout: 'none',
            x: 200,
            y: 10,
            width: 20,
            height: 20,
          },
        ],
      },
      {
        id: 'auto',
        type: 'frame',
        layout: 'vertical',
        x: 0,
        y: 400,
        width: 200,
        height: 100,
        children: [
          {
            id: 'auto-child',
            type: 'frame',
            layout: 'none',
            width: 50,
            height: 50,
          },
        ],
      },
      {
        id: 'banner',
        type: 'frame',
        layout: 'vertical',
        x: 250,
        y: 60,
        width: 100,
        height: 50,
      },
    ],
  });
  const scene = buildCanvasScene(containers);
  const none: ReadonlySet<string> = new Set();

  it('returns the innermost free-layout container with absolute geometry', () => {
    expect(findCanvasDropTarget(scene, { x: 50, y: 50 }, none)).toEqual({
      parentId: 'card',
      box: { x: 30, y: 30, width: 200, height: 120 },
    });
  });

  it('prefers the front-most overlapping container', () => {
    // Both the card and the overlay contain this point; the overlay is the
    // later sibling, so it is painted on top.
    expect(findCanvasDropTarget(scene, { x: 180, y: 90 }, none).parentId).toBe(
      'overlay',
    );
  });

  it('targets a front-most auto-layout container', () => {
    // The banner is painted over the board and accepts auto-layout children.
    expect(findCanvasDropTarget(scene, { x: 260, y: 70 }, none).parentId).toBe(
      'banner',
    );
  });

  it('falls back to the root over blank canvas', () => {
    expect(findCanvasDropTarget(scene, { x: 450, y: 550 }, none)).toEqual({
      parentId: null,
      box: { x: 0, y: 0, width: scene.width, height: scene.height },
    });
  });

  it('skips excluded subtrees instead of targeting the dragged element', () => {
    const excluded = new Set(['overlay']);
    expect(
      findCanvasDropTarget(scene, { x: 180, y: 90 }, excluded).parentId,
    ).toBe('card');

    const dragBoard = new Set(['board', 'card', 'chip', 'overlay']);
    expect(
      findCanvasDropTarget(scene, { x: 50, y: 50 }, dragBoard).parentId,
    ).toBeNull();
  });

  it('reaches free frames nested inside auto layout and targets the auto frame', () => {
    expect(findCanvasDropTarget(scene, { x: 10, y: 410 }, none).parentId).toBe(
      'auto-child',
    );
    // Blank auto-layout space belongs to the innermost auto-layout container.
    expect(findCanvasDropTarget(scene, { x: 150, y: 450 }, none).parentId).toBe(
      'auto',
    );
  });

  it('honours clipping when searching children outside a frame', () => {
    // The hidden child sits outside its clipping frame and is not reachable.
    expect(
      findCanvasDropTarget(scene, { x: 705, y: 15 }, none).parentId,
    ).toBeNull();
  });

  it('collects one subtree with nested identities', () => {
    expect([...collectSceneSubtreeIds(scene, 'card')].sort()).toEqual([
      'card',
      'chip',
    ]);
    expect([...collectSceneSubtreeIds(scene, 'board')].sort()).toEqual([
      'board',
      'card',
      'chip',
      'overlay',
    ]);
    expect(collectSceneSubtreeIds(scene, 'missing').size).toBe(0);
  });
});

describe('findCanvasDropTarget auto-layout insertion', () => {
  const autoDocument = documentFrom({
    version: 2,
    children: [
      {
        id: 'dragged',
        type: 'rectangle',
        x: 0,
        y: 0,
        width: 20,
        height: 20,
      },
      {
        id: 'row',
        type: 'frame',
        layout: 'horizontal',
        x: 0,
        y: 50,
        width: 300,
        height: 60,
        padding: [10, 10, 10, 10],
        gap: 10,
        children: [
          { id: 'one', type: 'rectangle', width: 40, height: 20 },
          { id: 'two', type: 'rectangle', width: 40, height: 20 },
        ],
      },
      {
        id: 'column',
        type: 'frame',
        layout: 'vertical',
        x: 400,
        y: 0,
        width: 100,
        height: 200,
        padding: [10, 10, 10, 10],
        gap: 10,
        children: [
          { id: 'first', type: 'rectangle', width: 20, height: 20 },
          { id: 'second', type: 'rectangle', width: 20, height: 20 },
        ],
      },
    ],
  });
  const autoScene = buildCanvasScene(autoDocument);
  const none: ReadonlySet<string> = new Set();

  it('reports the boundary a horizontal pointer inserts at', () => {
    // Row content starts at (10, 60); one spans 10-50 and two 60-100.
    expect(
      findCanvasDropTarget(autoScene, { x: 5, y: 70 }, none),
    ).toMatchObject({
      parentId: 'row',
      insertion: { layout: 'horizontal', beforeId: 'one' },
    });
    expect(
      findCanvasDropTarget(autoScene, { x: 70, y: 70 }, none),
    ).toMatchObject({
      parentId: 'row',
      insertion: { layout: 'horizontal', beforeId: 'two' },
    });
    // The line sits in the gap, halfway between the two children.
    expect(
      findCanvasDropTarget(autoScene, { x: 70, y: 70 }, none).insertion?.line.x,
    ).toBe(55);

    const append = findCanvasDropTarget(autoScene, { x: 200, y: 70 }, none);
    expect(append.parentId).toBe('row');
    expect(append.insertion).toMatchObject({
      layout: 'horizontal',
      line: { x: 100 },
    });
    expect(append.insertion?.beforeId).toBeUndefined();
  });

  it('reports the boundary a vertical pointer inserts at', () => {
    // Column content starts at (410, 10); first spans 10-30, second 40-60.
    expect(
      findCanvasDropTarget(autoScene, { x: 420, y: 35 }, none),
    ).toMatchObject({
      parentId: 'column',
      insertion: { layout: 'vertical', beforeId: 'second' },
    });
    expect(
      findCanvasDropTarget(autoScene, { x: 420, y: 5 }, none),
    ).toMatchObject({
      parentId: 'column',
      insertion: { layout: 'vertical', beforeId: 'first' },
    });
  });

  it('maps the insertion past the excluded dragged child', () => {
    const draggedOne = new Set(['one', 'descendant']);
    // The pointer sits between one and two, but one is the preview and will
    // leave its slot, so the remaining insertion is before two.
    expect(
      findCanvasDropTarget(autoScene, { x: 70, y: 70 }, draggedOne),
    ).toMatchObject({
      parentId: 'row',
      insertion: { beforeId: 'two' },
    });
    // The line still sits in the visual gap the pointer is over.
    expect(
      findCanvasDropTarget(autoScene, { x: 70, y: 70 }, draggedOne).insertion
        ?.line.x,
    ).toBe(55);
  });
});

const imageDocument = documentFrom({
  version: 2,
  variables: {
    photo: { type: 'string', value: 'assets/photo.png' },
  },
  children: [
    {
      id: 'card',
      type: 'frame',
      width: 120,
      height: 80,
      fill: [{ type: 'image', url: '$photo', mode: 'contain' }],
      stroke: {
        fill: [{ type: 'image', url: 'assets/stroke.png', mode: 'stretch' }],
        width: 2,
      },
      children: [
        {
          id: 'inner',
          type: 'rectangle',
          width: 20,
          height: 20,
          fill: [{ type: 'image', url: 'assets/photo.png' }],
        },
        {
          id: 'empty',
          type: 'rectangle',
          width: 20,
          height: 20,
          fill: [{ type: 'image', url: '' }],
        },
      ],
    },
  ],
});

describe('canvas image assets', () => {
  it('collects resolved image references from fills and strokes', () => {
    expect(collectCanvasImageUrls(imageDocument)).toEqual([
      'assets/photo.png',
      'assets/stroke.png',
    ]);
  });

  it('passes resolved sources and fit modes to the scene paints', () => {
    const scene = buildCanvasScene(imageDocument, undefined, (url) =>
      url === 'assets/photo.png' ? 'data:image/png;base64,AAAA' : undefined,
    );

    expect(findSceneNode(scene, 'card').node.fill).toEqual({
      type: 'image',
      url: 'data:image/png;base64,AAAA',
      mode: 'fit',
    });
    // Unresolved assets are hidden instead of painting a broken reference.
    expect(findSceneNode(scene, 'card').node.stroke).toBeUndefined();
    expect(findSceneNode(scene, 'inner').node.fill).toEqual({
      type: 'image',
      url: 'data:image/png;base64,AAAA',
      mode: 'cover',
    });
  });
});

const shaderDocument = documentFrom({
  version: 2,
  variables: {
    source: { type: 'string', value: 'shaders/glow.frag' },
    half: { type: 'number', value: 0.5 },
  },
  children: [
    {
      id: 'card',
      type: 'frame',
      width: 120,
      height: 80,
      fill: [
        { type: 'color', color: '#ffffff' },
        {
          type: 'shader',
          url: '$source',
          opacity: 0.5,
          uniforms: { strength: '$half', enabled: true },
        },
      ],
      stroke: {
        fill: [{ type: 'shader', url: 'shaders/stroke.frag' }],
        width: 2,
      },
      children: [
        {
          id: 'inner',
          type: 'rectangle',
          width: 20,
          height: 20,
          fill: [{ type: 'shader', url: 'shaders/glow.frag' }],
        },
        {
          id: 'empty',
          type: 'rectangle',
          width: 20,
          height: 20,
          fill: [
            { type: 'color', color: '#eeeeee' },
            { type: 'shader', url: '' },
          ],
        },
      ],
    },
  ],
});

describe('canvas shader fills', () => {
  it('collects unique resolved shader requests with element sizes', () => {
    expect(collectCanvasShaderFills(shaderDocument)).toEqual([
      {
        url: 'shaders/glow.frag',
        uniforms: { strength: 0.5, enabled: true },
        width: 120,
        height: 80,
      },
      {
        url: 'shaders/stroke.frag',
        uniforms: {},
        width: 120,
        height: 80,
      },
      {
        url: 'shaders/glow.frag',
        uniforms: {},
        width: 20,
        height: 20,
      },
    ]);
  });

  it('passes rendered shader sources to the scene paints', () => {
    const scene = buildCanvasScene(
      shaderDocument,
      undefined,
      undefined,
      (request) =>
        request.url === 'shaders/glow.frag'
          ? `data:image/png;base64,${shaderFillKey(request)}`
          : undefined,
    );

    expect(findSceneNode(scene, 'card').node.fill).toEqual([
      { type: 'solid', color: '#ffffff' },
      {
        type: 'image',
        url: `data:image/png;base64,${shaderFillKey({
          url: 'shaders/glow.frag',
          uniforms: { strength: 0.5, enabled: true },
          width: 120,
          height: 80,
        })}`,
        mode: 'stretch',
        opacity: 0.5,
      },
    ]);
    expect(findSceneNode(scene, 'inner').node.fill).toEqual({
      type: 'image',
      url: `data:image/png;base64,${shaderFillKey({
        url: 'shaders/glow.frag',
        uniforms: {},
        width: 20,
        height: 20,
      })}`,
      mode: 'stretch',
    });
    // Unresolved shader strokes and empty references are skipped.
    expect(findSceneNode(scene, 'card').node.stroke).toBeUndefined();
    expect(findSceneNode(scene, 'empty').node.fill).toBe('#eeeeee');
  });
});
