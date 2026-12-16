import {
  layoutAllDesignElements,
  layoutDesignDocument,
  measureText,
  MIN_POLYGON_SIDES,
  resolveVariableValue,
  type DesignDocument,
  type DesignElement,
  type DesignVariables,
  type LayoutBox,
  type LayoutNode,
} from '@design-ai/design-schema';
import { Matrix } from '@leafer-ui/draw';
import { elementOrientation } from '../document/transform';
import { elementTransform } from './canvas-layout';
import {
  area,
  bounds,
  ellipseParts,
  inscribedPolygon,
  intersectParts,
  roundDesignUnit,
  rectangle,
  roundedRectangle,
  type Polygon,
} from './layout-geometry';

export interface InspectedElement {
  id: string;
  element: DesignElement;
  parentId?: string;
  bounds: LayoutBox;
  evidenceBounds?: LayoutBox;
}

type Size = Pick<LayoutBox, 'width' | 'height'>;

export type LayoutFinding = {
  elementId: string;
  relatedIds: string[];
  containerId?: string;
  bounds: LayoutBox;
} & (
  | {
      type: 'overflow';
      containerId: string;
      containerBounds: LayoutBox;
      overflow: Record<'left' | 'top' | 'right' | 'bottom', number>;
    }
  | ({ type: 'zero_size' } & Size)
  | {
      type: 'text_overflow';
      estimated: true;
      lineCount: number;
      required: Size;
      available: Size;
    }
  | {
      type: 'clipping';
      containerId: string;
      source: 'self' | 'ancestor';
      visibility: 'partial' | 'none';
      beforeArea: number;
      visibleArea: number;
      visibleBounds: LayoutBox | null;
      estimated: boolean;
    }
  | { type: 'overlap'; area: number; estimated: boolean }
);

interface Frame {
  id: string;
  box: LayoutBox;
  transform: Matrix;
  bounds: LayoutBox;
  mask?: Polygon;
}

interface Surface {
  id: string;
  parentId?: string;
  bounds: LayoutBox;
  parts: Polygon[];
  estimated: boolean;
}

function hasPaint(element: DesignElement, variables: DesignVariables) {
  if (!element.fill?.length) return element.type !== 'frame';
  const visible = (color: string) =>
    !/^#[0-9a-f]{6}00$/i.test(String(resolveVariableValue(color, variables)));
  return element.fill.some((layer) => {
    if (resolveVariableValue(layer.opacity, variables) === 0) return false;
    if (layer.type === 'color') return visible(layer.color);
    if (layer.type !== 'gradient') return true;
    return layer.gradientType === 'mesh'
      ? layer.points.some((row) => row.some((point) => visible(point.color)))
      : layer.stops.some((stop) => visible(stop.color));
  });
}

function textMetrics(node: LayoutNode, variables: DesignVariables) {
  if (node.element.type !== 'text') return;
  const style = node.element.textStyle;
  const numeric = (value: unknown) => {
    const resolved = resolveVariableValue(value, variables);
    return typeof resolved === 'number' ? resolved : undefined;
  };
  const allWrappedLines = node.textLines!.join('\n');
  const { width, height, lineCount } = measureText(allWrappedLines, {
    fontSize: numeric(style.fontSize),
    lineHeight: numeric(style.lineHeight),
    letterSpacing: numeric(style.letterSpacing),
  });
  const dx = node.box.width - width,
    dy = node.box.height - height;
  return {
    required: { width, height },
    lineCount,
    x:
      style.textAlign === 'center'
        ? dx / 2
        : style.textAlign === 'right'
          ? dx
          : 0,
    y:
      style.verticalAlign === 'middle'
        ? dy / 2
        : style.verticalAlign === 'bottom'
          ? dy
          : 0,
  };
}

/** Reserve the current canvas positions as well as those of the full authored tree. */
export function canvasObstacle(document: DesignDocument, area: LayoutBox) {
  const { variables } = document;
  let hasHidden = false;
  function occupied(roots: LayoutNode[]) {
    const stack = [{ nodes: roots, parent: new Matrix() }];
    for (let group = stack.pop(); group; group = stack.pop()) {
      for (const node of group.nodes) {
        const { element, box, children } = node;
        if (element.enabled === false) hasHidden = true;
        const transform = elementTransform(
          box,
          elementOrientation(element, variables),
          group.parent,
        );
        const border = rectangle(transform, box.width, box.height);
        const text = textMetrics(node, variables);
        if (
          text &&
          (text.required.width > box.width ||
            text.required.height > box.height) &&
          !resolveVariableValue(element.clip, variables)
        ) {
          border.push(
            ...rectangle(
              transform,
              text.required.width,
              text.required.height,
              text.x,
              text.y,
            ),
          );
        }
        const b = bounds(border);
        if (
          b.x < area.x + area.width &&
          area.x < b.x + b.width &&
          b.y < area.y + area.height &&
          area.y < b.y + b.height
        )
          return element.id;
        if (children.length) stack.push({ nodes: children, parent: transform });
      }
    }
  }
  const obstacle = occupied(layoutAllDesignElements(document).roots);
  if (obstacle || !hasHidden) return obstacle;
  // Hiding a sibling can move elements in an auto layout.
  return occupied(layoutDesignDocument(document).roots);
}

function overflow(border: Polygon, frame: Frame) {
  const local = bounds(
    border.map((point) => {
      const copy = { ...point };
      frame.transform.toInnerPoint(copy);
      return copy;
    }),
  );
  return {
    left: Math.max(0, -local.x),
    top: Math.max(0, -local.y),
    right: Math.max(
      0,
      roundDesignUnit(local.x + local.width - frame.box.width),
    ),
    bottom: Math.max(
      0,
      roundDesignUnit(local.y + local.height - frame.box.height),
    ),
  };
}

/** Inspect the committed canvas in design units, without the viewport or selection. */
export function inspectLayout(document: DesignDocument) {
  const { variables } = document;
  const elements: InspectedElement[] = [];
  const findings: LayoutFinding[] = [];
  const surfaces: Surface[] = [];
  const ancestors: Frame[] = [];
  const identity = new Matrix();

  function inspectSurface(surface: Surface, selfMask?: Polygon) {
    const { id, parentId } = surface;
    let { parts, estimated } = surface;
    function clip(containerId: string, mask: Polygon) {
      const beforeArea = area(parts);
      if (!beforeArea) return;
      parts = intersectParts(parts, [mask]);
      const visibleArea = area(parts);
      if (visibleArea >= beforeArea) return;
      const self = containerId === id;
      estimated ||= mask.length > 4;
      findings.push({
        type: 'clipping',
        elementId: id,
        bounds: surface.bounds,
        containerId,
        relatedIds: self ? [] : [containerId],
        source: self ? 'self' : 'ancestor',
        visibility: visibleArea ? 'partial' : 'none',
        beforeArea,
        visibleArea,
        visibleBounds: visibleArea ? bounds(parts.flat()) : null,
        estimated,
      });
    }
    if (selfMask) clip(id, selfMask);
    for (let i = ancestors.length - 1; i >= 0; i--) {
      const { id, mask } = ancestors[i];
      if (mask) clip(id, mask);
    }
    if (!area(parts)) return;
    const b = bounds(parts.flat());
    for (const other of surfaces) {
      const a = other.bounds;
      if (
        a.x + a.width <= b.x ||
        b.x + b.width <= a.x ||
        a.y + a.height <= b.y ||
        b.y + b.height <= a.y ||
        ancestors.some((frame) => frame.id === other.id)
      )
        continue;
      const shared = intersectParts(other.parts, parts);
      const overlapArea = area(shared);
      if (overlapArea)
        findings.push({
          type: 'overlap',
          elementId: other.id,
          relatedIds: [id],
          containerId: other.parentId,
          bounds: bounds(shared.flat()),
          area: overlapArea,
          estimated: estimated || other.estimated,
        });
    }
    surfaces.push({ id, parentId, bounds: b, parts, estimated });
  }

  function visit(
    node: LayoutNode,
    element: DesignElement,
    transparent: boolean,
  ) {
    const { box, children } = node;
    const { width, height } = box;
    const { id } = element;
    const parent = ancestors.at(-1);
    const transform = elementTransform(
      box,
      elementOrientation(element, variables),
      parent?.transform ?? identity,
    );
    const border = rectangle(transform, width, height);
    const position = bounds(border);
    const clips = resolveVariableValue(element.clip, variables) === true;
    const base = {
      elementId: id,
      containerId: parent?.id,
      bounds: position,
      relatedIds: [],
    };
    const inspected: InspectedElement = {
      id,
      parentId: parent?.id,
      element,
      bounds: position,
    };
    elements.push(inspected);
    if (!width || !height)
      findings.push({ ...base, type: 'zero_size', width, height });
    for (const frame of ancestors) {
      const distances = overflow(border, frame);
      if (Object.values(distances).some(Boolean)) {
        findings.push({
          ...base,
          type: 'overflow',
          containerId: frame.id,
          relatedIds: [frame.id],
          containerBounds: frame.bounds,
          overflow: distances,
        });
      }
    }

    const text = textMetrics(node, variables);
    const textPolygon =
      text &&
      rectangle(
        transform,
        text.required.width,
        text.required.height,
        text.x,
        text.y,
      );
    if (
      text &&
      textPolygon &&
      (text.required.height > height || text.required.width > width)
    ) {
      if (!clips)
        inspected.evidenceBounds = bounds([...border, ...textPolygon]);
      findings.push({
        ...base,
        type: 'text_overflow',
        estimated: true,
        required: text.required,
        available: { width, height },
        lineCount: text.lineCount,
      });
    }

    const frame: Frame = { id, box, transform, bounds: position };
    let polygon = border;
    if (
      (element.type === 'frame' || element.type === 'rectangle') &&
      element.cornerRadius
    ) {
      const radius = element.cornerRadius;
      const radii = (
        Array.isArray(radius) ? radius : [radius, radius, radius, radius]
      ).map((r) => Number(resolveVariableValue(r, variables)));
      if (radii.some(Boolean))
        polygon = roundedRectangle(transform, width, height, radii);
    }
    if (clips) frame.mask = polygon;
    const invisible =
      transparent || resolveVariableValue(element.opacity, variables) === 0;
    if (!invisible && hasPaint(element, variables)) {
      const estimated =
        polygon !== border ||
        !!text ||
        element.type === 'ellipse' ||
        element.type === 'icon' ||
        (element.type === 'polygon' && !!element.cornerRadius);
      if (textPolygon) {
        polygon = textPolygon;
      } else if (element.type === 'polygon') {
        polygon = inscribedPolygon(
          transform,
          width,
          height,
          element.sides ?? MIN_POLYGON_SIDES,
        );
      }
      const parts =
        element.type === 'ellipse'
          ? ellipseParts(
              transform,
              box,
              Number(resolveVariableValue(element.startAngle, variables) ?? 0),
              Number(resolveVariableValue(element.endAngle, variables) ?? 360),
              Number(resolveVariableValue(element.innerRadius, variables) ?? 0),
            )
          : [polygon];
      inspectSurface(
        { id, parentId: parent?.id, bounds: position, parts, estimated },
        text ? frame.mask : undefined,
      );
    }
    if (element.type === 'frame' && children.length) {
      ancestors.push(frame);
      visitVisibleSources(children, element.children!, invisible);
      ancestors.pop();
    }
  }

  function visitVisibleSources(
    nodes: LayoutNode[],
    sources: DesignElement[],
    transparent: boolean,
  ) {
    let index = 0;
    for (const source of sources) {
      if (source.enabled !== false) visit(nodes[index++], source, transparent);
    }
  }

  visitVisibleSources(
    layoutDesignDocument(document).roots,
    document.children,
    false,
  );
  return { elements, findings };
}
