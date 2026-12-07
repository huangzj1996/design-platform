import type { LeaferSceneNode } from '@design-ai/editor-core/leafer';
import type { IBoundsData, IMatrixData, IUI, UI } from 'leafer-ui';
import type { LayerExportScale } from '@design-ai/editor-core';
import { frameSurfaceBounds } from './layer-export-bounds';
import type { LayerSvgLocalFont } from './layer-export-svg-font-access';
import { createSvgTextRenderer } from './layer-export-svg-text';
import {
  boxAttributes,
  escapeXml,
  matrixAttribute,
  type DefineSvg,
} from './layer-export-svg-markup';
import {
  paintAttributes,
  paintLayers,
  strokeAttributes,
  supportsSvgPaint,
} from './layer-export-svg-paint';

export type LayerSvgRasterPart =
  | 'fill'
  | 'stroke'
  | 'surface'
  | { throughChild: number; omitStroke: boolean };

interface LayerSvgInput {
  root: LeaferSceneNode;
  bounds: IBoundsData;
  scale: LayerExportScale;
  fonts?: Promise<readonly LayerSvgLocalFont[]>;
  rasterize: (
    node: UI,
    bounds: IBoundsData,
    part?: LayerSvgRasterPart,
  ) => Promise<string>;
}

function inverse({ a, b, c, d, e, f }: IMatrixData): IMatrixData {
  const determinant = a * d - b * c;
  return {
    a: d / determinant,
    b: -b / determinant,
    c: -c / determinant,
    d: a / determinant,
    e: (c * f - d * e) / determinant,
    f: (b * e - a * f) / determinant,
  };
}

function boundedBy(a: IBoundsData, b: IBoundsData): IBoundsData {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  return {
    x,
    y,
    width: Math.min(a.x + a.width, b.x + b.width) - x,
    height: Math.min(a.y + a.height, b.y + b.height) - y,
  };
}

type DrawGeometry = (attributes: string) => string;

function clip(
  define: DefineSvg,
  geometry: DrawGeometry,
  windingRule: IUI['windingRule'],
): string {
  const id = define(
    'clip',
    (id) =>
      `<clipPath id="${id}">${geometry(windingRule ? ` clip-rule="${windingRule}"` : '')}</clipPath>`,
  );
  return ` clip-path="url(#${id})"`;
}

function outsideMask(
  define: DefineSvg,
  geometry: DrawGeometry,
  node: IUI,
): string {
  const box = boxAttributes(node.renderBounds);
  const id = define(
    'stroke',
    (id) =>
      `<mask id="${id}" maskUnits="userSpaceOnUse" ${box}><rect ${box} fill="white"/>${geometry(` fill="black"${node.windingRule ? ` fill-rule="${node.windingRule}"` : ''}`)}</mask>`,
  );
  return ` mask="url(#${id})"`;
}

function svgSurface(
  node: IUI,
  geometry: DrawGeometry,
  define: DefineSvg,
  fills = paintLayers(node.fill),
  strokes = paintLayers(node.stroke),
): { fill: string; stroke: string } {
  const box = node.boxBounds;
  const winding = node.windingRule ? ` fill-rule="${node.windingRule}"` : '';
  const fill = fills
    .map((paint) =>
      geometry(paintAttributes('fill', paint, box, define) + winding),
    )
    .join('');
  const width = node.__.__strokeWidth;
  if (!width || strokes.length === 0) return { fill, stroke: '' };

  const align = node.strokeAlign ?? 'center';
  const placement =
    align === 'inside'
      ? clip(define, geometry, node.windingRule)
      : align === 'outside'
        ? outsideMask(define, geometry, node)
        : '';
  const line = strokeAttributes(node, width * (align === 'center' ? 1 : 2));
  const paths = strokes
    .map((paint) =>
      geometry(
        ` fill="none"${paintAttributes('stroke', paint, box, define)}${line}`,
      ),
    )
    .join('');
  return { fill, stroke: placement ? `<g${placement}>${paths}</g>` : paths };
}

function backdropBlur(scene: LeaferSceneNode): boolean {
  return scene.hasBackgroundBlur === true;
}

function isVisible(node: IUI): boolean {
  return node.visible !== false && node.opacity !== 0;
}

// Backdrop blur samples the currently drawn canvas. A composited frame or
// foreground layer blur gives its descendants a separate canvas.
function maySampleParent(scene: LeaferSceneNode): boolean {
  if (!isVisible(scene.node)) return false;
  return (
    backdropBlur(scene) ||
    (!scene.node.__.__single &&
      !scene.hasLayerBlur &&
      scene.children.some(maySampleParent))
  );
}

function hasPaint(scene: LeaferSceneNode): boolean {
  const { node } = scene;
  return (
    isVisible(node) &&
    Boolean(
      node.fill ||
      node.stroke ||
      scene.type === 'icon' ||
      scene.children.some(hasPaint),
    )
  );
}

function backdropPrefix(
  scene: LeaferSceneNode,
  painted: boolean,
): number | undefined {
  let through: number | undefined;
  for (const [index, child] of scene.children.entries()) {
    if (painted && maySampleParent(child)) through = index;
    painted ||= hasPaint(child);
  }
  return through;
}

/** Serializes the mounted, isolated Leafer scene in stage coordinates. */
export async function renderLayerSvg({
  root,
  bounds,
  scale,
  fonts,
  rasterize,
}: LayerSvgInput): Promise<{
  svg: string;
  rasterized: boolean;
}> {
  const definitions: string[] = [];
  const define: DefineSvg = (kind, render) => {
    const id = `${kind}-${definitions.length}`;
    definitions.push(render(id));
    return id;
  };
  let hasBitmap = false;
  let hasVector = false;
  const drawText = createSvgTextRenderer(fonts, define);

  async function drawBitmap(
    node: UI,
    parent?: IMatrixData,
    part?: LayerSvgRasterPart,
  ): Promise<string> {
    const rendered =
      part === 'surface'
        ? frameSurfaceBounds(node)
        : part === 'fill'
          ? node.worldBoxBounds
          : part === 'stroke'
            ? node.worldStrokeBounds
            : node.worldRenderBounds;
    const box = boundedBy(rendered, bounds);
    if (box.width <= 0 || box.height <= 0) return '';
    const url = await (part
      ? rasterize(node, box, part)
      : rasterize(node, box));
    const bitmapBox = {
      ...box,
      width: Math.ceil(box.width * scale) / scale,
      height: Math.ceil(box.height * scale) / scale,
    };
    hasBitmap = true;
    return `<image ${boxAttributes(bitmapBox)} href="${escapeXml(url)}" preserveAspectRatio="none"${matrixAttribute(parent && inverse(parent))}/>`;
  }

  async function draw(
    scene: LeaferSceneNode,
    parent?: IMatrixData,
  ): Promise<string> {
    const { node } = scene;
    if (!isVisible(node)) return '';
    const fills = paintLayers(node.fill);
    const strokes = node.__.__strokeWidth ? paintLayers(node.stroke) : [];
    const lateStroke = Boolean(
      node.__.__drawAfterFill && !node.__.__fillAfterStroke,
    );
    const rasterizeSurface =
      Boolean(node.shadow) &&
      scene.type === 'frame' &&
      scene.children.length > 0 &&
      (!lateStroke || strokes.length === 0) &&
      !scene.hasBackgroundBlur &&
      !scene.children.some(maySampleParent);
    if (
      (node.shadow && !rasterizeSurface) ||
      node.innerShadow ||
      node.filter ||
      scene.hasLayerBlur
    ) {
      return drawBitmap(node, parent);
    }

    const throughChild = rasterizeSurface
      ? undefined
      : backdropPrefix(
          scene,
          fills.length > 0 || (!lateStroke && strokes.length > 0),
        );
    const remainingFills =
      !rasterizeSurface && throughChild === undefined ? fills : [];
    const remainingStrokes =
      !rasterizeSurface && (throughChild === undefined || lateStroke)
        ? strokes
        : [];
    const vectorFill = remainingFills.every((paint) => supportsSvgPaint(paint));
    const vectorStroke = remainingStrokes.every((paint) =>
      supportsSvgPaint(paint, true),
    );
    // A frame's surface is independent of its children unless an effect composites them.
    if ((!vectorFill || !vectorStroke) && scene.children.length === 0)
      return drawBitmap(node, parent);

    const geometry =
      node.tag === 'Text' ? await drawText(node) : pathGeometry(node);
    if (!geometry) return drawBitmap(node, parent);
    const surface = svgSurface(
      node,
      geometry,
      define,
      vectorFill ? remainingFills : [],
      vectorStroke ? remainingStrokes : [],
    );
    if (surface.fill || surface.stroke) hasVector = true;
    const fill = rasterizeSurface
      ? await drawBitmap(node, node.worldTransform, 'surface')
      : throughChild !== undefined
        ? await drawBitmap(node, node.worldTransform, {
            throughChild,
            omitStroke: lateStroke,
          })
        : vectorFill
          ? surface.fill
          : await drawBitmap(node, node.worldTransform, 'fill');
    const stroke = vectorStroke
      ? surface.stroke
      : await drawBitmap(node, node.worldTransform, 'stroke');
    let contents = '';
    if (scene.type === 'icon') {
      for (const path of node.children ?? []) {
        const surface = svgSurface(path, pathGeometry(path), define);
        if (surface.fill || surface.stroke) {
          hasVector = true;
          contents += `<g${matrixAttribute(path.localTransform)}>${surface.fill}${surface.stroke}</g>`;
        }
      }
    } else {
      const children =
        throughChild === undefined
          ? scene.children
          : scene.children.slice(throughChild + 1);
      for (const child of children)
        contents += await draw(child, node.worldTransform);
    }
    if (contents && scene.clips)
      contents = `<g${clip(define, geometry, node.windingRule)}>${contents}</g>`;
    const opacity =
      node.opacity === undefined || node.opacity === 1
        ? ''
        : ` opacity="${node.opacity}"`;
    const content = node.__.__fillAfterStroke
      ? `${stroke}${fill}${contents}`
      : lateStroke
        ? `${fill}${contents}${stroke}`
        : `${fill}${stroke}${contents}`;
    return content
      ? `<g${matrixAttribute(node.localTransform)}${opacity}>${content}</g>`
      : '';
  }

  const body = await draw(root);
  const { x, y, width, height } = bounds;
  const defs = definitions.length ? `<defs>${definitions.join('')}</defs>` : '';
  return {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${width * scale}" height="${height * scale}" viewBox="${x} ${y} ${width} ${height}">${defs}${body}</svg>`,
    rasterized: hasBitmap && !hasVector,
  };
}

function pathGeometry(node: IUI): DrawGeometry {
  const path = escapeXml(node.getPathString(true, true));
  return (attributes) => `<path d="${path}"${attributes}/>`;
}
