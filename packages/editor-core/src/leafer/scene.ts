import {
  Box,
  Ellipse,
  Frame,
  Path,
  Polygon,
  Rect,
  Text,
  type UI,
} from '@leafer-ui/draw';
import {
  layoutDesignDocument,
  MIN_POLYGON_SIDES,
  resolveVariableValue,
  type DesignDocument,
  type DesignElement,
  type DesignVariables,
  type ElementType,
  type LayoutBox,
  type LayoutNode,
} from '@design-ai/design-schema';
import { elementOrientation } from '../document/transform';
import {
  DEFAULT_IMAGE_FIT_MODE,
  isValidHexColor,
  resolveShaderUniforms,
  shaderFillKey,
  type FillLayer,
  type GradientFillLayer,
  type GradientPoint,
  type GradientStop,
  type ImageFillLayer,
  type ImageFitMode,
  type ShaderFillLayer,
  type ShaderFillSourceRequest,
} from '../fill-layers';
import { strokeCap, strokeDashPattern } from '../stroke-style';
import { applyBlur, type LayerBlurPass } from './blur';
import { ICON_VIEWBOX_SIZE, iconPaintKey, type IconPaintMap } from './icons';
import { meshGradientImageUrl } from './mesh-gradient';

/** Resolved drawing data of one icon element. */
export interface LeaferSceneIcon {
  library: string;
  icon: string;
  /** Stroke and filled-path color used by the icon's paint nodes. */
  color: string;
  strokeWidth: number;
}

/** One design element adapted to a mountable LeaferJS node. */
export interface LeaferSceneNode {
  /** Element id carried by the source design and the node's `data`. */
  id: string;
  type: ElementType;
  /** The source element, keeping its declarations and variable references. */
  element: DesignElement;
  /** Resolved layout box relative to the parent's border box. */
  box: LayoutBox;
  /**
   * Whether the canvas may drag the element. Every element can start a drag;
   * auto-layout children are arranged on release by their container.
   */
  movable: boolean;
  /** Whether the element clips its content, resolved from a bound boolean. */
  clips: boolean;
  /** Mountable LeaferJS node, including its child nodes. */
  node: UI;
  /** Whether the node samples pixels outside the current redraw region. */
  hasBlur?: true;
  /** Whether the node blurs its own rendered contents. */
  hasLayerBlur?: true;
  /** Whether it samples colors painted behind it in the same render. */
  hasBackgroundBlur?: true;
  /** Resolved text content for text elements. */
  text?: string;
  /** Resolved drawing data for icon elements. */
  icon?: LeaferSceneIcon;
  children: LeaferSceneNode[];
}

/** The mountable node tree for one laid-out design document. */
export interface LeaferScene {
  /** Bounding size of all root elements. */
  width: number;
  height: number;
  roots: LeaferSceneNode[];
}

export interface LeaferSceneOptions {
  /** Resolved icon paints keyed by `iconPaintKey`. Missing icons use a placeholder. */
  icons?: IconPaintMap;
  /**
   * Maps a declared image reference to a loadable source, such as a data URL
   * for a copied local asset. Returning `undefined` hides that image layer;
   * omitted, declarations are passed to the canvas verbatim.
   */
  resolveImageUrl?: (url: string) => string | undefined;
  /**
   * Renders one shader fill into a loadable image source. Returning
   * `undefined` hides that shader layer while other layers keep rendering.
   */
  resolveShaderFill?: (request: ShaderFillSourceRequest) => string | undefined;
}

const DEFAULT_FOREGROUND_COLOR = '#1f2328';
const DEFAULT_FONT_FAMILY = 'sans-serif';
// Kept in sync with design-schema's text measurement defaults so the painted
// text matches its laid-out box.
const DEFAULT_FONT_SIZE = 16;
const DEFAULT_LINE_HEIGHT = 1.2;
const DEFAULT_ICON_STROKE_WIDTH = 2;
const ICON_PLACEHOLDER_COLOR = '#8250df';
/** Dashed frame and question mark used until an icon's paths are available. */
const ICON_PLACEHOLDER_FRAME = 'M 3 3 H 21 V 21 H 3 Z';
const ICON_PLACEHOLDER_MARK =
  'M 9 9 A 3 3 0 1 1 15 9 C 15 12 12 11.5 12 14 M 12 17 L 12 17.1';

/** Normalized point in Leafer's percent coordinate space. */
interface SceneGradientPoint {
  type: 'percent';
  x: number;
  y: number;
}

/** One resolved color stop ready for Leafer's gradient paint. */
interface SceneGradientStop {
  offset: number;
  color: SolidPaintColor;
}

/** Native Leafer gradient paint built from a configured gradient layer. */
interface SceneGradientPaint {
  type: 'linear' | 'radial' | 'angular';
  from: SceneGradientPoint;
  to?: SceneGradientPoint;
  rotation?: number;
  stops: SceneGradientStop[];
  opacity?: number;
}

/** Image paint mode understood by Leafer's fill renderer. */
type SceneImagePaintMode = 'cover' | 'fit' | 'stretch';

/** Image paint used by image layers and rasterized mesh gradients. */
interface SceneImagePaint {
  type: 'image';
  url: string;
  mode: SceneImagePaintMode;
  opacity?: number;
}

/** Design fit modes mapped onto Leafer paint modes. */
const IMAGE_PAINT_MODES: Readonly<Record<ImageFitMode, SceneImagePaintMode>> = {
  cover: 'cover',
  contain: 'fit',
  stretch: 'stretch',
};

type SolidPaintColor = string | { r: number; g: number; b: number; a?: number };
type SolidPaint = { type: 'solid'; color: SolidPaintColor; opacity?: number };
type PaintObject = SolidPaint | SceneGradientPaint | SceneImagePaint;
type Paint = string | PaintObject;

function resolvedString(
  value: unknown,
  variables: Readonly<DesignVariables>,
): string | undefined {
  const resolved = resolveVariableValue(value, variables);
  return typeof resolved === 'string' ? resolved : undefined;
}

function resolvedNumber(
  value: unknown,
  variables: Readonly<DesignVariables>,
): number | undefined {
  const resolved = resolveVariableValue(value, variables);
  return typeof resolved === 'number' ? resolved : undefined;
}

function resolvedBoolean(
  value: unknown,
  variables: Readonly<DesignVariables>,
): boolean {
  return resolveVariableValue(value, variables) === true;
}

function resolvedOpacity(value: unknown, variables: Readonly<DesignVariables>) {
  return resolvedNumber(value, variables) ?? 1;
}

/** Layer opacity as a paint field; the fully opaque default is omitted. */
function paintOpacity(
  layer: FillLayer,
  variables: Readonly<DesignVariables>,
): { opacity?: number } {
  const opacity = resolvedOpacity(layer.opacity, variables);
  return opacity < 1 ? { opacity } : {};
}

/** Leafer applies paint opacity to channel objects, preserving color alpha. */
function solidPaintColor(color: string): SolidPaintColor {
  if (!isValidHexColor(color)) return color;
  return {
    r: Number.parseInt(color.slice(1, 3), 16),
    g: Number.parseInt(color.slice(3, 5), 16),
    b: Number.parseInt(color.slice(5, 7), 16),
    ...(color.length === 9
      ? { a: Number.parseInt(color.slice(7, 9), 16) / 255 }
      : {}),
  };
}

/** Leafer applies opacity to gradient stops only when they use color objects. */
function strokeGradientColors(paint: PaintObject): PaintObject {
  if (!('stops' in paint) || paint.opacity === undefined) {
    return paint;
  }
  return {
    ...paint,
    stops: paint.stops.map(({ offset, color }) => ({
      offset,
      color: typeof color === 'string' ? solidPaintColor(color) : color,
    })),
  };
}

function gradientPoint(
  point: GradientPoint,
  variables: Readonly<DesignVariables>,
): SceneGradientPoint | undefined {
  const x = resolvedNumber(point.x, variables);
  const y = resolvedNumber(point.y, variables);
  return x === undefined || y === undefined
    ? undefined
    : { type: 'percent', x, y };
}

function gradientStops(
  stops: readonly GradientStop[],
  variables: Readonly<DesignVariables>,
): SceneGradientStop[] | undefined {
  const resolved: SceneGradientStop[] = [];
  for (const stop of stops) {
    const offset = resolvedNumber(stop.offset, variables);
    const color = resolvedString(stop.color, variables);
    if (offset === undefined || color === undefined) {
      return undefined;
    }
    resolved.push({ offset, color });
  }
  return resolved;
}

/** Native Leafer paint for the three geometric gradient types. */
function geometricGradientPaint(
  layer: Exclude<GradientFillLayer, { gradientType: 'mesh' }>,
  variables: Readonly<DesignVariables>,
): SceneGradientPaint | undefined {
  const stops = gradientStops(layer.stops, variables);
  if (stops === undefined) {
    return undefined;
  }
  switch (layer.gradientType) {
    case 'linear': {
      const from = gradientPoint(layer.start, variables);
      const to = gradientPoint(layer.end, variables);
      return from === undefined || to === undefined
        ? undefined
        : {
            type: 'linear',
            from,
            to,
            stops,
            ...paintOpacity(layer, variables),
          };
    }
    case 'radial': {
      const center = gradientPoint(layer.center, variables);
      const radius = resolvedNumber(layer.radius, variables);
      if (center === undefined || radius === undefined || radius < 0) {
        return undefined;
      }
      return {
        type: 'radial',
        from: center,
        to: { type: 'percent', x: center.x + radius, y: center.y },
        stops,
        ...paintOpacity(layer, variables),
      };
    }
    case 'angular': {
      const center = gradientPoint(layer.center, variables);
      const rotation = resolvedNumber(layer.rotation, variables);
      return center === undefined || rotation === undefined
        ? undefined
        : {
            type: 'angular',
            from: center,
            rotation,
            stops,
            ...paintOpacity(layer, variables),
          };
    }
  }
}

/** One paint for a gradient layer; mesh gradients become stretched images. */
function gradientPaint(
  layer: GradientFillLayer,
  variables: Readonly<DesignVariables>,
): SceneGradientPaint | SceneImagePaint | undefined {
  if (layer.gradientType !== 'mesh') {
    return geometricGradientPaint(layer, variables);
  }
  const url = meshGradientImageUrl(layer, variables);
  return url === undefined
    ? undefined
    : {
        type: 'image',
        url,
        mode: 'stretch',
        ...paintOpacity(layer, variables),
      };
}

function assetUrl(
  value: unknown,
  variables: Readonly<DesignVariables>,
): string | undefined {
  return resolvedString(value, variables) || undefined;
}

// Preserve an explicit transparent text fill without decoding its source.
const TRANSPARENT_PAINT: SolidPaint = {
  type: 'solid',
  color: { r: 0, g: 0, b: 0, a: 0 },
  opacity: 0,
};

/**
 * Image paint for one image layer. An empty reference or a source the caller
 * cannot resolve (for example, a failed local asset) produces no paint.
 */
function imagePaint(
  layer: ImageFillLayer,
  variables: Readonly<DesignVariables>,
  resolveImageUrl: LeaferSceneOptions['resolveImageUrl'],
): SceneImagePaint | SolidPaint | undefined {
  const url = assetUrl(layer.url, variables);
  if (url === undefined) {
    return undefined;
  }
  const opacity = paintOpacity(layer, variables);
  if (opacity.opacity === 0) return TRANSPARENT_PAINT;
  const source = resolveImageUrl === undefined ? url : resolveImageUrl(url);
  if (source === undefined) {
    return undefined;
  }
  return {
    type: 'image',
    url: source,
    mode: IMAGE_PAINT_MODES[layer.mode ?? DEFAULT_IMAGE_FIT_MODE],
    ...opacity,
  };
}

function shaderFillRequest(
  layer: ShaderFillLayer,
  variables: Readonly<DesignVariables>,
  box: LayoutBox,
): ShaderFillSourceRequest | undefined {
  const url = assetUrl(layer.url, variables);
  if (url === undefined) return undefined;
  const uniforms = resolveShaderUniforms(layer.uniforms, variables);
  return uniforms === undefined
    ? undefined
    : { url, uniforms, width: box.width, height: box.height };
}

/**
 * Image paint for one shader layer. The caller renders the GLSL source and
 * resolved uniforms into a bitmap; failed or missing renders hide the layer.
 */
function shaderPaint(
  layer: ShaderFillLayer,
  variables: Readonly<DesignVariables>,
  box: LayoutBox,
  resolveShaderFill: LeaferSceneOptions['resolveShaderFill'],
): SceneImagePaint | SolidPaint | undefined {
  const request = shaderFillRequest(layer, variables, box);
  if (request === undefined || resolveShaderFill === undefined)
    return undefined;
  const opacity = paintOpacity(layer, variables);
  if (opacity.opacity === 0) return TRANSPARENT_PAINT;
  const source = resolveShaderFill(request);
  if (source === undefined) {
    return undefined;
  }
  return {
    type: 'image',
    url: source,
    mode: 'stretch',
    ...opacity,
  };
}

/** Maps v2 fill layers onto Leafer paints, preserving their order. */
function fillPaint(
  layers: readonly FillLayer[] | undefined,
  variables: Readonly<DesignVariables>,
  box: LayoutBox,
  options: LeaferSceneOptions,
): Paint | PaintObject[] | undefined {
  const paints: Paint[] = [];
  for (const layer of layers ?? []) {
    if (layer.type === 'color') {
      const color = resolvedString(layer.color, variables);
      if (color === undefined) {
        continue;
      }
      const { opacity } = paintOpacity(layer, variables);
      paints.push(
        opacity === undefined
          ? color
          : { type: 'solid', color: solidPaintColor(color), opacity },
      );
      continue;
    }
    if (layer.type === 'gradient') {
      const paint = gradientPaint(layer, variables);
      if (paint !== undefined) {
        paints.push(paint);
      }
      continue;
    }
    if (layer.type === 'image') {
      const paint = imagePaint(layer, variables, options.resolveImageUrl);
      if (paint !== undefined) {
        paints.push(paint);
      }
      continue;
    }
    if (layer.type === 'shader') {
      const paint = shaderPaint(
        layer,
        variables,
        box,
        options.resolveShaderFill,
      );
      if (paint !== undefined) {
        paints.push(paint);
      }
    }
  }
  if (paints.length === 0) {
    return undefined;
  }
  if (paints.length === 1) return paints[0];
  // Leafer accepts a bare color only for a single paint.
  return paints.map((paint) =>
    typeof paint === 'string' ? { type: 'solid', color: paint } : paint,
  );
}

/** First resolved color of an ordered fill layer list. */
function firstColor(
  layers: readonly FillLayer[] | undefined,
  variables: Readonly<DesignVariables>,
): string | undefined {
  for (const layer of layers ?? []) {
    if (layer.type === 'color') {
      const color = resolvedString(layer.color, variables);
      if (color !== undefined) {
        return color;
      }
    }
  }
  return undefined;
}

/** Design stroke alignment mapped onto Leafer's stroke placement. */
const STROKE_ALIGNMENTS = {
  inner: 'inside',
  center: 'center',
  outer: 'outside',
} as const;

interface StrokeInput {
  stroke?: Paint | PaintObject[];
  strokeWidth?: number;
  strokeAlign?: 'inside' | 'center' | 'outside';
  dashPattern?: number[];
  strokeCap?: 'none' | 'round' | 'square';
  strokeJoin?: 'miter' | 'round' | 'bevel';
}

function resolveStroke(
  element: DesignElement,
  variables: Readonly<DesignVariables>,
) {
  const stroke = element.stroke;
  if (stroke === undefined || stroke.enabled === false) return undefined;
  const width = resolvedNumber(stroke.width, variables) ?? 1;
  const opacity = resolvedOpacity(stroke.opacity, variables);
  return { stroke, width, opacity };
}

/** Stroke fields for a Leafer node; an element without paint gets none. */
function elementStroke(
  element: DesignElement,
  variables: Readonly<DesignVariables>,
  box: LayoutBox,
  options: LeaferSceneOptions,
): StrokeInput {
  const resolved = resolveStroke(element, variables);
  if (resolved === undefined) return {};
  const { stroke, width, opacity } = resolved;
  const layers =
    opacity === 1
      ? stroke.fill
      : stroke.fill.map((layer) => ({
          ...layer,
          opacity: resolvedOpacity(layer.opacity, variables) * opacity,
        }));
  const pattern = strokeDashPattern(stroke);
  const paint = fillPaint(layers, variables, box, options);
  return {
    stroke: Array.isArray(paint)
      ? paint.map(strokeGradientColors)
      : typeof paint === 'object'
        ? strokeGradientColors(paint)
        : paint,
    strokeWidth: width,
    strokeAlign: STROKE_ALIGNMENTS[stroke.alignment ?? 'center'],
    dashPattern: pattern === undefined ? undefined : [...pattern],
    strokeCap: strokeCap(stroke),
    strokeJoin: stroke.join,
  };
}

function elementCornerRadius(
  element: DesignElement,
  variables: Readonly<DesignVariables>,
): number | number[] | undefined {
  const value = element.cornerRadius;
  if (value === undefined) {
    return undefined;
  }
  if (Array.isArray(value)) {
    return value.map((radius) => resolvedNumber(radius, variables) ?? 0);
  }
  return resolvedNumber(value, variables);
}

interface ShadowPaint {
  color: string;
  x: number;
  y: number;
  blur: number;
}

interface ElementShadows {
  shadow: ShadowPaint[] | undefined;
  innerShadow: ShadowPaint[] | undefined;
}

function elementEffects(
  element: DesignElement,
  variables: Readonly<DesignVariables>,
) {
  const shadow: ShadowPaint[] = [];
  const innerShadow: ShadowPaint[] = [];
  const layers: LayerBlurPass[] = [];
  let backgroundBlur = 0;

  for (const effect of element.effect ?? []) {
    if ('radius' in effect) {
      const radius = resolvedNumber(effect.radius, variables) ?? 0;
      if (effect.type === 'background_blur') {
        backgroundBlur = Math.hypot(backgroundBlur, radius);
      } else if (radius > 0) {
        const previous = layers.at(-1);
        if (previous && previous.shadows.length === 0) {
          previous.radius = Math.hypot(previous.radius, radius);
        } else {
          layers.push({ radius, shadows: [] });
        }
      }
      continue;
    }
    if (effect.enabled === false) continue;
    const color = resolvedString(effect.color, variables);
    if (color === undefined) continue;

    const kind = effect.type === 'drop_shadow' ? 'shadow' : 'innerShadow';
    const shadows = kind === 'shadow' ? shadow : innerShadow;
    layers.at(-1)?.shadows.push({ kind, index: shadows.length });
    shadows.push({
      color,
      x: resolvedNumber(effect.offsetX, variables) ?? 0,
      y: resolvedNumber(effect.offsetY, variables) ?? 0,
      blur: resolvedNumber(effect.blurRadius, variables) ?? 0,
    });
  }
  return {
    shadows: {
      shadow: shadow.length > 0 ? shadow : undefined,
      innerShadow: innerShadow.length > 0 ? innerShadow : undefined,
    } satisfies ElementShadows,
    layers,
    backgroundBlur,
  };
}

function baseNodeInput(
  element: DesignElement,
  box: LayoutBox,
  variables: Readonly<DesignVariables>,
) {
  return {
    x: box.x,
    y: box.y,
    width: box.width,
    height: box.height,
    opacity: resolvedOpacity(element.opacity, variables),
    ...elementOrientation(element, variables),
    origin: 'center' as const,
    hitFill: 'all' as const,
    // Clipping is a shared layout declaration, so every adapted node carries
    // it; box-like nodes honour it for their content.
    overflow: resolvedBoolean(element.clip, variables)
      ? ('hide' as const)
      : undefined,
    data: { elementId: element.id },
  };
}

function nodeInput(
  element: DesignElement,
  box: LayoutBox,
  variables: Readonly<DesignVariables>,
  options: LeaferSceneOptions,
  shadows: ElementShadows,
) {
  return {
    ...baseNodeInput(element, box, variables),
    ...shadows,
    fill: fillPaint(element.fill, variables, box, options),
    ...elementStroke(element, variables, box, options),
    cornerRadius: elementCornerRadius(element, variables),
  };
}

function textInput(
  element: Extract<DesignElement, { type: 'text' }>,
  box: LayoutBox,
  variables: Readonly<DesignVariables>,
) {
  const style = element.textStyle;
  const content = resolvedString(style.content, variables) ?? '';
  const growth = style.textGrowth ?? 'auto';
  return {
    text: content,
    fontFamily:
      resolvedString(style.fontFamily, variables) ?? DEFAULT_FONT_FAMILY,
    fontSize: resolvedNumber(style.fontSize, variables) ?? DEFAULT_FONT_SIZE,
    fontWeight: resolvedNumber(style.fontWeight, variables),
    lineHeight: {
      type: 'percent' as const,
      value: resolvedNumber(style.lineHeight, variables) ?? DEFAULT_LINE_HEIGHT,
    },
    letterSpacing: resolvedNumber(style.letterSpacing, variables) ?? 0,
    textAlign: style.textAlign,
    textWrap: growth === 'auto' ? ('none' as const) : ('break' as const),
    textOverflow: resolvedBoolean(element.clip, variables)
      ? ('hide' as const)
      : undefined,
    verticalAlign:
      growth === 'fixed-width-height' && style.height !== 'fit_content'
        ? (style.verticalAlign ?? 'top')
        : ('top' as const),
  };
}

function resolveIcon(
  element: Extract<DesignElement, { type: 'icon' }>,
  variables: Readonly<DesignVariables>,
): LeaferSceneIcon {
  return {
    library: resolvedString(element.library, variables) ?? element.library,
    icon: resolvedString(element.icon, variables) ?? element.icon,
    color:
      firstColor(element.fill, variables) ??
      firstColor(element.stroke?.fill, variables) ??
      DEFAULT_FOREGROUND_COLOR,
    strokeWidth:
      resolvedNumber(element.stroke?.width, variables) ??
      DEFAULT_ICON_STROKE_WIDTH,
  };
}

/** Scale that maps the icon library's view box onto the element box. */
function iconScale(box: LayoutBox): { scaleX: number; scaleY: number } {
  return {
    scaleX: box.width / ICON_VIEWBOX_SIZE,
    scaleY: box.height / ICON_VIEWBOX_SIZE,
  };
}

function iconPlaceholderNodes(box: LayoutBox): UI[] {
  const scale = iconScale(box);
  return [
    new Path({
      path: ICON_PLACEHOLDER_FRAME,
      stroke: ICON_PLACEHOLDER_COLOR,
      strokeWidth: 1,
      dashPattern: [4, 4],
      ...scale,
      hittable: false,
    }),
    new Path({
      path: ICON_PLACEHOLDER_MARK,
      stroke: ICON_PLACEHOLDER_COLOR,
      strokeWidth: 2,
      strokeCap: 'round',
      strokeJoin: 'round',
      ...scale,
      hittable: false,
    }),
  ];
}

/** Draws icon paths scaled from the library's 24x24 view box to the element. */
function iconPaintNodes(
  box: LayoutBox,
  paints: NonNullable<IconPaintMap[string]>,
  icon: LeaferSceneIcon,
): UI[] {
  const scale = iconScale(box);
  return paints.map(
    (paint) =>
      new Path({
        path: paint.path,
        fill: paint.filled ? icon.color : undefined,
        stroke: icon.color,
        strokeWidth: icon.strokeWidth,
        strokeCap: 'round',
        strokeJoin: 'round',
        ...scale,
      }),
  );
}

class IconShadowBox extends Box {
  override __drawShape(...args: Parameters<Box['__drawShape']>): void {
    // Leafer uses this pass to build the shadow mask. An icon's silhouette
    // comes from all of its paint paths together.
    for (const child of this.children) {
      child.__renderShape(...args);
    }
  }
}

function createIconNode(
  element: Extract<DesignElement, { type: 'icon' }>,
  box: LayoutBox,
  variables: Readonly<DesignVariables>,
  options: LeaferSceneOptions,
  shadows: ElementShadows,
): { node: UI; icon: LeaferSceneIcon } {
  const icon = resolveIcon(element, variables);
  const input = baseNodeInput(element, box, variables);
  // Normal blending makes Leafer composite the icon's children with the
  // box, between the outer and inner shadow passes.
  const node =
    shadows.shadow || shadows.innerShadow
      ? new IconShadowBox({ ...input, ...shadows, blendMode: 'normal' })
      : new Box(input);
  const paints = options.icons?.[iconPaintKey(icon.library, icon.icon)];
  const paintNodes =
    paints === undefined || paints === null || paints.length === 0
      ? iconPlaceholderNodes(box)
      : iconPaintNodes(box, paints, icon);
  for (const paintNode of paintNodes) {
    node.add(paintNode);
  }
  return { node, icon };
}

function createElementNode(
  element: DesignElement,
  box: LayoutBox,
  variables: Readonly<DesignVariables>,
  options: LeaferSceneOptions,
  shadows: ElementShadows,
): { node: UI; text?: string; icon?: LeaferSceneIcon } {
  if (element.type === 'icon')
    return createIconNode(element, box, variables, options, shadows);

  const input = nodeInput(element, box, variables, options, shadows);
  switch (element.type) {
    case 'frame': {
      return {
        node: new Frame({
          ...input,
          fill: input.fill ?? '',
          overflow: input.overflow ?? 'show',
        }),
      };
    }
    case 'rectangle':
      return { node: new Rect(input) };
    case 'ellipse': {
      const startAngle = resolvedNumber(element.startAngle, variables) ?? 0;
      const endAngle = resolvedNumber(element.endAngle, variables) ?? 360;
      const full = (endAngle - startAngle) % 360 === 0;
      return {
        node: new Ellipse({
          ...input,
          ...(full ? {} : { startAngle, endAngle }),
          innerRadius: resolvedNumber(element.innerRadius, variables),
          closed: true,
        }),
      };
    }
    case 'polygon': {
      return {
        node: new Polygon({
          ...input,
          sides: element.sides ?? MIN_POLYGON_SIDES,
          cornerRadius: Array.isArray(input.cornerRadius)
            ? input.cornerRadius[0]
            : input.cornerRadius,
        }),
      };
    }
    case 'text': {
      const textFields = textInput(element, box, variables);
      return {
        node: new Text({
          ...input,
          ...textFields,
          fill: input.fill ?? DEFAULT_FOREGROUND_COLOR,
          // Leafer hit-tests a text by its glyph rows only, leaving the rest
          // of the declared box unresponsive. A transparent background box
          // keeps the whole element box draggable.
          boxStyle: {
            fill: 'rgba(0, 0, 0, 0)',
            hitFill: 'all',
          },
        }),
        text: textFields.text,
      };
    }
  }
}

/** Adapts a resolved subtree without recomputing its layout in isolation. */
export function createLeaferSceneNode(
  node: LayoutNode<DesignElement>,
  variables: Readonly<DesignVariables>,
  options: LeaferSceneOptions,
): LeaferSceneNode {
  const element = node.element;
  const { shadows, layers, backgroundBlur } = elementEffects(
    element,
    variables,
  );
  const {
    node: leaferNode,
    text,
    icon,
  } = createElementNode(element, node.box, variables, options, shadows);
  applyBlur(leaferNode, layers, backgroundBlur);
  leaferNode.draggable = true;
  const children = node.children.map((child) =>
    createLeaferSceneNode(child, variables, options),
  );
  if (element.type === 'frame') {
    for (const child of children) {
      leaferNode.add(child.node);
    }
  }
  return {
    id: element.id,
    type: element.type,
    element,
    box: { ...node.box },
    movable: true,
    clips: resolvedBoolean(element.clip, variables),
    node: leaferNode,
    ...(layers.length > 0 || backgroundBlur > 0 ? { hasBlur: true } : {}),
    ...(layers.length > 0 ? { hasLayerBlur: true } : {}),
    ...(backgroundBlur > 0 ? { hasBackgroundBlur: true } : {}),
    ...(text === undefined ? {} : { text }),
    ...(icon === undefined ? {} : { icon }),
    children,
  };
}

/** Resources painted by the effectively visible export subtree. */
export function collectLayerExportAssets(
  root: LayoutNode<DesignElement> | readonly LayoutNode<DesignElement>[],
  variables: Readonly<DesignVariables>,
) {
  const icons = new Set<string>();
  const images = new Set<string>();
  const shaders = new Map<string, ShaderFillSourceRequest>();

  function addFills(
    layers: readonly FillLayer[] | undefined,
    box: LayoutBox,
    opacity = 1,
  ) {
    for (const layer of layers ?? []) {
      if (resolvedOpacity(layer.opacity, variables) * opacity === 0) continue;
      if (layer.type === 'image') {
        const url = assetUrl(layer.url, variables);
        if (url !== undefined) images.add(url);
      } else if (layer.type === 'shader') {
        const request = shaderFillRequest(layer, variables, box);
        if (request !== undefined) shaders.set(shaderFillKey(request), request);
      }
    }
  }

  function visit({ element, box, children }: LayoutNode<DesignElement>) {
    if (resolvedOpacity(element.opacity, variables) === 0) return;
    if (element.type === 'icon') {
      const { library, icon } = resolveIcon(element, variables);
      icons.add(iconPaintKey(library, icon));
    } else {
      addFills(element.fill, box);
      const stroke = resolveStroke(element, variables);
      if (stroke !== undefined && stroke.width !== 0 && stroke.opacity !== 0)
        addFills(stroke.stroke.fill, box, stroke.opacity);
    }
    children.forEach(visit);
  }

  if ('element' in root) visit(root);
  else root.forEach(visit);
  return { icons: [...icons], images: [...images], shaders };
}

/**
 * Adapts a validated v2 design document to mountable LeaferJS nodes. Layout
 * boxes come from the shared design-schema layout, so the adapter only handles
 * element appearance and tree structure.
 */
export function createLeaferScene(
  document: DesignDocument,
  options: LeaferSceneOptions = {},
): LeaferScene {
  const layout = layoutDesignDocument(document);
  return {
    width: layout.width,
    height: layout.height,
    roots: layout.roots.map((node) =>
      createLeaferSceneNode(node, document.variables, options),
    ),
  };
}

interface LeaferTarget {
  data?: { elementId?: unknown };
  parent?: LeaferTarget | null;
}

/**
 * Walks from a hit node to the nearest node carrying a design element id.
 * Icon nodes composed of several paint nodes resolve to their icon element.
 */
export function selectedElementId(
  target: LeaferTarget | undefined,
): string | null {
  let current: LeaferTarget | null = target ?? null;
  while (current !== null) {
    const id = current.data?.elementId;
    if (typeof id === 'string') {
      return id;
    }
    current = current.parent ?? null;
  }
  return null;
}
