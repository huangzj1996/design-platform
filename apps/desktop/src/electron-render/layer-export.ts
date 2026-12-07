import {
  findLayoutNode,
  layoutDesignDocument,
  type DesignDocument,
  type LayoutNode,
} from '@design-ai/design-schema';
import {
  shaderFillKey,
  type LayerExportFormat,
  type LayerExportScale,
} from '@design-ai/editor-core';
import {
  collectLayerExportAssets,
  createLeaferSceneNode,
} from '@design-ai/editor-core/leafer';
import type { UI } from 'leafer-ui';
import type {
  DesignAiApi,
  LoadedImageAsset,
  LoadedShaderAsset,
} from '../electron-preload/contract';
import { loadCanvasIconPaints } from './canvas-scene';
import { errorMessage } from './error-message';
import type { LayerSvgRasterPart } from './layer-export-svg';
import type { LayerSvgLocalFont } from './layer-export-svg-font-access';
import type { ShaderFillRenderer } from './shader-render';

export interface RenderLayerExportInput {
  document: DesignDocument;
  elementId: string;
  filePath: string | null;
  format: LayerExportFormat;
  scale: LayerExportScale;
  fonts?: Promise<readonly LayerSvgLocalFont[]>;
}

export interface RenderedLayerExport {
  bytes: Uint8Array;
  rasterized: boolean;
}

interface LayerExportDependencies {
  loadImageAssets: DesignAiApi['loadImageAssets'];
  loadShaderAssets: DesignAiApi['loadShaderAssets'];
  renderShaderFill: ShaderFillRenderer;
}

type Bounds = ReturnType<UI['getBounds']>;
type BitmapFormat = Exclude<LayerExportFormat, 'svg'>;

function sourceOf(
  assets: ReadonlyMap<string, LoadedImageAsset | LoadedShaderAsset>,
  url: string,
  kind: string,
): string {
  const asset = assets.get(url);
  if (asset?.error !== undefined) throw new Error(asset.error.message);
  if (!asset?.source) throw new Error(`无法加载${kind}“${url}”`);
  return asset.source;
}

/** Avoids an extra pixel from floating-point error after a right-angle rotation. */
function stableExtent(value: number): number {
  const integer = Math.round(value);
  const tolerance = Math.max(value, 1) * Number.EPSILON * 4;
  return integer > 0 && Math.abs(value - integer) <= tolerance
    ? integer
    : value;
}

async function drawLayer<T>(
  node: UI,
  bounds: Bounds,
  scale: LayerExportScale,
  read: (canvas: HTMLCanvasElement) => T | Promise<T>,
): Promise<T> {
  const original = node.getBounds('render', 'world');
  // The plugin clips in scaled logical coordinates. Round the output only
  // after scaling, so fractional design bounds keep every painted pixel.
  const result = await node.export('canvas', {
    relative: 'world',
    scale,
    pixelRatio: 1,
    clip: {
      x: (bounds.x - original.x) * scale,
      y: (bounds.y - original.y) * scale,
      width: Math.ceil(stableExtent(bounds.width * scale)),
      height: Math.ceil(stableExtent(bounds.height * scale)),
    },
  });
  const canvas = result.data;
  if (
    !canvas ||
    typeof canvas !== 'object' ||
    !('view' in canvas) ||
    !(canvas.view instanceof HTMLCanvasElement)
  ) {
    throw new Error(
      result.error ? errorMessage(result.error) : '无法渲染导出图层',
    );
  }
  try {
    return await read(canvas.view);
  } finally {
    canvas.destroy();
  }
}

/** Renders the requested paint or backdrop on the isolated export stage. */
async function rasterizeForSvg(
  node: UI,
  bounds: Bounds,
  scale: LayerExportScale,
  part?: LayerSvgRasterPart,
): Promise<string> {
  const { fill, stroke, opacity } = node;
  const through = typeof part === 'object' ? part.throughChild : -1;
  const hidden = (node.children ?? [])
    .slice(through + 1)
    .filter((child) => child.visible !== false)
    .map((child) => ({ child, visible: child.visible }));
  try {
    if (part !== undefined) {
      for (const { child } of hidden) child.visible = false;
      const omitStroke =
        part === 'fill' || (typeof part === 'object' && part.omitStroke);
      node.set({
        opacity: 1,
        ...(omitStroke ? { stroke: '' } : {}),
        ...(part === 'stroke' ? { fill: '' } : {}),
      });
    }
    return await drawLayer(node, bounds, scale, (canvas) => {
      const url = canvas.toDataURL('image/png');
      if (!url.startsWith('data:image/png;')) {
        throw new Error('无法生成 SVG 内嵌位图，请检查导出尺寸');
      }
      return url;
    });
  } finally {
    if (part !== undefined) {
      node.set({ fill, stroke, opacity });
      for (const { child, visible } of hidden) child.visible = visible;
    }
  }
}

async function encodeBitmap(
  canvas: HTMLCanvasElement,
  format: BitmapFormat,
): Promise<Uint8Array> {
  const mime = `image/${format}`;
  if (format === 'jpeg') {
    const context = canvas.getContext('2d');
    if (context === null) throw new Error('无法为 JPEG 合成白色背景');
    context.save();
    context.resetTransform();
    context.globalAlpha = 1;
    context.globalCompositeOperation = 'destination-over';
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.restore();
  }
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, mime, 0.92),
  );
  if (blob?.type !== mime) {
    throw new Error(`无法编码 ${format.toUpperCase()}，请检查导出尺寸`);
  }
  return new Uint8Array(await blob.arrayBuffer());
}

/** Renders one effectively visible element from the click-time snapshot. */
export async function renderLayerExport(
  input: RenderLayerExportInput,
  dependencies: LayerExportDependencies,
  resolvedSelection?: LayoutNode,
): Promise<RenderedLayerExport> {
  const { document: snapshot, elementId, filePath, format, scale } = input;
  const variables = snapshot.variables;
  const selected =
    resolvedSelection ??
    findLayoutNode(layoutDesignDocument(snapshot), elementId);
  if (selected === undefined) throw new Error('选中元素不可见');

  const assets = collectLayerExportAssets(selected, variables);
  const shaderUrls = [
    ...new Set([...assets.shaders.values()].map(({ url }) => url)),
  ];
  const [images, shaders, icons] = await Promise.all([
    assets.images.length === 0
      ? { assets: [] }
      : dependencies.loadImageAssets({ filePath, urls: assets.images }),
    shaderUrls.length === 0
      ? { assets: [] }
      : dependencies.loadShaderAssets({ filePath, urls: shaderUrls }),
    loadCanvasIconPaints(assets.icons),
  ]);
  for (const key of assets.icons) {
    if (!icons[key]?.length) throw new Error(`无法加载图标“${key}”`);
  }
  const imageAssets = new Map(images.assets.map((asset) => [asset.url, asset]));
  const shaderAssets = new Map(
    shaders.assets.map((asset) => [asset.url, asset]),
  );
  const imageSources = new Map(
    assets.images.map((url) => [url, sourceOf(imageAssets, url, '图片')]),
  );
  const shaderSources = new Map(
    await Promise.all(
      [...assets.shaders].map(
        async ([key, { url, uniforms, width, height }]) => {
          const source = sourceOf(shaderAssets, url, '着色器');
          try {
            const result = await dependencies.renderShaderFill({
              source,
              uniforms,
              width: width * scale,
              height: height * scale,
            });
            if (!result) throw new Error('渲染结果为空');
            return [key, { url, source: result }] as const;
          } catch (error) {
            throw new Error(`无法渲染着色器“${url}”：${errorMessage(error)}`, {
              cause: error,
            });
          }
        },
      ),
    ),
  );
  const [{ Leafer, ImageManager }, { layerExportBounds }] = await Promise.all([
    import('leafer-ui'),
    import('./layer-export-bounds'),
    import('@leafer-in/export'),
    globalThis.document.fonts.ready,
  ]);
  // Keep images available through paint setup without relying on the live
  // editor's resource cache or mounting a copy in its viewport.
  const sources = new Map<string, string>();
  for (const [url, source] of imageSources) sources.set(source, `图片“${url}”`);
  for (const { url, source } of shaderSources.values()) {
    sources.set(source, `着色器“${url}”`);
  }
  const prepared = [...sources].map(([url, label]) => ({
    image: ImageManager.get({ url }),
    label,
  }));
  try {
    await Promise.all(
      prepared.map(({ image, label }) =>
        image.ready
          ? undefined
          : new Promise<void>((resolve, reject) => {
              image.load(
                () => resolve(),
                () => reject(new Error(`无法解码${label}`)),
              );
            }),
      ),
    );
    const scene = createLeaferSceneNode(selected, variables, {
      icons,
      resolveImageUrl: (url) => imageSources.get(url),
      resolveShaderFill: (request) =>
        shaderSources.get(shaderFillKey(request))?.source,
    });
    scene.node.set({ x: 0, y: 0 });
    const stage = new Leafer({
      width: 1,
      height: 1,
      pixelRatio: 1,
      hittable: false,
    });
    try {
      stage.add(scene.node);
      const { x, y, width, height } = layerExportBounds(scene);
      const bounds = {
        x,
        y,
        width: stableExtent(width),
        height: stableExtent(height),
      };
      if (format === 'svg') {
        const { renderLayerSvg } = await import('./layer-export-svg');
        const rendered = await renderLayerSvg({
          root: scene,
          bounds,
          scale,
          fonts: input.fonts,
          rasterize: (node, area, part) =>
            rasterizeForSvg(node, area, scale, part),
        });
        return {
          bytes: new TextEncoder().encode(rendered.svg),
          rasterized: rendered.rasterized,
        };
      }
      return {
        bytes: await drawLayer(scene.node, bounds, scale, (canvas) =>
          encodeBitmap(canvas, format),
        ),
        rasterized: false,
      };
    } finally {
      stage.destroy(true);
    }
  } finally {
    for (const { image } of prepared) ImageManager.recycle(image);
  }
}
