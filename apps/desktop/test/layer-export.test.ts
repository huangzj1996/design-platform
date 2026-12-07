import { validateDesignDocument } from '@design-ai/design-schema';
import { describe, expect, it, vi } from 'vitest';
import { renderLayerExport } from '../src/electron-render/layer-export';

describe('导出图层资源', () => {
  const rectangle = (id: string, url: string, enabled = true) => ({
    id,
    type: 'rectangle',
    width: 50,
    height: 50,
    enabled,
    fill: [{ type: 'image', url }],
  });
  const validated = validateDesignDocument({
    version: 2,
    variables: {
      clear: { type: 'number', value: 0 },
    },
    children: [
      {
        id: 'frame',
        type: 'frame',
        width: 100,
        height: 100,
        children: [
          rectangle('visible', 'assets/missing.png'),
          rectangle('hidden', 'assets/hidden.png', false),
          {
            id: 'clear-frame',
            type: 'frame',
            width: 40,
            height: 40,
            opacity: '$clear',
            children: [
              rectangle('clear-descendant', 'assets/clear-descendant.png'),
            ],
          },
          {
            id: 'clear-paints',
            type: 'rectangle',
            width: 40,
            height: 40,
            fill: [
              { type: 'image', url: 'assets/clear-fill.png', opacity: 0 },
              { type: 'shader', url: 'assets/clear-shader.glsl', opacity: 0 },
            ],
            stroke: {
              width: '$clear',
              fill: [{ type: 'image', url: 'assets/zero-width.png' }],
            },
          },
          ...[
            { id: 'disabled-stroke', enabled: false },
            { id: 'clear-stroke', opacity: '$clear' },
            { id: 'clear-stroke-paint', fillOpacity: '$clear' },
          ].map(({ id, fillOpacity, ...stroke }) => ({
            id,
            type: 'rectangle',
            width: 40,
            height: 40,
            stroke: {
              ...stroke,
              width: 1,
              fill: [
                {
                  type: 'image',
                  url: `assets/${id}.png`,
                  opacity: fillOpacity,
                },
              ],
            },
          })),
        ],
      },
      rectangle('other', 'assets/unrelated.png'),
    ],
  });
  if (!validated.ok) throw new Error(JSON.stringify(validated.errors));

  it('拒绝从隐藏的选区导出', async () => {
    const loadImageAssets = vi.fn();
    await expect(
      renderLayerExport(
        {
          document: validated.document,
          elementId: 'hidden',
          filePath: null,
          format: 'png',
          scale: 1,
        },
        {
          loadImageAssets,
          loadShaderAssets: vi.fn(),
          renderShaderFill: vi.fn(),
        },
      ),
    ).rejects.toThrow('选中元素不可见');
    expect(loadImageAssets).not.toHaveBeenCalled();
  });

  it('只加载可见选区所需资源，并报告它们的加载失败', async () => {
    const loadImageAssets = vi.fn().mockResolvedValue({ assets: [] });
    const loadShaderAssets = vi.fn().mockResolvedValue({ assets: [] });
    await expect(
      renderLayerExport(
        {
          document: validated.document,
          elementId: 'frame',
          filePath: '/project/design.json',
          format: 'png',
          scale: 1,
        },
        {
          loadImageAssets,
          loadShaderAssets,
          renderShaderFill: vi.fn(),
        },
      ),
    ).rejects.toThrow('无法加载图片“assets/missing.png”');
    expect(loadImageAssets).toHaveBeenCalledExactlyOnceWith({
      filePath: '/project/design.json',
      urls: ['assets/missing.png'],
    });
    expect(loadShaderAssets).not.toHaveBeenCalled();
  });
});
