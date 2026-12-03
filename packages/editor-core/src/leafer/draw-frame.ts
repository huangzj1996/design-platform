import {
  layoutDesignDocument,
  resolveVariableValue,
  type DesignDocument,
  type DesignElement,
  type LayoutBox,
  type LayoutNode,
} from '@design-ai/design-schema';
import { Bounds, Matrix } from '@leafer-ui/draw';
import { resolvedPadding } from '../document/alignment';
import {
  addElement,
  createDefaultElement,
  updateElement,
} from '../document/edit';
import {
  composeOrientations,
  elementOrientation,
  IDENTITY_ORIENTATION,
  invertOrientation,
  withElementOrientation,
  type ElementOrientation,
} from '../document/transform';

type FrameElement = Extract<DesignElement, { type: 'frame' }>;
type ElementLayout = LayoutNode<DesignElement>;
type Variables = DesignDocument['variables'];

interface FrameScope {
  parent: FrameElement | null;
  children: readonly ElementLayout[];
  transform: Matrix;
  orientation: ElementOrientation;
}

// Round-off from viewport and rotation transforms must not exclude touching edges.
const EDGE_TOLERANCE = 1e-8;

function boxCenter({ x, y, width, height }: LayoutBox) {
  return { x: x + width / 2, y: y + height / 2 };
}

function elementTransform(
  { x, y, width, height }: LayoutBox,
  orientation: ElementOrientation,
  parent: Matrix,
): Matrix {
  const transform = new Matrix();
  // Match the Leafer scene's center origin and compose with its parent.
  transform.setLayout(
    {
      x,
      y,
      ...orientation,
      rotation: orientation.rotation % 360,
      skewX: 0,
      skewY: 0,
    },
    { x: width / 2, y: height / 2 },
  );
  transform.multiplyParent(parent);
  return transform;
}

function findScope(
  scope: FrameScope,
  drawn: Bounds,
  captureBounds: ReturnType<Bounds['spread']>,
  variables: Variables,
): FrameScope {
  // Overlapping sibling frames are considered from front to back.
  for (let index = scope.children.length - 1; index >= 0; index -= 1) {
    const { element, box, children } = scope.children[index];
    if (element.type !== 'frame') {
      continue;
    }
    const local = elementOrientation(element, variables);
    const transform = elementTransform(box, local, scope.transform);
    const borderBox = new Bounds(0, 0, box.width, box.height);
    // A frame that is itself fully contained belongs in the capture list.
    if (captureBounds.includes(borderBox, transform)) {
      continue;
    }
    borderBox.spread(EDGE_TOLERANCE);
    if (borderBox.includes(drawn, new Matrix(transform).invert())) {
      return findScope(
        {
          parent: element,
          children,
          transform,
          orientation: composeOrientations(scope.orientation, local),
        },
        drawn,
        captureBounds,
        variables,
      );
    }
  }
  return scope;
}

function positionInFrame(
  { element, box }: ElementLayout,
  bounds: LayoutBox,
  scope: FrameScope,
  variables: Variables,
): DesignElement {
  const center = boxCenter(box);
  scope.transform.toOuterPoint(center);
  const x = center.x - bounds.x - box.width / 2;
  const y = center.y - bounds.y - box.height / 2;
  const position = {
    x: resolveVariableValue(element.x, variables) === x ? element.x : x,
    y: resolveVariableValue(element.y, variables) === y ? element.y : y,
  };
  const local = elementOrientation(element, variables);
  const oriented = withElementOrientation(
    element,
    local,
    composeOrientations(scope.orientation, local),
  );

  // Parent-dependent sizes may change when the child moves into a free frame.
  // Retain their laid-out sizes when the new parent would size them differently.
  if (oriented.type === 'text') {
    const style = oriented.textStyle;
    return {
      ...oriented,
      ...position,
      textStyle: {
        ...style,
        ...(style.width === 'fill_container' && box.width !== bounds.width
          ? { width: box.width }
          : {}),
        ...(style.height === 'fill_container' && box.height !== bounds.height
          ? { height: box.height }
          : {}),
      },
    };
  }

  const layout = scope.parent?.layout ?? 'horizontal';
  const stretch = scope.parent?.alignItems === 'stretch' && layout !== 'none';
  const freezeWidth =
    (oriented.width === 'fill_container' && box.width !== bounds.width) ||
    (oriented.width === undefined && stretch && layout === 'vertical');
  const freezeHeight =
    (oriented.height === 'fill_container' && box.height !== bounds.height) ||
    (oriented.height === undefined && stretch && layout === 'horizontal');
  return {
    ...oriented,
    ...position,
    ...(freezeWidth ? { width: box.width } : {}),
    ...(freezeHeight ? { height: box.height } : {}),
  };
}

/** Creates one frame and wraps fully enclosed siblings in one document edit. */
export function drawFrame(
  document: DesignDocument,
  id: string,
  bounds: LayoutBox,
): DesignDocument {
  const { variables } = document;
  const drawn = new Bounds(bounds);
  const captureBounds = drawn.clone().spread(EDGE_TOLERANCE);
  const scope = findScope(
    {
      parent: null,
      children: layoutDesignDocument(document).roots,
      transform: new Matrix(),
      orientation: IDENTITY_ORIENTATION,
    },
    drawn,
    captureBounds,
    variables,
  );

  const captured = new Map<string, DesignElement>();
  for (const child of scope.children) {
    const { box, element } = child;
    const transform = elementTransform(
      box,
      elementOrientation(element, variables),
      scope.transform,
    );
    if (
      captureBounds.includes(new Bounds(0, 0, box.width, box.height), transform)
    ) {
      captured.set(
        element.id,
        positionInFrame(child, bounds, scope, variables),
      );
    }
  }

  let frame: FrameElement = {
    id,
    type: 'frame',
    ...bounds,
    fill: createDefaultElement('frame', id).fill,
    layout: 'none',
    clip: true,
    children: [...captured.values()],
  };
  if (captured.size === 0) {
    return addElement(document, null, frame);
  }

  if (scope.parent !== null) {
    const center = boxCenter(bounds);
    scope.transform.toInnerPoint(center);
    const [top, , , left] = resolvedPadding(scope.parent.padding, variables);
    frame.x = center.x - bounds.width / 2 - left;
    frame.y = center.y - bounds.height / 2 - top;
    frame = withElementOrientation(
      frame,
      IDENTITY_ORIENTATION,
      invertOrientation(scope.orientation),
    );
  }

  const siblings: DesignElement[] = [];
  let remaining = captured.size;
  for (const { element } of scope.children) {
    if (!captured.has(element.id)) {
      siblings.push(element);
    } else {
      remaining -= 1;
      if (remaining === 0) {
        siblings.push(frame);
      }
    }
  }
  return scope.parent === null
    ? { ...document, children: siblings }
    : updateElement(document, scope.parent.id, { children: siblings });
}
