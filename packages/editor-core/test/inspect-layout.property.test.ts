import type { DesignElement } from '@design-ai/design-schema';
import fc from 'fast-check';
import { expect, it } from 'vitest';
import { canvasObstacle, inspectLayout } from '../src';

const fill = [{ type: 'color' as const, color: '#0055cc' }];
const frame = {
  type: 'frame',
  layout: 'none',
  width: 100,
  height: 100,
} as const;
const tile = { type: 'rectangle', width: 20, height: 20, fill } as const;

function inspect(...children: DesignElement[]) {
  return inspectLayout({ version: 2, variables: {}, children });
}

it('新增页面避开旋转后伸出父框的子元素，隐藏不释放空间，相切仍可放置', () => {
  const offset = fc.integer({ min: -500, max: 500 });
  fc.assert(
    fc.property(
      offset,
      offset,
      fc.boolean(),
      fc.nat(100),
      (x, y, enabled, gap) => {
        const document = {
          version: 2 as const,
          variables: {},
          children: [
            {
              ...frame,
              id: 'parent',
              x,
              y,
              rotation: 90,
              enabled,
              children: [{ ...tile, id: 'child', x: 100 + gap, y: 40 }],
            },
          ],
        };
        const touching = {
          x: x + 60,
          y: y + 100 + gap,
          width: 200,
          height: 100,
        };
        expect(canvasObstacle(document, touching)).toBeUndefined();
        expect(canvasObstacle(document, { ...touching, x: x + 59 })).toBe(
          'child',
        );
      },
    ),
  );
});

it('越过画框边界不等同于裁剪，零宽描边仍有记录，隐藏子树退出布局', () => {
  const { elements, findings } = inspect({
    ...frame,
    id: 'page',
    layout: 'vertical',
    x: -20,
    y: -40,
    children: [
      {
        ...frame,
        id: 'hidden',
        enabled: false,
        children: [{ ...tile, id: 'nested' }],
      },
      { ...tile, id: 'spacer', height: 90 },
      { ...tile, id: 'footer', height: 24.3 },
      { ...tile, id: 'rule', width: 0, stroke: { fill, width: 1 } },
    ],
  });
  expect(elements.map(({ id }) => id)).toEqual([
    'page',
    'spacer',
    'footer',
    'rule',
  ]);
  expect(findings.filter((f) => f.elementId === 'footer')).toMatchObject([
    {
      type: 'overflow',
      containerId: 'page',
      overflow: { bottom: 14.3 },
      bounds: { x: -20, y: 50, width: 20, height: 24.3 },
    },
  ]);
  expect(findings).toContainEqual(
    expect.objectContaining({
      type: 'zero_size',
      elementId: 'rule',
      width: 0,
      height: 20,
    }),
  );
});

it('变换后的外接矩形相交时也能区分平行斜条、相切圆和真正的交叠', () => {
  const bar = { ...tile, width: 60, height: 4, rotation: 45 };
  const disk = { ...tile, type: 'ellipse' as const, x: 120 };
  const { findings } = inspect(
    { ...bar, id: 'a' },
    { ...bar, id: 'b', y: 10 },
    { ...disk, id: 'c' },
    { ...disk, id: 'd', x: 132, y: 16 },
    { ...tile, id: 'back', x: 150 },
    { ...tile, id: 'front', x: 164, y: -4 },
  );
  expect(findings).toMatchObject([
    {
      type: 'overlap',
      elementId: 'back',
      relatedIds: ['front'],
      bounds: { x: 164, y: 0, width: 6, height: 16 },
      area: 96,
    },
  ]);
});

it('旋转圆环只与环带上的元素相交，中心留空，跨分段的交叠合并为一次', () => {
  const { findings } = inspect(
    {
      type: 'ellipse',
      id: 'ring',
      width: 100,
      height: 100,
      rotation: 20,
      innerRadius: 0.85,
      fill,
    },
    { ...tile, id: 'center', x: 45, y: 45, width: 10, height: 10 },
    { ...tile, id: 'rim', x: 94, y: 45, width: 4, height: 10 },
  );
  expect(findings).toMatchObject([
    {
      type: 'overlap',
      elementId: 'ring',
      relatedIds: ['rim'],
      area: 40,
      bounds: { x: 94, y: 45, width: 4, height: 10 },
    },
  ]);
});

it('扇形从右侧顺时针绘制，只报告相交的象限', () => {
  const { findings } = inspect(
    { ...tile, id: 'top', x: 55, y: 25 },
    { ...tile, id: 'bottom', x: 55, y: 55 },
    {
      type: 'ellipse',
      id: 'sector',
      width: 100,
      height: 100,
      startAngle: 0,
      endAngle: 90,
      fill,
    },
  );
  expect(findings).toMatchObject([
    {
      type: 'overlap',
      elementId: 'bottom',
      relatedIds: ['sector'],
      area: 400,
    },
  ]);
});

it('跨零度的环形扇区按变量取值，祖先裁剪只保留环带的一半', () => {
  const { findings } = inspectLayout({
    version: 2,
    variables: {
      start: { type: 'number', value: 315 },
      end: { type: 'number', value: 45 },
      hole: { type: 'number', value: 0.5 },
    },
    children: [
      {
        ...frame,
        id: 'mask',
        height: 50,
        clip: true,
        children: [
          {
            type: 'ellipse',
            id: 'arc',
            width: 100,
            height: 100,
            startAngle: '$start',
            endAngle: '$end',
            innerRadius: '$hole',
            fill,
          },
        ],
      },
      { ...tile, id: 'center', x: 50, y: 40, width: 10, height: 10 },
      { ...tile, id: 'left', x: 5, y: 35, width: 10, height: 10 },
      { ...tile, id: 'across', x: 80, y: 40, width: 10, height: 20 },
    ],
  });
  const clipped = findings.find((f) => f.type === 'clipping');
  expect(clipped).toMatchObject({
    containerId: 'mask',
    elementId: 'arc',
    visibility: 'partial',
  });
  const sectorArea = (Math.PI * (50 ** 2 - 25 ** 2)) / 4;
  expect(Math.abs(clipped!.beforeArea - sectorArea)).toBeLessThan(2);
  expect(clipped!.visibleArea).toBeCloseTo(clipped!.beforeArea / 2, 4);
  expect(findings.filter((f) => f.type === 'overlap')).toMatchObject([
    {
      elementId: 'arc',
      relatedIds: ['across'],
      area: 100,
      bounds: { x: 80, y: 40, width: 10, height: 10 },
    },
  ]);
});

it('圆角画框的透明角落不会覆盖背景，裁剪来源仍是实际开启裁剪的祖先', () => {
  const { findings } = inspect(
    { ...tile, id: 'back', width: 4, height: 4 },
    {
      ...frame,
      id: 'round',
      fill,
      cornerRadius: 50,
      clip: true,
      children: [
        {
          ...frame,
          id: 'group',
          children: [{ ...tile, id: 'detail', width: 4, height: 4 }],
        },
      ],
    },
  );
  expect(findings).toMatchObject([
    {
      elementId: 'detail',
      type: 'clipping',
      source: 'ancestor',
      containerId: 'round',
      visibility: 'none',
      estimated: true,
    },
  ]);
});

it('透明背景本身不遮挡，保留跨页面的子元素交叠，裁掉的部分不参与相交', () => {
  const { findings } = inspect(
    {
      ...frame,
      id: 'a',
      fill: [{ type: 'color', color: '#ff000000' }],
      clip: true,
      children: [
        { ...tile, id: 'inside', x: 90 },
        { ...tile, id: 'outside', x: 120 },
      ],
    },
    {
      ...frame,
      id: 'b',
      x: 95,
      fill: [{ ...fill[0], opacity: 0 }],
      children: [
        { ...tile, id: 'logo' },
        { ...tile, id: 'decoration', x: 25 },
      ],
    },
  );
  expect(findings.filter((f) => f.type === 'overlap')).toMatchObject([
    {
      elementId: 'inside',
      relatedIds: ['logo'],
      area: 100,
    },
  ]);
  expect(findings.filter((f) => f.type === 'clipping')).toMatchObject([
    {
      elementId: 'inside',
      containerId: 'a',
      source: 'ancestor',
      visibility: 'partial',
      visibleArea: 200,
    },
    {
      elementId: 'outside',
      containerId: 'a',
      source: 'ancestor',
      visibility: 'none',
      visibleArea: 0,
    },
  ]);
});

it('固定宽度换行、固定高度不足、自身裁剪和祖先裁剪可区分', () => {
  const style = { content: '规格文字', fontSize: 10, lineHeight: 1, width: 20 };
  const text = {
    type: 'text' as const,
    textStyle: { ...style, textGrowth: 'fixed-width' as const },
  };
  const short = {
    ...text,
    textStyle: {
      ...style,
      textGrowth: 'fixed-width-height' as const,
      height: 10,
    },
  };
  const { findings } = inspect({
    ...frame,
    id: 'page',
    clip: true,
    children: [
      { ...text, id: 'wrap' },
      { ...short, id: 'short', x: 25 },
      { ...short, id: 'cut', x: 50, clip: true },
      { ...text, id: 'child', x: 75, y: 90 },
    ],
  });
  expect(findings.filter((f) => f.type === 'text_overflow')).toMatchObject(
    ['short', 'cut'].map((elementId) => ({
      elementId,
      required: { width: 20, height: 20 },
      available: { width: 20, height: 10 },
      lineCount: 2,
      estimated: true,
    })),
  );
  expect(findings.filter((f) => f.type === 'clipping')).toMatchObject([
    { elementId: 'cut', source: 'self', containerId: 'cut', visibleArea: 200 },
    {
      elementId: 'child',
      source: 'ancestor',
      containerId: 'page',
      visibleArea: 200,
    },
  ]);
  expect(findings.some((f) => f.elementId === 'wrap')).toBe(false);
});

it('溢出文字的截图取证覆盖旋转后的整段文字及外框，自身裁剪时保留原框', () => {
  const text = {
    type: 'text' as const,
    rotation: 90,
    textStyle: {
      content: '规格文字',
      fontSize: 10,
      lineHeight: 1,
      width: 20,
      height: 10,
      textGrowth: 'fixed-width-height' as const,
    },
  };
  const { elements } = inspect(
    { ...text, id: 'overflow' },
    { ...text, id: 'clipped', x: 50, clip: true },
    {
      ...text,
      id: 'normal',
      x: 100,
      textStyle: { ...text.textStyle, content: '规格' },
    },
  );
  expect(elements[0]).toMatchObject({
    bounds: { x: 5, y: -5, width: 10, height: 20 },
    evidenceBounds: { x: -5, y: -5, width: 20, height: 20 },
  });
  expect(elements[1].evidenceBounds).toBeUndefined();
  expect(elements[2].evidenceBounds).toBeUndefined();
});

it('祖先旋转和翻转保持局部越界方向、裁剪面积和相交面积，接触边界不算相交', () => {
  const transform = fc.record({
    rotation: fc.integer({ min: -360, max: 360 }),
    flipHorizontal: fc.boolean(),
    flipVertical: fc.boolean(),
    x: fc.integer({ min: -500, max: 500 }),
    y: fc.integer({ min: -500, max: 500 }),
  });
  fc.assert(
    fc.property(
      transform,
      transform,
      fc.integer({ min: 0, max: 10 }),
      (root, child, overlap) => {
        const { findings } = inspect({
          ...frame,
          ...root,
          id: 'root',
          children: [
            {
              ...frame,
              ...child,
              id: 'inner',
              clip: true,
              children: [
                { ...tile, id: 'first', x: 70, y: 25 },
                { ...tile, id: 'second', x: 90 - overlap, y: 25 },
              ],
            },
          ],
        });
        const intersections = findings.filter((f) => f.type === 'overlap');
        expect(intersections.map((f) => f.area)).toEqual(
          overlap ? [20 * overlap] : [],
        );
        const clips = findings.filter((f) => f.type === 'clipping');
        expect(clips.map((f) => f.visibleArea)).toEqual(
          overlap < 10 ? [(10 + overlap) * 20] : [],
        );
        const exceeded = findings.filter(
          (f) => f.type === 'overflow' && f.containerId === 'inner',
        );
        expect(exceeded).toMatchObject(
          overlap < 10
            ? [{ elementId: 'second', overflow: { right: 10 - overlap } }]
            : [],
        );
      },
    ),
  );
});
