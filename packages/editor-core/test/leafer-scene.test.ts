import { Path } from '@leafer-ui/draw';
import { validateDesignDocument } from '@design-ai/design-schema';
import { describe, expect, it } from 'vitest';
import type { ShaderFillSourceRequest } from '../src/fill-layers';
import {
  createLeaferScene,
  selectedElementId,
  type LeaferSceneNode,
} from '../src/leafer/scene';

function documentFrom(input: unknown) {
  const result = validateDesignDocument(input);
  if (!result.ok) {
    throw new Error(JSON.stringify(result.errors));
  }
  return result.document;
}

function findNode(
  nodes: readonly LeaferSceneNode[],
  id: string,
): LeaferSceneNode {
  const visit = (
    candidates: readonly LeaferSceneNode[],
  ): LeaferSceneNode | undefined => {
    for (const node of candidates) {
      if (node.id === id) {
        return node;
      }
      const nested = visit(node.children);
      if (nested !== undefined) {
        return nested;
      }
    }
    return undefined;
  };
  const node = visit(nodes);
  if (node === undefined) {
    throw new Error(`No Leafer node for ${id}`);
  }
  return node;
}

const document = documentFrom({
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
      clip: true,
      children: [
        {
          id: 'rectangle',
          type: 'rectangle',
          width: 100,
          height: 40,
          fill: [{ type: 'color', color: '#ff0000', opacity: 0.5 }],
          stroke: { fill: [{ type: 'color', color: '#000000' }], width: 2 },
          cornerRadius: 4,
        },
        { id: 'second', type: 'rectangle', width: 40, height: 20 },
      ],
    },
  ],
});

describe('createLeaferScene', () => {
  it('renders saved outer and inner shadows with variable-backed parameters', () => {
    const document = documentFrom({
      version: 2,
      variables: {
        ink: { type: 'color', value: '#10203080' },
        offset: { type: 'number', value: -3 },
      },
      children: [
        {
          id: 'shape',
          type: 'rectangle',
          width: 40,
          height: 25,
          fill: [{ type: 'color', color: '#ffffff' }],
          effect: [
            {
              type: 'drop_shadow',
              color: '$ink',
              offsetX: '$offset',
              offsetY: 6,
              blurRadius: 8,
            },
            {
              type: 'inner_shadow',
              color: '#405060',
              offsetX: 4,
              offsetY: -2,
              blurRadius: 5,
            },
          ],
        },
      ],
    });
    const scene = createLeaferScene(
      documentFrom(JSON.parse(JSON.stringify(document))),
    );

    expect(findNode(scene.roots, 'shape').node).toMatchObject({
      shadow: [{ color: '#10203080', x: -3, y: 6, blur: 8 }],
      innerShadow: [{ color: '#405060', x: 4, y: -2, blur: 5 }],
    });
  });

  it('renders saved stroke opacity, custom segments, caps and joins without changing fill', () => {
    const stroke = {
      fill: [{ type: 'color', color: '#3366ff', opacity: 0.5 }],
      opacity: 0.5,
      width: 2,
      alignment: 'outer',
      style: 'custom',
      dashPattern: [6, 3, 1, 2],
      cap: 'square',
      join: 'bevel',
    };
    const document = documentFrom({
      version: 2,
      children: [
        {
          id: 'shape',
          type: 'rectangle',
          width: 40,
          height: 25,
          fill: [{ type: 'color', color: '#ffffff' }],
          stroke,
        },
        {
          id: 'hidden-stroke',
          type: 'rectangle',
          width: 40,
          height: 25,
          fill: [{ type: 'color', color: '#ffffff' }],
          stroke: { ...stroke, enabled: false },
        },
      ],
    });
    const scene = createLeaferScene(
      documentFrom(JSON.parse(JSON.stringify(document))),
    );
    expect(findNode(scene.roots, 'shape').node).toMatchObject({
      fill: '#ffffff',
      stroke: {
        type: 'solid',
        color: { r: 51, g: 102, b: 255 },
        opacity: 0.25,
      },
      strokeWidth: 2,
      strokeAlign: 'outside',
      dashPattern: [6, 3, 1, 2],
      strokeCap: 'square',
      strokeJoin: 'bevel',
    });
    expect(findNode(scene.roots, 'hidden-stroke').node.fill).toBe('#ffffff');
    expect(findNode(scene.roots, 'hidden-stroke').node.stroke).toBeUndefined();
  });

  it('returns mountable nodes with ids, nesting and sibling order', () => {
    const scene = createLeaferScene(document);
    const frame = findNode(scene.roots, 'frame');
    const rectangle = findNode(scene.roots, 'rectangle');

    expect(scene).toMatchObject({ width: 400, height: 300 });
    expect(scene.roots).toHaveLength(1);
    expect(frame.node.tag).toBe('Frame');
    expect(frame.children.map((child) => child.id)).toEqual([
      'rectangle',
      'second',
    ]);
    expect(frame.children.map((child) => child.node.tag)).toEqual([
      'Rect',
      'Rect',
    ]);
    expect(rectangle.box).toEqual({ x: 16, y: 16, width: 100, height: 40 });
    expect(rectangle.node.x).toBe(16);
    expect(rectangle.node.y).toBe(16);
    expect(frame.node.children).toHaveLength(2);
    expect(frame.node.children?.[0]).toBe(rectangle.node);
    expect(rectangle.node.data).toEqual({ elementId: 'rectangle' });
  });

  it('keeps stop alpha when rendering stroke opacity on a gradient', () => {
    const document = documentFrom({
      version: 2,
      children: [
        {
          id: 'gradient-stroke',
          type: 'rectangle',
          width: 80,
          height: 40,
          stroke: {
            opacity: 0.5,
            fill: [
              {
                type: 'gradient',
                gradientType: 'linear',
                start: { x: 0, y: 0 },
                end: { x: 1, y: 1 },
                stops: [
                  { offset: 0, color: '#3366ff' },
                  { offset: 1, color: '#ff663033' },
                ],
              },
            ],
          },
        },
      ],
    });
    const { node } = findNode(
      createLeaferScene(document).roots,
      'gradient-stroke',
    );
    expect(node.stroke).toMatchObject({
      type: 'linear',
      opacity: 0.5,
      stops: [
        { offset: 0, color: { r: 51, g: 102, b: 255 } },
        { offset: 1, color: { r: 255, g: 102, b: 48, a: 0.2 } },
      ],
    });
  });

  it('maps v2 paint, radius, clipping and opacity onto the node', () => {
    const frame = findNode(createLeaferScene(document).roots, 'frame');
    const rectangle = findNode(createLeaferScene(document).roots, 'rectangle');

    expect(frame.node.overflow).toBe('hide');
    expect(frame.node.fill).toBe('#ffffff');
    expect(rectangle.node.fill).toEqual({
      type: 'solid',
      color: { r: 255, g: 0, b: 0 },
      opacity: 0.5,
    });
    expect(rectangle.node.stroke).toBe('#000000');
    expect(rectangle.node.strokeWidth).toBe(2);
    expect(rectangle.node.cornerRadius).toBe(4);
  });

  it('maps clipping declarations on non-frame element types', () => {
    const clipped = documentFrom({
      version: 2,
      children: [
        {
          id: 'label',
          type: 'text',
          textStyle: {
            content: '标题',
            textGrowth: 'fixed-width-height',
            width: 40,
            height: 20,
          },
          clip: true,
        },
        {
          id: 'star',
          type: 'icon',
          width: 20,
          height: 20,
          library: 'lucide',
          icon: 'star',
          clip: true,
        },
        { id: 'box', type: 'rectangle', width: 20, height: 20, clip: true },
      ],
    });

    const scene = createLeaferScene(clipped);
    const label = findNode(scene.roots, 'label');
    const star = findNode(scene.roots, 'star');
    const box = findNode(scene.roots, 'box');

    expect(label.clips).toBe(true);
    expect(label.node.textOverflow).toBe('hide');
    expect(star.clips).toBe(true);
    expect(star.node.overflow).toBe('hide');
    expect(box.clips).toBe(true);
    expect(box.node.data).toEqual({ elementId: 'box' });
  });

  it('stacks solid layers bottom to top with independent color alpha and layer opacity', () => {
    const layered = documentFrom({
      version: 2,
      children: [
        {
          id: 'layered',
          type: 'rectangle',
          width: 20,
          height: 10,
          fill: [
            { type: 'color', color: '#112233' },
            { type: 'color', color: '#44556680' },
            { type: 'color', color: '#77889980', opacity: 0.25 },
          ],
        },
      ],
    });

    const node = findNode(createLeaferScene(layered).roots, 'layered');

    // Leafer paints array entries in order, so the stored bottom-to-top list
    // puts the last layer on top. The alpha byte and layer opacity stay
    // independent in the adapted paint.
    expect(node.node.fill).toEqual([
      { type: 'solid', color: '#112233' },
      { type: 'solid', color: '#44556680' },
      {
        type: 'solid',
        color: { r: 119, g: 136, b: 153, a: 128 / 255 },
        opacity: 0.25,
      },
    ]);
  });

  it('resolves variable references for rendering only', () => {
    const variableDocument = documentFrom({
      version: 2,
      variables: {
        'brand-color': { type: 'color', value: '#3366ff' },
        'box-width': { type: 'number', value: 120 },
      },
      children: [
        {
          id: 'bound',
          type: 'rectangle',
          width: '$box-width',
          height: 20,
          fill: [{ type: 'color', color: '$brand-color' }],
        },
      ],
    });

    const scene = createLeaferScene(variableDocument);
    const bound = findNode(scene.roots, 'bound');

    expect(bound.node.width).toBe(120);
    expect(bound.node.fill).toBe('#3366ff');
    expect(variableDocument.children[0]).toMatchObject({
      width: '$box-width',
      fill: [{ type: 'color', color: '$brand-color' }],
    });
  });

  it('marks free- and auto-layout elements as movable and draggable', () => {
    const freeDocument = documentFrom({
      version: 2,
      children: [
        {
          id: 'board',
          type: 'frame',
          layout: 'none',
          width: 400,
          height: 300,
          children: [
            {
              id: 'free',
              type: 'rectangle',
              x: 10,
              y: 10,
              width: 20,
              height: 20,
            },
            {
              id: 'stack',
              type: 'frame',
              layout: 'vertical',
              width: 100,
              height: 100,
              children: [
                {
                  id: 'stacked',
                  type: 'rectangle',
                  width: 20,
                  height: 20,
                },
              ],
            },
          ],
        },
      ],
    });

    const scene = createLeaferScene(freeDocument);

    expect(findNode(scene.roots, 'board').movable).toBe(true);
    expect(findNode(scene.roots, 'free').movable).toBe(true);
    expect(findNode(scene.roots, 'stack').movable).toBe(true);
    expect(findNode(scene.roots, 'stacked').movable).toBe(true);
    expect(findNode(scene.roots, 'board').node.draggable).toBe(true);
    expect(findNode(scene.roots, 'free').node.draggable).toBe(true);
    expect(findNode(scene.roots, 'stack').node.draggable).toBe(true);
    expect(findNode(scene.roots, 'stacked').node.draggable).toBe(true);
  });

  it('resolves the element id from a nested hit target', () => {
    const frame = { data: { elementId: 'frame' }, parent: null };
    const path = { data: {}, parent: frame };

    expect(selectedElementId(path)).toBe('frame');
    expect(selectedElementId(undefined)).toBeNull();
    expect(
      selectedElementId({ data: { elementId: 42 }, parent: null }),
    ).toBeNull();
  });
});

const fiveElementDocument = documentFrom({
  version: 2,
  variables: {
    'brand-color': { type: 'color', value: '#3366ff' },
    'block-width': { type: 'number', value: 120 },
    'corner-radius': { type: 'number', value: 6 },
    title: { type: 'string', value: '你好' },
    'icon-name': { type: 'string', value: 'Star' },
  },
  children: [
    {
      id: 'frame',
      type: 'frame',
      layout: 'vertical',
      width: 360,
      height: 240,
      padding: 12,
      gap: 8,
      fill: [{ type: 'color', color: '#ffffff' }],
      clip: true,
      children: [
        {
          id: 'rectangle',
          type: 'rectangle',
          width: '$block-width',
          height: 40,
          fill: [{ type: 'color', color: '$brand-color' }],
          stroke: { fill: [{ type: 'color', color: '#000000' }], width: 2 },
          cornerRadius: '$corner-radius',
          opacity: 0.5,
          rotation: 15,
        },
        {
          id: 'ellipse',
          type: 'ellipse',
          width: 40,
          height: 40,
          fill: [{ type: 'color', color: '#00aa00', opacity: 0.5 }],
        },
        {
          id: 'text',
          type: 'text',
          textStyle: {
            content: '$title',
            textGrowth: 'fixed-width-height',
            width: 120,
            height: 48,
            fontFamily: 'Georgia',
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
          width: 48,
          height: 24,
          library: 'lucide',
          icon: '$icon-name',
          fill: [{ type: 'color', color: '$brand-color' }],
        },
      ],
    },
  ],
});

describe('five element types', () => {
  it('creates a mountable node type for every element', () => {
    const scene = createLeaferScene(fiveElementDocument);

    expect(scene).toMatchObject({ width: 360, height: 240 });
    expect(scene.roots).toHaveLength(1);
    expect(scene.roots[0]?.node.tag).toBe('Frame');
    expect(findNode(scene.roots, 'rectangle').node.tag).toBe('Rect');
    expect(findNode(scene.roots, 'ellipse').node.tag).toBe('Ellipse');
    expect(findNode(scene.roots, 'text').node.tag).toBe('Text');
    expect(findNode(scene.roots, 'icon').node.tag).toBe('Box');
  });

  it('keeps hierarchy, sibling order and element ids', () => {
    const frame = findNode(
      createLeaferScene(fiveElementDocument).roots,
      'frame',
    );

    expect(frame.type).toBe('frame');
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
    expect(frame.node.children?.map((child) => child.data)).toEqual([
      { elementId: 'rectangle' },
      { elementId: 'ellipse' },
      { elementId: 'text' },
      { elementId: 'icon' },
    ]);
    expect(frame.node.children?.[0]).toBe(frame.children[0]?.node);
    expect(frame.node.children?.[3]).toBe(frame.children[3]?.node);
  });

  it('reuses layout boxes as relative node geometry', () => {
    const scene = createLeaferScene(fiveElementDocument);
    const boxes = {
      frame: { x: 0, y: 0, width: 360, height: 240 },
      rectangle: { x: 12, y: 12, width: 120, height: 40 },
      ellipse: { x: 12, y: 60, width: 40, height: 40 },
      text: { x: 12, y: 108, width: 120, height: 48 },
      icon: { x: 12, y: 164, width: 48, height: 24 },
    };

    for (const [id, box] of Object.entries(boxes)) {
      const node = findNode(scene.roots, id);
      expect(node.box).toEqual(box);
      expect(node.node).toMatchObject({
        x: box.x,
        y: box.y,
        width: box.width,
        height: box.height,
      });
    }
  });

  it('renders paint, opacity and rotation while keeping variable references', () => {
    const scene = createLeaferScene(fiveElementDocument);
    const frame = findNode(scene.roots, 'frame');
    const rectangle = findNode(scene.roots, 'rectangle');
    const ellipse = findNode(scene.roots, 'ellipse');

    expect(frame.node.overflow).toBe('hide');
    expect(frame.node.fill).toBe('#ffffff');
    expect(rectangle.node.fill).toBe('#3366ff');
    expect(rectangle.node.stroke).toBe('#000000');
    expect(rectangle.node.strokeWidth).toBe(2);
    expect(rectangle.node.cornerRadius).toBe(6);
    expect(rectangle.node.opacity).toBe(0.5);
    expect(rectangle.node.rotation).toBe(15);
    expect(rectangle.node.origin).toBe('center');
    expect(ellipse.node.fill).toEqual({
      type: 'solid',
      color: { r: 0, g: 170, b: 0 },
      opacity: 0.5,
    });

    expect(fiveElementDocument.children[0]).toMatchObject({
      fill: [{ type: 'color', color: '#ffffff' }],
    });
    expect(rectangle.element).toMatchObject({
      width: '$block-width',
      fill: [{ type: 'color', color: '$brand-color' }],
      cornerRadius: '$corner-radius',
    });
  });

  it('renders text content and typography with v2 defaults', () => {
    const scene = createLeaferScene(fiveElementDocument);
    const text = findNode(scene.roots, 'text');

    expect(text.text).toBe('你好');
    expect(text.node).toMatchObject({
      text: '你好',
      fontFamily: 'Georgia',
      fontSize: 20,
      fontWeight: 700,
      lineHeight: { type: 'percent', value: 1.5 },
      textAlign: 'center',
      textWrap: 'break',
      verticalAlign: 'top',
      fill: '#111111',
    });
    expect(text.element).toMatchObject({
      textStyle: { content: '$title' },
    });

    const plain = findNode(
      createLeaferScene(
        documentFrom({
          version: 2,
          children: [
            { id: 'plain', type: 'text', textStyle: { content: 'Hi' } },
          ],
        }),
      ).roots,
      'plain',
    );
    expect(plain.node).toMatchObject({
      fontFamily: 'sans-serif',
      fontSize: 16,
      lineHeight: { type: 'percent', value: 1.2 },
      textWrap: 'none',
      fill: '#1f2328',
    });
  });

  it('keeps the whole declared text box hittable for dragging', () => {
    const scene = createLeaferScene(fiveElementDocument);
    const text = findNode(scene.roots, 'text');

    // Leafer hit-tests text by glyph rows only; the transparent background
    // box makes blank parts of the declared box count as the element.
    expect(text.node.boxStyle).toMatchObject({
      fill: 'rgba(0, 0, 0, 0)',
      hitFill: 'all',
    });
  });

  it('renders icons from resolved library and icon names', () => {
    const scene = createLeaferScene(fiveElementDocument);
    const icon = findNode(scene.roots, 'icon');

    expect(icon.icon).toEqual({
      library: 'lucide',
      icon: 'Star',
      color: '#3366ff',
      strokeWidth: 2,
    });
    const paints = icon.node.children ?? [];
    expect(paints.length).toBeGreaterThan(0);
    expect(selectedElementId(paints[0])).toBe('icon');
  });
});

describe('icon paints', () => {
  const starPaints = {
    'lucide/star': [
      { path: 'M12 2 L15 9 L22 9 L16 14 L18 21 L12 17 Z', filled: true },
      { path: 'M12 6 L12 18', filled: false },
    ],
  };

  it('draws icon paths as inner paint nodes scaled to the element box', () => {
    const icon = findNode(
      createLeaferScene(fiveElementDocument, { icons: starPaints }).roots,
      'icon',
    );

    const paints = icon.node.children ?? [];
    expect(paints).toHaveLength(2);
    expect(paints.map((paint) => paint.tag)).toEqual(['Path', 'Path']);
    expect(paints[0]).toBeInstanceOf(Path);

    const filled = paints[0] as Path;
    expect(filled.path).toBe(starPaints['lucide/star'][0]?.path);
    expect(filled.fill).toBe('#3366ff');
    expect(filled.stroke).toBe('#3366ff');
    expect(filled.strokeWidth).toBe(2);
    expect(filled.scaleX).toBe(2);
    expect(filled.scaleY).toBe(1);

    const stroked = paints[1] as Path;
    expect(stroked.fill).toBeUndefined();
    expect(stroked.stroke).toBe('#3366ff');
  });

  it('resolves the icon element from every inner paint node', () => {
    const icon = findNode(
      createLeaferScene(fiveElementDocument, { icons: starPaints }).roots,
      'icon',
    );

    for (const paint of icon.node.children ?? []) {
      expect(paint.data?.elementId).toBeUndefined();
      expect(selectedElementId(paint)).toBe('icon');
    }
  });

  it('applies one shadow to the combined icon paint', () => {
    const document = documentFrom({
      version: 2,
      children: [
        {
          id: 'icon',
          type: 'icon',
          library: 'lucide',
          icon: 'star',
          width: 48,
          height: 24,
          effect: [
            {
              type: 'drop_shadow',
              color: '#10101040',
              offsetX: 4,
              offsetY: 6,
              blurRadius: 8,
            },
          ],
        },
      ],
    });
    const icon = findNode(
      createLeaferScene(document, { icons: starPaints }).roots,
      'icon',
    );
    expect(icon.node.shadow).toEqual([
      { color: '#10101040', x: 4, y: 6, blur: 8 },
    ]);
    expect(icon.node.children?.map((path) => path.shadow)).toEqual([
      undefined,
      undefined,
    ]);
  });
});

describe('gradient paint adaptation', () => {
  const gradientDocument = documentFrom({
    version: 2,
    variables: {
      'brand-color': { type: 'color', value: '#3366ff' },
      'middle-stop': { type: 'number', value: 0.4 },
    },
    children: [
      {
        id: 'linear',
        type: 'rectangle',
        width: 100,
        height: 40,
        fill: [
          {
            type: 'gradient',
            gradientType: 'linear',
            start: { x: 0, y: 0.25 },
            end: { x: 1, y: 0.75 },
            stops: [
              { offset: 0, color: '#ffffff' },
              { offset: '$middle-stop', color: '$brand-color' },
              { offset: 1, color: '#112233' },
            ],
            opacity: 0.5,
          },
        ],
      },
      {
        id: 'radial',
        type: 'rectangle',
        width: 100,
        height: 50,
        fill: [
          {
            type: 'gradient',
            gradientType: 'radial',
            center: { x: 0.25, y: 0.5 },
            radius: 0.4,
            stops: [
              { offset: 0, color: '#ffffff' },
              { offset: 1, color: '#000000' },
            ],
          },
        ],
      },
      {
        id: 'angular',
        type: 'rectangle',
        width: 100,
        height: 50,
        fill: [
          {
            type: 'gradient',
            gradientType: 'angular',
            center: { x: 0.5, y: 0.5 },
            rotation: 45,
            stops: [
              { offset: 0, color: '#ff0000' },
              { offset: 1, color: '#0000ff' },
            ],
          },
        ],
      },
      {
        id: 'mesh',
        type: 'rectangle',
        width: 100,
        height: 50,
        fill: [
          {
            type: 'gradient',
            gradientType: 'mesh',
            points: [
              [
                { x: 0, y: 0, color: '#ff0000' },
                { x: 1, y: 0, color: '#00ff00' },
              ],
              [
                { x: 0, y: 1, color: '#0000ff' },
                { x: 1, y: 1, color: '#ffffff' },
              ],
            ],
            opacity: 0.4,
          },
        ],
      },
    ],
  });

  it('maps linear geometry and resolves bound stops for rendering only', () => {
    const linear = findNode(
      createLeaferScene(gradientDocument).roots,
      'linear',
    );

    expect(linear.node.fill).toEqual({
      type: 'linear',
      from: { type: 'percent', x: 0, y: 0.25 },
      to: { type: 'percent', x: 1, y: 0.75 },
      stops: [
        { offset: 0, color: '#ffffff' },
        { offset: 0.4, color: '#3366ff' },
        { offset: 1, color: '#112233' },
      ],
      opacity: 0.5,
    });
    // The source keeps the references that the canvas resolved.
    expect(linear.element).toMatchObject({
      fill: [
        {
          type: 'gradient',
          stops: [
            { offset: 0, color: '#ffffff' },
            { offset: '$middle-stop', color: '$brand-color' },
            { offset: 1, color: '#112233' },
          ],
        },
      ],
    });
  });

  it('maps radial center and radius onto a Leafer radial paint', () => {
    const radial = findNode(
      createLeaferScene(gradientDocument).roots,
      'radial',
    );

    expect(radial.node.fill).toEqual({
      type: 'radial',
      from: { type: 'percent', x: 0.25, y: 0.5 },
      to: { type: 'percent', x: 0.65, y: 0.5 },
      stops: [
        { offset: 0, color: '#ffffff' },
        { offset: 1, color: '#000000' },
      ],
    });
  });

  it('maps angular center and rotation onto a Leafer conic paint', () => {
    const angular = findNode(
      createLeaferScene(gradientDocument).roots,
      'angular',
    );

    expect(angular.node.fill).toEqual({
      type: 'angular',
      from: { type: 'percent', x: 0.5, y: 0.5 },
      rotation: 45,
      stops: [
        { offset: 0, color: '#ff0000' },
        { offset: 1, color: '#0000ff' },
      ],
    });
  });

  it('converts a mesh gradient into a stretchable image paint', () => {
    const mesh = findNode(createLeaferScene(gradientDocument).roots, 'mesh');
    const paint = mesh.node.fill as {
      type: string;
      url: string;
      mode: string;
      opacity?: number;
    };

    expect(paint).toMatchObject({
      type: 'image',
      mode: 'stretch',
      opacity: 0.4,
    });
    expect(paint.url.startsWith('data:image/svg+xml,')).toBe(true);
    const svg = decodeURIComponent(
      paint.url.slice('data:image/svg+xml,'.length),
    );
    expect(svg).toContain('viewBox="0 0 100 100"');
    // The 2x2 mesh is one cell subdivided into 16x16 interpolated polygons.
    expect(svg.match(/<polygon /g)).toHaveLength(256);
    expect(svg).toContain('points="0.00,0.00 6.25,0.00 6.25,6.25 0.00,6.25"');
    expect(svg).toMatch(/fill="#[\da-f]{6}"/);
  });

  it('keeps mesh vertex positions and alpha in the rasterized paint', () => {
    const moved = documentFrom({
      version: 2,
      children: [
        {
          id: 'mesh',
          type: 'rectangle',
          width: 100,
          height: 50,
          fill: [
            {
              type: 'gradient',
              gradientType: 'mesh',
              points: [
                [
                  { x: 0, y: 0, color: '#ff000080' },
                  { x: 0.5, y: 0, color: '#00ff00' },
                ],
                [
                  { x: 0, y: 1, color: '#0000ff' },
                  { x: 1, y: 1, color: '#ffffff' },
                ],
              ],
            },
          ],
        },
      ],
    });
    const paint = findNode(createLeaferScene(moved).roots, 'mesh').node
      .fill as { url: string };
    const svg = decodeURIComponent(
      paint.url.slice('data:image/svg+xml,'.length),
    );

    // The moved top-right vertex narrows the first cell's top edge.
    expect(svg).toContain('points="0.00,0.00 3.13,0.00 3.32,6.25 0.00,6.25"');
    expect(svg).toMatch(/fill-opacity="0\.[\d]+"/);
  });

  it('stacks gradients with solid layers in stored order', () => {
    const layered = documentFrom({
      version: 2,
      children: [
        {
          id: 'layered',
          type: 'rectangle',
          width: 40,
          height: 20,
          fill: [
            { type: 'color', color: '#112233' },
            {
              type: 'gradient',
              gradientType: 'linear',
              start: { x: 0, y: 0 },
              end: { x: 1, y: 1 },
              stops: [
                { offset: 0, color: '#ff0000' },
                { offset: 1, color: '#0000ff' },
              ],
              opacity: 0.5,
            },
            { type: 'color', color: '#ffffff80' },
          ],
        },
      ],
    });

    const node = findNode(createLeaferScene(layered).roots, 'layered');
    const paints = node.node.fill as Array<Record<string, unknown>>;

    expect(paints).toHaveLength(3);
    expect(paints[0]).toEqual({ type: 'solid', color: '#112233' });
    expect(paints[1]).toMatchObject({ type: 'linear', opacity: 0.5 });
    expect(paints[2]).toEqual({ type: 'solid', color: '#ffffff80' });
  });
});

describe('image paint adaptation', () => {
  const imageDocument = documentFrom({
    version: 2,
    variables: {
      photo: { type: 'string', value: 'assets/local.png' },
      remote: { type: 'string', value: 'https://example.com/remote.png' },
    },
    children: [
      {
        id: 'cover',
        type: 'rectangle',
        width: 100,
        height: 50,
        fill: [
          { type: 'color', color: '#112233' },
          { type: 'image', url: '$photo', mode: 'cover', opacity: 0.5 },
        ],
      },
      {
        id: 'contain',
        type: 'rectangle',
        width: 100,
        height: 50,
        fill: [{ type: 'image', url: '$remote', mode: 'contain' }],
      },
      {
        id: 'stretch',
        type: 'rectangle',
        width: 100,
        height: 50,
        fill: [{ type: 'image', url: 'assets/stretch.png', mode: 'stretch' }],
      },
      {
        id: 'default-mode',
        type: 'rectangle',
        width: 100,
        height: 50,
        fill: [{ type: 'image', url: 'assets/default.png' }],
      },
      {
        id: 'empty',
        type: 'rectangle',
        width: 100,
        height: 50,
        fill: [
          { type: 'color', color: '#ffffff' },
          { type: 'image', url: '' },
        ],
      },
    ],
  });

  it('maps fit modes and layer opacity onto Leafer image paints', () => {
    expect(
      findNode(createLeaferScene(imageDocument).roots, 'cover').node.fill,
    ).toEqual([
      { type: 'solid', color: '#112233' },
      {
        type: 'image',
        url: 'assets/local.png',
        mode: 'cover',
        opacity: 0.5,
      },
    ]);
    expect(
      findNode(createLeaferScene(imageDocument).roots, 'contain').node.fill,
    ).toEqual({
      type: 'image',
      url: 'https://example.com/remote.png',
      mode: 'fit',
    });
    expect(
      findNode(createLeaferScene(imageDocument).roots, 'stretch').node.fill,
    ).toEqual({
      type: 'image',
      url: 'assets/stretch.png',
      mode: 'stretch',
    });
    expect(
      findNode(createLeaferScene(imageDocument).roots, 'default-mode').node
        .fill,
    ).toEqual({
      type: 'image',
      url: 'assets/default.png',
      mode: 'cover',
    });
  });

  it('skips an image layer with an empty reference and keeps other layers', () => {
    expect(
      findNode(createLeaferScene(imageDocument).roots, 'empty').node.fill,
    ).toBe('#ffffff');
  });

  it('resolves loadable sources and hides failed layers', () => {
    const scene = createLeaferScene(imageDocument, {
      resolveImageUrl: (url) =>
        url === 'assets/local.png' ? 'data:image/png;base64,AAAA' : undefined,
    });

    expect(findNode(scene.roots, 'cover').node.fill).toEqual([
      { type: 'solid', color: '#112233' },
      {
        type: 'image',
        url: 'data:image/png;base64,AAAA',
        mode: 'cover',
        opacity: 0.5,
      },
    ]);
    expect(findNode(scene.roots, 'contain').node.fill).toBeUndefined();
    expect(findNode(scene.roots, 'empty').node.fill).toBe('#ffffff');
  });
});

describe('shader paint adaptation', () => {
  const shaderDocument = documentFrom({
    version: 2,
    variables: {
      source: { type: 'string', value: 'shaders/glow.frag' },
      half: { type: 'number', value: 0.5 },
    },
    children: [
      {
        id: 'shaded',
        type: 'rectangle',
        width: 100,
        height: 50,
        fill: [
          { type: 'color', color: '#112233' },
          {
            type: 'shader',
            url: '$source',
            opacity: 0.5,
            uniforms: {
              strength: '$half',
              enabled: true,
              offset: [0, 1],
            },
          },
        ],
        stroke: {
          width: 2,
          fill: [{ type: 'shader', url: 'shaders/stroke.frag' }],
        },
      },
      {
        id: 'empty',
        type: 'rectangle',
        width: 100,
        height: 50,
        fill: [
          { type: 'color', color: '#ffffff' },
          { type: 'shader', url: '' },
        ],
      },
      {
        id: 'unresolved',
        type: 'rectangle',
        width: 100,
        height: 50,
        fill: [{ type: 'shader', url: 'shaders/missing.frag' }],
      },
    ],
  });

  it('renders shader layers through resolved sources as stretch images', () => {
    const requests: ShaderFillSourceRequest[] = [];
    const scene = createLeaferScene(shaderDocument, {
      resolveShaderFill: (request) => {
        requests.push(request);
        return request.url === 'shaders/glow.frag'
          ? 'data:image/png;base64,SHADER'
          : undefined;
      },
    });

    expect(requests).toEqual([
      {
        url: 'shaders/glow.frag',
        uniforms: { strength: 0.5, enabled: true, offset: [0, 1] },
        width: 100,
        height: 50,
      },
      {
        url: 'shaders/stroke.frag',
        uniforms: {},
        width: 100,
        height: 50,
      },
      {
        url: 'shaders/missing.frag',
        uniforms: {},
        width: 100,
        height: 50,
      },
    ]);
    expect(findNode(scene.roots, 'shaded').node.fill).toEqual([
      { type: 'solid', color: '#112233' },
      {
        type: 'image',
        url: 'data:image/png;base64,SHADER',
        mode: 'stretch',
        opacity: 0.5,
      },
    ]);
    // Unresolved shader strokes are hidden instead of painting a broken source.
    expect(findNode(scene.roots, 'shaded').node.stroke).toBeUndefined();
  });

  it('skips empty and unresolved shader layers while other layers render', () => {
    const scene = createLeaferScene(shaderDocument, {
      resolveShaderFill: () => undefined,
    });

    expect(findNode(scene.roots, 'empty').node.fill).toBe('#ffffff');
    expect(findNode(scene.roots, 'unresolved').node.fill).toBeUndefined();
  });
});
