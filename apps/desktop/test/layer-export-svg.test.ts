// @vitest-environment jsdom
// cspell:ignore Fpbn opsz wght

import { readFile } from 'node:fs/promises';
import { validateDesignDocument } from '@design-ai/design-schema';
import {
  createLeaferScene,
  type LeaferSceneOptions,
} from '@design-ai/editor-core/leafer';
import { beforeAll, expect, it, vi } from 'vitest';

const defaultWidth = (text: string) => text.length * 8;
let measureWidth = defaultWidth;
let renderLayerSvg: typeof import('../src/electron-render/layer-export-svg').renderLayerSvg;
let layerExportBounds: typeof import('../src/electron-render/layer-export-bounds').layerExportBounds;

beforeAll(async () => {
  // Only Canvas drawing is stubbed. Leafer still resolves geometry and text rows.
  Object.assign(globalThis, {
    CanvasRenderingContext2D: class CanvasRenderingContext2D {},
    Path2D: class Path2D {},
    DragEvent: class DragEvent {},
    devicePixelRatio: 1,
  });
  const gradient = { addColorStop() {} };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    () =>
      ({
        measureText: (value: string) => ({ width: measureWidth(value) }),
        createLinearGradient: () => gradient,
        createRadialGradient: () => gradient,
        createConicGradient: () => gradient,
      }) as unknown as CanvasRenderingContext2D,
  );
  ({ renderLayerSvg } =
    await import('../src/electron-render/layer-export-svg'));
  ({ layerExportBounds } =
    await import('../src/electron-render/layer-export-bounds'));
});

function scene(element: unknown, options?: LeaferSceneOptions) {
  const result = validateDesignDocument({ version: 2, children: [element] });
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  const [root] = createLeaferScene(result.document, options).roots;
  if (!root) throw new Error('Expected element in the scene');
  return root;
}

function svgDocument(svg: string): Document {
  const result = new DOMParser().parseFromString(svg, 'image/svg+xml');
  expect(result.querySelector('parsererror')).toBeNull();
  return result;
}

it('scales the SVG viewport while preserving child paths and the frame clip', async () => {
  const root = scene({
    id: 'frame',
    type: 'frame',
    layout: 'none',
    x: 10,
    y: 20,
    width: 80,
    height: 60,
    clip: true,
    cornerRadius: [9, 0, 0, 0],
    children: [
      {
        id: 'rect',
        type: 'rectangle',
        x: 7,
        y: 11,
        width: 100,
        height: 35,
        fill: [{ type: 'color', color: '#112233' }],
      },
    ],
  });
  const rasterize = vi.fn();
  const result = await renderLayerSvg({
    root,
    bounds: { x: 10, y: 20, width: 80, height: 60 },
    scale: 3,
    rasterize,
  });
  const svg = svgDocument(result.svg);
  expect(svg.documentElement.getAttribute('viewBox')).toBe('10 20 80 60');
  expect(svg.documentElement.getAttribute('width')).toBe('240');
  expect(svg.documentElement.getAttribute('height')).toBe('180');
  expect(svg.querySelector('clipPath path')?.getAttribute('d')).toContain('C');
  expect(svg.querySelector('g[clip-path] path')?.getAttribute('fill')).toBe(
    '#112233',
  );
  expect(svg.querySelector('g[clip-path] g')?.getAttribute('transform')).toBe(
    'matrix(1 0 0 1 7 11)',
  );
  expect(result.rasterized).toBe(false);
  expect(rasterize).not.toHaveBeenCalled();
});

it('fits a rotated frame and its children in world coordinates without clipping', async () => {
  const root = scene({
    id: 'frame',
    type: 'frame',
    layout: 'none',
    width: 40,
    height: 30,
    rotation: 45,
    children: [
      {
        id: 'outside',
        type: 'rectangle',
        x: 90,
        y: 80,
        width: 40,
        height: 30,
        fill: [{ type: 'color', color: '#112233' }],
      },
      {
        id: 'transparent',
        type: 'rectangle',
        x: 500,
        width: 40,
        height: 30,
        opacity: 0,
        fill: [{ type: 'color', color: '#334455' }],
      },
    ],
  });
  const result = await renderLayerSvg({
    root,
    bounds: layerExportBounds(root),
    scale: 1,
    rasterize: vi.fn(),
  });
  const { documentElement } = svgDocument(result.svg);
  expect(Number(documentElement.getAttribute('width'))).toBeCloseTo(
    80 * Math.SQRT1_2,
  );
  expect(Number(documentElement.getAttribute('height'))).toBeCloseTo(
    240 * Math.SQRT1_2,
  );
});

it('preserves a gradient stroke and layered solid fills as vector paint', async () => {
  const root = scene({
    id: 'painted',
    type: 'rectangle',
    width: 80,
    height: 60,
    fill: [
      { type: 'color', color: '#112233' },
      { type: 'color', color: '#223344', opacity: 0.25 },
    ],
    stroke: {
      width: 4,
      alignment: 'outer',
      fill: [
        {
          type: 'gradient',
          gradientType: 'linear',
          start: { x: 0, y: 0 },
          end: { x: 1, y: 0 },
          stops: [
            { offset: 0, color: '#abc123' },
            { offset: 1, color: '#def456' },
          ],
        },
      ],
    },
  });
  const rasterize = vi.fn();
  const result = await renderLayerSvg({
    root,
    bounds: { x: -4, y: -4, width: 88, height: 68 },
    scale: 2,
    rasterize,
  });
  const svg = svgDocument(result.svg);
  const gradient = svg.querySelector('linearGradient');
  expect(gradient?.getAttribute('x2')).toBe('80');
  expect(
    gradient?.querySelector('stop:last-child')?.getAttribute('stop-color'),
  ).toBe('#def456');
  expect(
    svg.querySelector('path[fill-opacity="0.25"]')?.getAttribute('fill'),
  ).toBe('rgb(34,51,68)');
  expect(
    svg.querySelector('path[stroke-width="8"]')?.getAttribute('stroke'),
  ).toBe(`url(#${gradient?.id})`);
  expect(rasterize).not.toHaveBeenCalled();
});

it('rasterizes a text element without a usable font while preserving its vector sibling', async () => {
  const root = scene({
    id: 'frame',
    type: 'frame',
    layout: 'none',
    x: 10,
    y: 20,
    width: 80,
    height: 60,
    children: [
      { id: 'text', type: 'text', x: 4, y: 5, textStyle: { content: 'Hello' } },
      {
        id: 'rect',
        type: 'rectangle',
        width: 20,
        height: 10,
        fill: [{ type: 'color', color: '#112233' }],
      },
    ],
  });
  const rasterize = vi.fn(async () => 'data:image/png;base64,bGFiZWw=');
  const result = await renderLayerSvg({
    root,
    bounds: { x: 10, y: 20, width: 80, height: 60 },
    scale: 2,
    fonts: Promise.resolve([]),
    rasterize,
  });
  const svg = svgDocument(result.svg);
  expect(svg.querySelector('path')?.getAttribute('fill')).toBe('#112233');
  expect(svg.querySelector('image')?.getAttribute('href')).toBe(
    'data:image/png;base64,bGFiZWw=',
  );
  expect(svg.querySelector('image')?.getAttribute('x')).toBe('13');
  expect(svg.querySelector('image')?.getAttribute('transform')).toBe(
    'matrix(1 0 0 1 -10 -20)',
  );
  expect(rasterize).toHaveBeenCalledExactlyOnceWith(
    root.children[0].node,
    expect.objectContaining({ x: 13, y: 24 }),
  );
  expect(result.rasterized).toBe(false);
});

it('rasterizes an angular frame fill without flattening its vector child', async () => {
  const root = scene({
    id: 'frame',
    type: 'frame',
    layout: 'none',
    width: 80,
    height: 60,
    opacity: 0.5,
    fill: [
      {
        type: 'gradient',
        gradientType: 'angular',
        center: { x: 0.5, y: 0.5 },
        rotation: 45,
        stops: [
          { offset: 0, color: '#abc123' },
          { offset: 1, color: '#def456' },
        ],
      },
    ],
    children: [
      {
        id: 'rect',
        type: 'rectangle',
        x: 60,
        y: 40,
        width: 40,
        height: 40,
        fill: [{ type: 'color', color: '#112233' }],
      },
    ],
  });
  const rasterize = vi.fn(async () => 'data:image/png;base64,cGFpbnQ=');
  const result = await renderLayerSvg({
    root,
    bounds: { x: 0, y: 0, width: 100, height: 80 },
    scale: 3,
    rasterize,
  });
  const svg = svgDocument(result.svg);
  const group = svg.querySelector('g[opacity="0.5"]');
  expect(group?.querySelector('image + g path')?.getAttribute('fill')).toBe(
    '#112233',
  );
  expect(rasterize).toHaveBeenCalledExactlyOnceWith(
    root.node,
    { x: 0, y: 0, width: 80, height: 60 },
    'fill',
  );
  expect(result.rasterized).toBe(false);
});

it('marks the SVG as fully rasterized when its only layer requires a bitmap', async () => {
  const root = scene({
    id: 'rect',
    type: 'rectangle',
    width: 20,
    height: 10,
    fill: [{ type: 'color', color: '#112233' }],
    effect: [{ type: 'layer_blur', radius: 3 }],
  });
  const rasterize = vi.fn(async () => 'data:image/png;base64,cGFpbnQ=');
  const result = await renderLayerSvg({
    root,
    bounds: { x: -9, y: -9, width: 38, height: 28 },
    scale: 1,
    rasterize,
  });
  const svg = svgDocument(result.svg);
  expect(svg.querySelector('image')?.getAttribute('width')).toBe('38');
  expect(result.rasterized).toBe(true);
});

it('keeps frame children as vectors above the rasterized frame shadow', async () => {
  const root = scene({
    id: 'card',
    type: 'frame',
    width: 80,
    height: 60,
    opacity: 0.5,
    fill: [{ type: 'color', color: '#112233' }],
    effect: [
      {
        type: 'drop_shadow',
        color: '#00000080',
        offsetX: 0,
        offsetY: 4,
        blurRadius: 6,
      },
    ],
    children: [
      {
        id: 'content',
        type: 'rectangle',
        width: 40,
        height: 30,
        fill: [{ type: 'color', color: '#334455' }],
      },
    ],
  });
  const rasterize = vi.fn(async () => 'data:image/png;base64,cGFpbnQ=');
  const bounds = layerExportBounds(root);
  const result = await renderLayerSvg({ root, bounds, scale: 1, rasterize });
  const svg = svgDocument(result.svg);
  expect(
    svg
      .querySelector('g[opacity="0.5"] > image + g path')
      ?.getAttribute('fill'),
  ).toBe('#334455');
  expect(rasterize).toHaveBeenCalledExactlyOnceWith(
    root.node,
    bounds,
    'surface',
  );
  expect(result.rasterized).toBe(false);
});

it('keeps the bundled Inter face and escaped text in a self-contained SVG', async () => {
  const { create } = await import('fontkit');
  const font = create(
    await readFile('apps/desktop/public/fonts/InterVariable.woff2'),
  );
  if (!('unitsPerEm' in font)) throw new Error('Expected a single font');
  const optical = font.getVariation({ opsz: 32, wght: 650 });
  measureWidth = (text) =>
    (optical.layout(text).advanceWidth * 48) / font.unitsPerEm;
  try {
    const root = scene({
      id: 'text',
      type: 'text',
      textStyle: {
        content: 'A & B',
        fontFamily: 'Inter',
        fontSize: 48,
        fontWeight: 650,
      },
    });
    const rasterize = vi.fn();
    const result = await renderLayerSvg({
      root,
      bounds: { x: 0, y: 0, width: 80, height: 30 },
      scale: 1,
      rasterize,
    });
    const svg = svgDocument(result.svg);
    expect(svg.querySelector('text')?.textContent).toBe('A & B');
    expect(svg.querySelector('text')?.getAttribute('font-weight')).toBe('650');
    expect(svg.querySelector('style')?.textContent).toContain(
      'font-weight:100 900',
    );
    expect(svg.querySelector('style')?.textContent).toContain(
      'data:font/woff2;base64,',
    );
    expect(rasterize).not.toHaveBeenCalled();
  } finally {
    measureWidth = defaultWidth;
  }
});

it('rasterizes the backdrop and its predecessors while retaining later content and the frame stroke', async () => {
  const root = scene({
    id: 'frame',
    type: 'frame',
    layout: 'none',
    width: 80,
    height: 60,
    clip: true,
    cornerRadius: 4,
    fill: [{ type: 'color', color: '#001122' }],
    stroke: { width: 2, fill: [{ type: 'color', color: '#555555' }] },
    children: [
      {
        id: 'behind',
        type: 'rectangle',
        width: 70,
        height: 60,
        fill: [{ type: 'color', color: '#112233' }],
      },
      {
        id: 'glass',
        type: 'rectangle',
        width: 40,
        height: 40,
        effect: [{ type: 'background_blur', radius: 4 }],
      },
      {
        id: 'above',
        type: 'rectangle',
        x: 50,
        y: 20,
        width: 50,
        height: 20,
        fill: [{ type: 'color', color: '#334455' }],
      },
    ],
  });
  const rasterize = vi.fn(async () => 'data:image/png;base64,YmFja2Ryb3A=');
  const bounds = root.node.worldRenderBounds;
  const result = await renderLayerSvg({ root, bounds, scale: 1, rasterize });
  const svg = svgDocument(result.svg);
  expect(rasterize).toHaveBeenCalledExactlyOnceWith(
    root.node,
    expect.objectContaining({ x: -1, y: -1 }),
    { throughChild: 1, omitStroke: true },
  );
  expect(
    svg.querySelector('image + g[clip-path] path')?.getAttribute('fill'),
  ).toBe('#334455');
  expect(svg.querySelector('g[clip-path] + path')?.getAttribute('stroke')).toBe(
    '#555555',
  );
  expect(svg.querySelector('path[fill="#112233"]')).toBeNull();
  expect(result.rasterized).toBe(false);
});
