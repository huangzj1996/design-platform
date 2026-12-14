import type { DesignElement } from '@design-ai/design-schema';

export const elementTypes = [
  'frame',
  'rectangle',
  'ellipse',
  'polygon',
  'icon',
  'text',
] as const;

/** Visit binding candidates in nested fills, text styles, shader uniforms, etc. */
export function mapProperty(
  value: unknown,
  visit: (value: string) => unknown,
): unknown {
  if (typeof value === 'string') return visit(value);
  if (Array.isArray(value))
    return value.map((part) => mapProperty(part, visit));
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, part]) => [
        key,
        mapProperty(part, visit),
      ]),
    );
  }
  return value;
}

export interface ElementNode {
  element: DesignElement;
  depth: number;
  parent?: ElementNode;
  hiddenBy?: string;
}

export function* walkElements(
  elements: readonly DesignElement[],
  {
    depth = -1,
    includeHidden = true,
    parent,
  }: {
    depth?: number;
    includeHidden?: boolean;
    parent?: ElementNode;
  } = {},
): Generator<ElementNode> {
  const stack = [{ elements, index: 0, parent }];
  while (stack.length) {
    const siblings = stack[stack.length - 1];
    const element = siblings.elements[siblings.index++];
    if (!element) {
      stack.pop();
      continue;
    }
    const hiddenBy =
      element.enabled === false ? element.id : siblings.parent?.hiddenBy;
    if (!includeHidden && hiddenBy !== undefined) continue;
    const node = {
      element,
      depth: stack.length - 1,
      parent: siblings.parent,
      hiddenBy,
    };
    yield node;
    if (
      element.type === 'frame' &&
      element.children &&
      (depth < 0 || stack.length <= depth)
    ) {
      stack.push({ elements: element.children, index: 0, parent: node });
    }
  }
}
