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
  type LeaferSceneNode,
} from '@design-ai/editor-core/leafer';
import type { RenderScreenshot } from '@design-ai/mcp-server';
import type { UI, Leafer } from 'leafer-ui';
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

const placeholder =
  'data:image/svg+xml;base64,' +
  btoa(
    '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="#e2e6ee"/><path d="M0 0L32 32 M0 32L32 0" stroke="#8992a3" stroke-width="2"/></svg>',
  );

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
  scale: number,
  read: (canvas: HTMLCanvasElement) => T | Promise<T>,
  background?: string,
): Promise<T> {
  const original = node.getBounds('render', 'world');
  // The plugin clips in scaled logical coordinates. Round the output only
  // after scaling, so fractional design bounds keep every painted pixel.
  const result = await node.export('canvas', {
    relative: 'world',
    fill: background,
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
  const selected =
    resolvedSelection ??
    findLayoutNode(layoutDesignDocument(snapshot), elementId);
  if (selected === undefined) throw new Error('选中元素不可见');

  return withExportScene(
    [selected],
    snapshot.variables,
    filePath,
    scale,
    dependencies,
    async (stage, [scene]) => {
      const { layerExportBounds } = await import('./layer-export-bounds');
      scene.node.set({ x: 0, y: 0 });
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
    },
  );
}

// cspell:ignore fangsong
const genericFamily =
  /^(serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-(serif|sans-serif|monospace|rounded)|emoji|math|fangsong)$/i;

async function loadLocalFont(family: string) {
  const names = family.match(/"[^"]*"|'[^']*'|[^,]+/g) ?? [];
  const sources: string[] = [];
  for (const part of names) {
    const name = part.trim();
    if (genericFamily.test(name)) return;
    const local = name.replace(/^(["'])(.*)\1$/, '$2');
    sources.push('local("' + CSS.escape(local) + '")');
  }
  // Probe local faces without registering them or requesting font enumeration.
  await new FontFace('ScreenshotPreview', sources.join(',')).load();
}

export const renderScreenshot: RenderScreenshot = async ({
  document: snapshot,
  elementId,
  region,
  scale,
  maxSize,
  background,
}) => {
  const api = window.designAi;
  if (!api) throw new Error('编辑器尚未就绪');
  const layout = layoutDesignDocument(snapshot);
  const selected = elementId ? findLayoutNode(layout, elementId) : undefined;
  if (elementId && !selected) throw new Error('选中元素不可见');
  const { renderShaderFill } = await import('./shader-render');
  const { regionResourceNodes, screenshotBounds } =
    await import('./layer-export-bounds');
  const resources =
    region &&
    regionResourceNodes(layout.roots, snapshot.variables, region, placeholder);
  const warnings: string[] = [];
  return withExportScene(
    selected ? [selected] : layout.roots,
    snapshot.variables,
    snapshot.filePath,
    scale,
    {
      loadImageAssets: api.loadImageAssets,
      loadShaderAssets: api.loadShaderAssets,
      renderShaderFill,
    },
    async (stage, scenes) => {
      const { Group, Text } = await import('leafer-ui');
      // fonts.ready alone does not start loading faces referenced only by
      // an unopened document. Request each visible run before measuring it.
      async function prepareFonts({
        id,
        node,
        children,
      }: LeaferSceneNode): Promise<void> {
        if (node.opacity === 0) return;
        if (
          node instanceof Text &&
          node.text &&
          (!resources || resources.has(id))
        ) {
          const font = `${node.fontWeight || 400} ${node.fontSize}px ${node.fontFamily}`;
          try {
            const faces = await document.fonts.load(font, String(node.text));
            // Missing and installed local fonts both resolve with zero web faces.
            if (!faces.length && node.fontFamily)
              await loadLocalFont(node.fontFamily);
          } catch {
            node.fontFamily = 'sans-serif';
            warnings.push('字体加载失败，已使用替代字体');
          }
        }
        await Promise.all(children.map(prepareFonts));
      }
      await Promise.all(scenes.map(prepareFonts));
      const group = new Group();
      for (const { node } of scenes) group.add(node);
      stage.add(group);
      const bounds = region ?? screenshotBounds(scenes);
      const ratio = Math.min(
        scale,
        maxSize / stableExtent(Math.max(bounds.width, bounds.height)),
      );
      return drawLayer(
        group,
        bounds,
        ratio,
        (canvas) => {
          const url = canvas.toDataURL('image/png');
          const prefix = 'data:image/png;base64,';
          if (!url.startsWith(prefix)) throw new Error('无法生成截图');
          return {
            data: url.slice(prefix.length),
            bounds,
            width: canvas.width,
            height: canvas.height,
            scale: ratio,
            warnings,
          };
        },
        background,
      );
    },
    warnings,
    resources && [...resources.values()],
  );
};

async function withExportScene<T>(
  roots: readonly LayoutNode[],
  variables: DesignDocument['variables'],
  filePath: string | null,
  scale: LayerExportScale,
  dependencies: LayerExportDependencies,
  render: (stage: Leafer, scenes: LeaferSceneNode[]) => Promise<T>,
  warnings?: string[],
  resourceNodes: readonly LayoutNode[] = roots,
): Promise<T> {
  const assets = collectLayerExportAssets(resourceNodes, variables);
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
    if (icons[key]?.length) continue;
    if (!warnings) throw new Error(`无法加载图标“${key}”`);
    warnings.push('图标加载失败，已显示占位图');
  }
  const imageAssets = new Map(images.assets.map((asset) => [asset.url, asset]));
  const shaderAssets = new Map(
    shaders.assets.map((asset) => [asset.url, asset]),
  );
  const imageSources = new Map(
    assets.images.map((url) => {
      try {
        return [url, sourceOf(imageAssets, url, '图片')] as const;
      } catch (error) {
        if (!warnings) throw error;
        warnings.push('图片加载失败，已显示占位图');
        return [url, placeholder] as const;
      }
    }),
  );
  const shaderSources = new Map(
    await Promise.all(
      [...assets.shaders].map(
        async ([key, { url, uniforms, width, height }]) => {
          try {
            const source = sourceOf(shaderAssets, url, '着色器');
            const result = await dependencies.renderShaderFill({
              source,
              uniforms,
              width: width * scale,
              height: height * scale,
            });
            if (!result) throw new Error('渲染结果为空');
            return [key, { url, source: result }] as const;
          } catch (error) {
            if (warnings) {
              warnings.push('着色器加载或渲染失败，已显示占位图');
              return [key, { url, source: placeholder }] as const;
            }
            throw new Error(`无法渲染着色器“${url}”：${errorMessage(error)}`, {
              cause: error,
            });
          }
        },
      ),
    ),
  );
  const [{ ImageManager }, { createExportStage }] = await Promise.all([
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
  if (warnings && sources.size) sources.set(placeholder, '占位图');
  const failed = new Set<string>();
  const prepared = [...sources].map(([url, label]) => ({
    image: ImageManager.get({ url }),
    url,
    label,
  }));
  try {
    await Promise.all(
      prepared.map(({ image, label, url }) =>
        image.ready
          ? undefined
          : new Promise<void>((resolve, reject) => {
              image.load(
                () => resolve(),
                () => {
                  if (!warnings || url === placeholder) {
                    reject(new Error(`无法解码${label}`));
                    return;
                  }
                  warnings.push('图片解码失败，已显示占位图');
                  failed.add(url);
                  resolve();
                },
              );
            }),
      ),
    );
    const decoded = (source?: string) =>
      source && failed.has(source) ? placeholder : source;
    const scenes = roots.map((root) =>
      createLeaferSceneNode(root, variables, {
        icons,
        resolveImageUrl: (url) => decoded(imageSources.get(url)),
        resolveShaderFill: (request) =>
          decoded(shaderSources.get(shaderFillKey(request))?.source),
      }),
    );
    const stage = createExportStage();
    try {
      return await render(stage, scenes);
    } finally {
      stage.destroy(true);
    }
  } finally {
    for (const { image } of prepared) ImageManager.recycle(image);
  }
}
