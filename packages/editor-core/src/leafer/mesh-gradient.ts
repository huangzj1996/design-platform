import {
  resolveVariableValue,
  type DesignVariables,
} from '@design-ai/design-schema';
import type { MeshGradientFillLayer } from '../fill-layers';

/**
 * Mesh gradients have no native Leafer paint, so the scene adapts them to an
 * SVG image. Each cell is subdivided into small polygons whose vertices
 * follow the mesh geometry and whose colors use bilinear interpolation.
 */
const SUBDIVISIONS_PER_CELL = 16;
const SVG_SIZE = 100;
const HEX_COLOR = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})([\da-f]{2})?$/i;

interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

interface ResolvedMeshPoint {
  x: number;
  y: number;
  color: Rgba;
}

function resolvedNumber(
  value: unknown,
  variables: Readonly<DesignVariables>,
): number | undefined {
  const resolved = resolveVariableValue(value, variables);
  return typeof resolved === 'number' ? resolved : undefined;
}

function resolvedColor(
  value: unknown,
  variables: Readonly<DesignVariables>,
): Rgba | undefined {
  const resolved = resolveVariableValue(value, variables);
  if (typeof resolved !== 'string') {
    return undefined;
  }
  const match = HEX_COLOR.exec(resolved);
  if (match === null) {
    return undefined;
  }
  return {
    r: Number.parseInt(match[1] ?? '0', 16),
    g: Number.parseInt(match[2] ?? '0', 16),
    b: Number.parseInt(match[3] ?? '0', 16),
    a: match[4] === undefined ? 255 : Number.parseInt(match[4], 16),
  };
}

function resolveMeshPoint(
  point: MeshGradientFillLayer['points'][number][number],
  variables: Readonly<DesignVariables>,
): ResolvedMeshPoint | undefined {
  const x = resolvedNumber(point.x, variables);
  const y = resolvedNumber(point.y, variables);
  const color = resolvedColor(point.color, variables);
  if (x === undefined || y === undefined || color === undefined) {
    return undefined;
  }
  return { x, y, color };
}

function interpolate(start: number, end: number, t: number): number {
  return start + (end - start) * t;
}

function interpolateColor(
  topLeft: Rgba,
  topRight: Rgba,
  bottomLeft: Rgba,
  bottomRight: Rgba,
  u: number,
  v: number,
): Rgba {
  const channel = (pick: (color: Rgba) => number): number =>
    Math.round(
      interpolate(
        interpolate(pick(topLeft), pick(topRight), u),
        interpolate(pick(bottomLeft), pick(bottomRight), u),
        v,
      ),
    );
  return {
    r: channel((color) => color.r),
    g: channel((color) => color.g),
    b: channel((color) => color.b),
    a: channel((color) => color.a),
  };
}

function colorAttribute(color: Rgba): string {
  const rgb = `#${[color.r, color.g, color.b]
    .map((channel) => channel.toString(16).padStart(2, '0'))
    .join('')}`;
  return color.a === 255
    ? `fill="${rgb}"`
    : `fill="${rgb}" fill-opacity="${color.a / 255}"`;
}

function pointAttribute(point: ResolvedMeshPoint): string {
  return `${(point.x * SVG_SIZE).toFixed(2)},${(point.y * SVG_SIZE).toFixed(2)}`;
}

function cellPolygons(
  topLeft: ResolvedMeshPoint,
  topRight: ResolvedMeshPoint,
  bottomLeft: ResolvedMeshPoint,
  bottomRight: ResolvedMeshPoint,
): string[] {
  const polygons: string[] = [];
  const pointAt = (u: number, v: number): ResolvedMeshPoint => ({
    x: interpolate(
      interpolate(topLeft.x, topRight.x, u),
      interpolate(bottomLeft.x, bottomRight.x, u),
      v,
    ),
    y: interpolate(
      interpolate(topLeft.y, topRight.y, u),
      interpolate(bottomLeft.y, bottomRight.y, u),
      v,
    ),
    color: interpolateColor(
      topLeft.color,
      topRight.color,
      bottomLeft.color,
      bottomRight.color,
      u,
      v,
    ),
  });
  for (let column = 0; column < SUBDIVISIONS_PER_CELL; column += 1) {
    for (let row = 0; row < SUBDIVISIONS_PER_CELL; row += 1) {
      const u = column / SUBDIVISIONS_PER_CELL;
      const v = row / SUBDIVISIONS_PER_CELL;
      const nextU = (column + 1) / SUBDIVISIONS_PER_CELL;
      const nextV = (row + 1) / SUBDIVISIONS_PER_CELL;
      const corners = [
        pointAt(u, v),
        pointAt(nextU, v),
        pointAt(nextU, nextV),
        pointAt(u, nextV),
      ];
      const center = pointAt((u + nextU) / 2, (v + nextV) / 2);
      polygons.push(
        `<polygon points="${corners.map(pointAttribute).join(' ')}" ${colorAttribute(center.color)}/>`,
      );
    }
  }
  return polygons;
}

function meshSvg(points: readonly ResolvedMeshPoint[][]): string {
  const polygons: string[] = [];
  for (let row = 0; row < points.length - 1; row += 1) {
    const topRow = points[row];
    const bottomRow = points[row + 1];
    if (topRow === undefined || bottomRow === undefined) {
      continue;
    }
    for (let column = 0; column < topRow.length - 1; column += 1) {
      const topLeft = topRow[column];
      const topRight = topRow[column + 1];
      const bottomLeft = bottomRow[column];
      const bottomRight = bottomRow[column + 1];
      if (
        topLeft === undefined ||
        topRight === undefined ||
        bottomLeft === undefined ||
        bottomRight === undefined
      ) {
        continue;
      }
      polygons.push(
        ...cellPolygons(topLeft, topRight, bottomLeft, bottomRight),
      );
    }
  }
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${SVG_SIZE}" height="${SVG_SIZE}" viewBox="0 0 ${SVG_SIZE} ${SVG_SIZE}" preserveAspectRatio="none">`,
    ...polygons,
    '</svg>',
  ].join('');
}

/**
 * Converts one mesh gradient to a self-contained SVG data URL that Leafer
 * can paint as a stretched image. Returns `undefined` when the mesh is
 * malformed or a bound vertex cannot be resolved.
 */
export function meshGradientImageUrl(
  layer: MeshGradientFillLayer,
  variables: Readonly<DesignVariables>,
): string | undefined {
  const points: ResolvedMeshPoint[][] = [];
  for (const row of layer.points) {
    const resolvedRow: ResolvedMeshPoint[] = [];
    for (const point of row) {
      const resolved = resolveMeshPoint(point, variables);
      if (resolved === undefined) {
        return undefined;
      }
      resolvedRow.push(resolved);
    }
    if (resolvedRow.length < 2) {
      return undefined;
    }
    if (points.length > 0 && resolvedRow.length !== points[0]?.length) {
      return undefined;
    }
    points.push(resolvedRow);
  }
  if (points.length < 2) {
    return undefined;
  }
  return `data:image/svg+xml,${encodeURIComponent(meshSvg(points))}`;
}
