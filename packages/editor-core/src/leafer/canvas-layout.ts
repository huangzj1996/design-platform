import type {
  DesignVariables,
  LayoutBox,
  LayoutNode,
} from '@design-ai/design-schema';
import { Matrix } from '@leafer-ui/draw';
import {
  elementOrientation,
  type ElementOrientation,
} from '../document/transform';

export function elementTransform(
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

/** Project each border position through its ancestors, before the node's own transform. */
export function* walkCanvasLayout(
  roots: readonly LayoutNode[],
  variables: DesignVariables,
) {
  interface Group {
    nodes: readonly LayoutNode[];
    index: number;
    parentId?: string;
    transform: Matrix;
  }
  const stack: Group[] = [{ nodes: roots, index: 0, transform: new Matrix() }];
  while (stack.length) {
    const group = stack[stack.length - 1];
    const node = group.nodes[group.index++];
    if (!node) {
      stack.pop();
      continue;
    }
    const { element, box, children } = node;
    const position = { x: box.x, y: box.y };
    group.transform.toOuterPoint(position);
    const orientation = elementOrientation(element, variables);
    yield {
      element,
      box,
      parentId: group.parentId,
      depth: stack.length - 1,
      absoluteX: position.x,
      absoluteY: position.y,
      rotation: orientation.rotation,
    };
    if (children.length) {
      stack.push({
        nodes: children,
        index: 0,
        parentId: element.id,
        transform: elementTransform(box, orientation, group.transform),
      });
    }
  }
}
