import {
  AroundHelper,
  PaintGradient,
  type IBoundsData,
  type IColor,
  type IFill,
  type IGradientPaint,
  type IStroke,
  type IUI,
} from 'leafer-ui';
import {
  boxAttributes,
  escapeXml,
  matrixAttribute,
  type DefineSvg,
} from './layer-export-svg-markup';

export function paintLayers(paint: IFill | IStroke | undefined) {
  const layers = Array.isArray(paint) ? paint : paint ? [paint] : [];
  return layers.filter(
    (layer) =>
      typeof layer === 'string' ||
      (layer.visible !== false && layer.opacity !== 0),
  );
}

type PaintLayer = ReturnType<typeof paintLayers>[number];

const IMAGE_ASPECT_RATIO = new Map([
  ['stretch', 'none'],
  ['fit', 'xMidYMid meet'],
  ['cover', 'xMidYMid slice'],
]);

export function supportsSvgPaint(paint: PaintLayer, stroke = false): boolean {
  if (typeof paint === 'string') return true;
  if (
    paint.blendMode &&
    !['normal', 'pass-through', 'source-over'].includes(paint.blendMode)
  )
    return false;
  switch (paint.type) {
    case 'solid':
    case 'linear':
    case 'radial':
      return true;
    case 'image':
      return (
        !stroke &&
        /^data:image\//i.test(paint.url) &&
        IMAGE_ASPECT_RATIO.has(paint.mode ?? '')
      );
    default:
      return false;
  }
}

function colorAttributes(
  attribute: 'fill' | 'stroke' | 'stop',
  value: IColor,
  opacity = 1,
): string {
  let color: string;
  if (typeof value === 'string') {
    color = value;
    // An explicit alpha value is portable to SVG 1.1 paint readers.
    if (/^#[\da-f]{8}$/i.test(color)) {
      opacity *= Number.parseInt(color.slice(7), 16) / 255;
      color = color.slice(0, 7);
    }
  } else {
    color = `rgb(${value.r},${value.g},${value.b})`;
    opacity *= value.a ?? 1;
  }
  const name = attribute === 'stop' ? 'stop-color' : attribute;
  return ` ${name}="${escapeXml(color)}"${opacity === 1 ? '' : ` ${attribute}-opacity="${opacity}"`}`;
}

function gradientStops(paint: IGradientPaint): string {
  return [...paint.stops]
    .map((stop, index) =>
      typeof stop === 'string'
        ? { offset: index / Math.max(paint.stops.length - 1, 1), color: stop }
        : stop,
    )
    .sort((a, b) => a.offset - b.offset)
    .map(
      ({ offset, color }) =>
        `<stop offset="${offset}"${colorAttributes('stop', color, typeof color === 'string' ? 1 : paint.opacity)}/>`,
    )
    .join('');
}

function gradientAttributes(
  attribute: 'fill' | 'stroke',
  paint: IGradientPaint,
  box: IBoundsData,
  define: DefineSvg,
): string {
  if (!paint.stops.length) return ` ${attribute}="none"`;
  const linear = paint.type === 'linear';
  const from = { x: 0, y: 0 };
  const to = { x: 0, y: 0 };
  AroundHelper.toPoint(paint.from ?? (linear ? 'top' : 'center'), box, from);
  AroundHelper.toPoint(paint.to ?? 'bottom', box, to);
  const radius = Math.hypot(to.x - from.x, to.y - from.y);
  if (!radius) return ` ${attribute}="none"`;
  const stops = gradientStops(paint);
  const id = define('gradient', (id) => {
    if (linear)
      return `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${from.x}" y1="${from.y}" x2="${to.x}" y2="${to.y}">${stops}</linearGradient>`;
    const matrix = PaintGradient.getTransform(
      box,
      from,
      to,
      paint.stretch ?? 1,
      true,
    );
    return `<radialGradient id="${id}" gradientUnits="userSpaceOnUse" cx="${from.x}" cy="${from.y}" r="${radius}"${matrixAttribute(matrix, 'gradientTransform')}>${stops}</radialGradient>`;
  });
  return ` ${attribute}="url(#${id})"`;
}

export function paintAttributes(
  attribute: 'fill' | 'stroke',
  paint: PaintLayer,
  box: IBoundsData,
  define: DefineSvg,
): string {
  if (typeof paint === 'string') return colorAttributes(attribute, paint);
  if (paint.type === 'solid')
    return colorAttributes(
      attribute,
      paint.color,
      typeof paint.color === 'string' ? 1 : paint.opacity,
    );
  if (paint.type === 'linear' || paint.type === 'radial')
    return gradientAttributes(attribute, paint, box, define);
  if (paint.type !== 'image') return ` ${attribute}="none"`;
  const ratio = IMAGE_ASPECT_RATIO.get(paint.mode ?? '');
  const id = define(
    'image',
    (id) =>
      `<pattern id="${id}" patternUnits="userSpaceOnUse" ${boxAttributes(box)} viewBox="${box.x} ${box.y} ${box.width} ${box.height}"><image ${boxAttributes(box)} href="${escapeXml(paint.url)}" preserveAspectRatio="${ratio}"/></pattern>`,
  );
  return ` ${attribute}="url(#${id})"${paint.opacity === undefined ? '' : ` ${attribute}-opacity="${paint.opacity}"`}`;
}

export function strokeAttributes(node: IUI, width: number): string {
  const { strokeCap, strokeJoin, dashPattern, dashOffset, miterLimit } = node;
  const dash =
    Array.isArray(dashPattern) && dashPattern.length
      ? ` stroke-dasharray="${dashPattern.join(' ')}"`
      : '';
  return ` stroke-width="${width}" stroke-linecap="${strokeCap === 'none' ? 'butt' : (strokeCap ?? 'butt')}" stroke-linejoin="${strokeJoin ?? 'miter'}" stroke-miterlimit="${miterLimit ?? 10}"${dash}${dashOffset ? ` stroke-dashoffset="${dashOffset}"` : ''}`;
}
