import type { LayoutBox } from '@design-ai/design-schema';
import type { Matrix } from '@leafer-ui/draw';

type Point = { x: number; y: number };
export type Polygon = Point[];

export const roundDesignUnit = (value: number) => Math.round(value * 1e6) / 1e6;

export function bounds(polygon: Polygon): LayoutBox {
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity;
  for (const { x, y } of polygon) {
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x);
    bottom = Math.max(bottom, y);
  }
  return {
    x: roundDesignUnit(left),
    y: roundDesignUnit(top),
    width: roundDesignUnit(right - left),
    height: roundDesignUnit(bottom - top),
  };
}

export function rectangle(
  transform: Matrix,
  width: number,
  height: number,
  x = 0,
  y = 0,
): Polygon {
  const points = [
    { x, y },
    { x: x + width, y },
    { x: x + width, y: y + height },
    { x, y: y + height },
  ];
  for (const point of points) transform.toOuterPoint(point);
  return points;
}

export function inscribedPolygon(
  transform: Matrix,
  width: number,
  height: number,
  sides: number,
): Polygon {
  return Array.from({ length: sides }, (_, index) => {
    const angle = (index * 2 * Math.PI) / sides;
    const point = {
      x: (width * (1 + Math.sin(angle))) / 2,
      y: (height * (1 - Math.cos(angle))) / 2,
    };
    transform.toOuterPoint(point);
    return point;
  });
}

// The painted parts must be convex and have disjoint interiors: a sector
// contributes triangles and a ring contributes only the strips between arcs.
export function ellipseParts(
  transform: Matrix,
  { width, height }: LayoutBox,
  startAngle: number,
  endAngle: number,
  innerRadius: number,
): Polygon[] {
  const sweep = (endAngle - startAngle + 360) % 360 || 360;
  if (innerRadius === 1) return [];
  if (sweep === 360 && !innerRadius)
    return [inscribedPolygon(transform, width, height, 64)];

  const steps = Math.ceil((sweep * 128) / 360);
  function point(step: number, radius: number) {
    const angle = ((startAngle + (sweep * step) / steps) * Math.PI) / 180;
    const p = {
      x: (width * (1 + radius * Math.cos(angle))) / 2,
      y: (height * (1 + radius * Math.sin(angle))) / 2,
    };
    transform.toOuterPoint(p);
    return p;
  }
  return Array.from({ length: steps }, (_, i) => {
    const part = [point(i, 1), point(i + 1, 1), point(i + 1, innerRadius)];
    if (innerRadius) part.push(point(i, innerRadius));
    return part;
  });
}

export function roundedRectangle(
  transform: Matrix,
  width: number,
  height: number,
  radii: number[],
): Polygon {
  const [tl, tr, br, bl] = radii;
  const scale = Math.min(
    1,
    width / Math.max(tl + tr, bl + br),
    height / Math.max(tl + bl, tr + br),
  );
  const polygon: Polygon = [];
  for (const [index, radius] of radii.entries()) {
    const r = radius * scale;
    const cx = index === 0 || index === 3 ? r : width - r;
    const cy = index < 2 ? r : height - r;
    for (let step = 0; step <= 16; step++) {
      const angle = ((2 + index + step / 16) * Math.PI) / 2;
      const point = {
        x: cx + r * Math.cos(angle),
        y: cy + r * Math.sin(angle),
      };
      transform.toOuterPoint(point);
      polygon.push(point);
      if (!r) break;
    }
  }
  return polygon;
}

function cross(a: Point, b: Point, p: Point) {
  return (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
}

function signedArea(points: Polygon) {
  let total = 0;
  for (let i = 2; i < points.length; i++) {
    total += cross(points[0], points[i - 1], points[i]);
  }
  return total / 2;
}

export function area(parts: Polygon[]) {
  return roundDesignUnit(
    parts.reduce((total, part) => total + Math.abs(signedArea(part)), 0),
  );
}

export function intersectParts(subject: Polygon[], masks: Polygon[]) {
  const shared: Polygon[] = [];
  for (const part of subject) {
    for (const mask of masks) {
      const clipped = clipToConvexMask(part, mask);
      if (roundDesignUnit(signedArea(clipped))) shared.push(clipped);
    }
  }
  return shared;
}

function clipToConvexMask(subject: Polygon, mask: Polygon): Polygon {
  const direction = Math.sign(signedArea(mask));
  if (!direction) return [];
  let result = subject;
  let a = mask[mask.length - 1];
  for (const b of mask) {
    if (!result.length) break;
    const input = result;
    result = [];
    let prev = input[input.length - 1];
    let from = direction * cross(a, b, prev);
    for (const current of input) {
      const to = direction * cross(a, b, current);
      const wasInside = from >= 0;
      const inside = to >= 0;
      if (wasInside !== inside) {
        const t = from / (from - to);
        result.push({
          x: prev.x + t * (current.x - prev.x),
          y: prev.y + t * (current.y - prev.y),
        });
      }
      if (inside) result.push(current);
      prev = current;
      from = to;
    }
    a = b;
  }
  return result;
}
