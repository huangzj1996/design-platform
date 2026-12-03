import {
  resolveVariableValue,
  type DesignDocument,
  type DesignElement,
  type DesignVariables,
} from '@design-ai/design-schema';

export type ElementTransform =
  'rotate-right' | 'flip-horizontal' | 'flip-vertical';

export interface ElementOrientation {
  rotation: number;
  scaleX: number;
  scaleY: number;
}

export const IDENTITY_ORIENTATION: ElementOrientation = {
  rotation: 0,
  scaleX: 1,
  scaleY: 1,
};

export function elementOrientation(
  element: DesignElement,
  variables: Readonly<DesignVariables>,
): ElementOrientation {
  const rotation = resolveVariableValue(element.rotation, variables);
  return {
    rotation: typeof rotation === 'number' ? rotation : 0,
    scaleX: element.flipHorizontal ? -1 : 1,
    scaleY: element.flipVertical ? -1 : 1,
  };
}

// An orientation is R(rotation) · diag(scaleX, scaleY). Each single-axis
// reflection reverses the direction of rotations composed after it.
export function composeOrientations(
  parent: ElementOrientation,
  local: ElementOrientation,
): ElementOrientation {
  const direction = parent.scaleX * parent.scaleY;
  return {
    rotation: (parent.rotation + direction * (local.rotation % 360)) % 360,
    scaleX: parent.scaleX * local.scaleX,
    scaleY: parent.scaleY * local.scaleY,
  };
}

export function invertOrientation({
  rotation,
  scaleX,
  scaleY,
}: ElementOrientation): ElementOrientation {
  return { rotation: -rotation * scaleX * scaleY, scaleX, scaleY };
}

export function withElementOrientation<Element extends DesignElement>(
  element: Element,
  before: ElementOrientation,
  after: ElementOrientation,
): Element {
  return {
    ...element,
    ...((after.rotation - (before.rotation % 360)) % 360 === 0
      ? {}
      : { rotation: after.rotation }),
    ...(before.scaleX === after.scaleX
      ? {}
      : { flipHorizontal: after.scaleX < 0 || undefined }),
    ...(before.scaleY === after.scaleY
      ? {}
      : { flipVertical: after.scaleY < 0 || undefined }),
  };
}

function operationInParent(
  operation: ElementTransform,
  parent: ElementOrientation,
): ElementOrientation {
  const direction = parent.scaleX * parent.scaleY;
  if (operation === 'rotate-right') {
    return { ...IDENTITY_ORIENTATION, rotation: direction * 90 };
  }
  // Converting a canvas reflection to the parent's axes negates the parent's
  // angle on both sides of the reflection.
  return {
    rotation: -2 * direction * parent.rotation,
    scaleX: operation === 'flip-horizontal' ? -1 : 1,
    scaleY: operation === 'flip-vertical' ? -1 : 1,
  };
}

/** Transforms the outermost selected elements about their individual centers. */
export function transformElements(
  document: DesignDocument,
  elementIds: readonly string[],
  operation: ElementTransform,
): DesignDocument {
  if (elementIds.length === 0) {
    return document;
  }

  const selected = new Set(elementIds);
  const visit = (
    elements: DesignElement[],
    parent: ElementOrientation,
  ): DesignElement[] => {
    let changed = false;
    const next = elements.map((element) => {
      const local = elementOrientation(element, document.variables);
      if (selected.has(element.id)) {
        const updated = composeOrientations(
          operationInParent(operation, parent),
          local,
        );
        changed = true;
        return withElementOrientation(element, local, updated);
      }
      if (element.type === 'frame' && element.children !== undefined) {
        const children = visit(
          element.children,
          composeOrientations(parent, local),
        );
        if (children !== element.children) {
          changed = true;
          return { ...element, children };
        }
      }
      return element;
    });
    return changed ? next : elements;
  };

  const children = visit(document.children, IDENTITY_ORIENTATION);
  return children === document.children ? document : { ...document, children };
}
