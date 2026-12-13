import {
  layoutDocument,
  type DesignLayout,
  type LayoutIssue,
  type LayoutNode,
  type TextMeasurementStyle,
} from './layout';
import { frameStretchAxis } from './layout-values';
import type {
  DesignElement as LayoutElement,
  DesignVariables,
  Dimension,
  FrameElement,
  TextElement as LayoutTextElement,
} from './types';
import type { DesignDocument, DesignElement } from './validation';
import { resolveVariableValue } from './variables';

type Axis = 'width' | 'height';

function numericValue(
  value: unknown,
  variables: Readonly<DesignVariables>,
): number | undefined {
  const resolved = resolveVariableValue(value, variables);
  return typeof resolved === 'number' ? resolved : undefined;
}

function layoutDimension(
  value: Extract<DesignElement, { type: 'frame' }>['width'],
  variables: Readonly<DesignVariables>,
  stretch: boolean,
): Dimension | undefined {
  if (value === 'fit_content' || value === 'fill_container') {
    return { mode: value };
  }
  if (value === undefined && stretch) {
    return { mode: 'fill_container' };
  }
  return numericValue(value, variables);
}

function layoutPadding(
  padding: Extract<DesignElement, { type: 'frame' }>['padding'],
  variables: Readonly<DesignVariables>,
): FrameElement['padding'] {
  if (padding === undefined) {
    return undefined;
  }
  if (!Array.isArray(padding)) {
    const inset = numericValue(padding, variables) ?? 0;
    return [inset, inset, inset, inset];
  }

  const top = numericValue(padding[0], variables) ?? 0;
  const right = numericValue(padding[1], variables) ?? 0;
  if (padding.length === 2) {
    return [top, right, top, right];
  }
  return [
    top,
    right,
    numericValue(padding[2], variables) ?? 0,
    numericValue(padding[3], variables) ?? 0,
  ];
}

/** Projects v2 declarations to the shared layout engine's input. */
function projectElements(
  roots: DesignElement[],
  variables: Readonly<DesignVariables>,
  sizes: ReadonlyMap<string, FrameSizes[string]>,
): LayoutElement[] {
  const elements: LayoutElement[] = [];
  const pending: {
    sources: DesignElement[];
    target: LayoutElement[];
    stretchAxis?: Axis;
  }[] = [{ sources: roots, target: elements }];
  for (let group = pending.pop(); group !== undefined; group = pending.pop()) {
    const { sources, target, stretchAxis } = group;
    for (const source of sources) {
      const position = {
        id: source.id,
        x: numericValue(source.x, variables),
        y: numericValue(source.y, variables),
        layoutOffset: source.layoutOffset,
      };
      if (source.type === 'text') {
        const {
          content,
          textGrowth = 'auto',
          width,
          height,
          fontSize,
          lineHeight,
          letterSpacing,
        } = source.textStyle;
        const text = resolveVariableValue(content, variables);
        const projected: LayoutTextElement & TextMeasurementStyle = {
          ...position,
          type: 'text',
          text: typeof text === 'string' ? text : content,
          width:
            textGrowth === 'auto'
              ? undefined
              : layoutDimension(width, variables, false),
          height:
            textGrowth === 'fixed-width-height'
              ? layoutDimension(height, variables, false)
              : undefined,
          fontSize: numericValue(fontSize, variables),
          lineHeight: numericValue(lineHeight, variables),
          letterSpacing: numericValue(letterSpacing, variables),
        };
        target.push(projected);
        continue;
      }

      const sized = {
        ...position,
        width: layoutDimension(
          source.width,
          variables,
          stretchAxis === 'width',
        ),
        height: layoutDimension(
          source.height,
          variables,
          stretchAxis === 'height',
        ),
      };
      if (source.type === 'frame') {
        const layout = source.layout ?? 'horizontal';
        const alignment = source.alignItems ?? 'start';
        const children: LayoutElement[] = [];
        target.push({
          ...sized,
          ...sizes.get(source.id),
          type: 'frame',
          layout,
          gap: numericValue(source.gap, variables),
          padding: layoutPadding(source.padding, variables),
          justifyContent: source.justifyContent,
          alignItems: alignment === 'stretch' ? 'start' : alignment,
          children,
        });
        if (source.children !== undefined) {
          pending.push({
            sources: source.children,
            target: children,
            stretchAxis: frameStretchAxis(layout, alignment),
          });
        }
      } else if (source.type === 'icon') {
        target.push({
          ...sized,
          type: 'icon',
          library: source.library,
          icon: source.icon,
        });
      } else {
        // Polygon geometry uses the same box sizing as other shape leaves.
        target.push({
          ...sized,
          type: source.type === 'polygon' ? 'rectangle' : source.type,
        });
      }
    }
  }
  return elements;
}

function attachSource(
  nodes: LayoutNode<unknown>[],
  sources: DesignElement[],
): LayoutNode<DesignElement>[] {
  const roots: LayoutNode<DesignElement>[] = [];
  const pending = [{ nodes, sources, target: roots }];
  for (let group = pending.pop(); group !== undefined; group = pending.pop()) {
    for (let index = 0; index < group.nodes.length; index += 1) {
      const { box, children, textLines } = group.nodes[index];
      const element = group.sources[index];
      const nested: LayoutNode<DesignElement>[] = [];
      group.target.push({
        element,
        box,
        ...(textLines === undefined ? {} : { textLines }),
        children: nested,
      });
      if (element.type === 'frame' && element.children !== undefined) {
        pending.push({
          nodes: children,
          sources: element.children,
          target: nested,
        });
      }
    }
  }
  return roots;
}

function layoutTree(
  document: DesignDocument,
  sizes: ReadonlyMap<string, FrameSizes[string]>,
): DesignLayout<DesignElement> {
  const layout = layoutDocument(
    projectElements(document.children, document.variables, sizes),
    {
      dimensionField: (element, axis) =>
        element.type === 'text' ? `textStyle.${axis}` : axis,
    },
  );
  return { ...layout, roots: attachSource(layout.roots, document.children) };
}

type FrameSizes = NonNullable<DesignDocument['layoutFallbacks']>;

function hasHiddenElements(roots: DesignElement[]): boolean {
  const groups = [roots];
  for (let group = groups.pop(); group !== undefined; group = groups.pop()) {
    for (const element of group) {
      if (element.enabled === false) {
        return true;
      }
      if (element.type === 'frame' && element.children !== undefined) {
        groups.push(element.children);
      }
    }
  }
  return false;
}

/** Copies the visible hierarchy in order, with optional fixed sizes for export. */
function visibleChildren(
  roots: DesignElement[],
  sizes: ReadonlyMap<string, FrameSizes[string]> = new Map(),
  forExport = false,
): DesignElement[] {
  const children: DesignElement[] = [];
  const pending = [{ sources: roots, target: children }];
  for (let group = pending.pop(); group !== undefined; group = pending.pop()) {
    for (const element of group.sources) {
      if (element.enabled === false) {
        continue;
      }
      const copy =
        element.type === 'frame'
          ? { ...element, ...sizes.get(element.id) }
          : forExport
            ? { ...element }
            : element;
      if (forExport) {
        delete copy.enabled;
        delete copy.context;
      }
      if (copy.type === 'frame' && copy.children !== undefined) {
        const nested: DesignElement[] = [];
        pending.push({ sources: copy.children, target: nested });
        copy.children = nested;
      }
      group.target.push(copy);
    }
  }
  return children;
}

function frameBoxes(roots: LayoutNode<DesignElement>[]) {
  const frames = new Map<string, LayoutNode<DesignElement>['box']>();
  const stack = [...roots];
  for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
    if (node.element.type === 'frame') {
      frames.set(node.element.id, node.box);
      for (const child of node.children) {
        stack.push(child);
      }
    }
  }
  return frames;
}

/** Finds frames whose content no longer supplies a size for the given axis. */
function missingFrameAxes(
  layout: DesignLayout<DesignElement>,
  sizes: ReadonlyMap<string, FrameSizes[string]>,
) {
  const issues = new Set(layout.issues.map(({ path }) => path));
  const result: { id: string; axis: Axis; depth: number; empty: boolean }[] =
    [];
  const groups = [
    {
      nodes: layout.roots,
      parentPath: '$',
      depth: 0,
      stretchAxis: undefined as Axis | undefined,
    },
  ];
  for (let group = groups.pop(); group !== undefined; group = groups.pop()) {
    group.nodes.forEach(({ element, children }, index) => {
      if (element.type !== 'frame') {
        return;
      }
      const path = `${group.parentPath}.children[${index}]`;
      for (const axis of ['width', 'height'] as const) {
        if (
          element.layout !== 'none' &&
          sizes.get(element.id)?.[axis] === undefined &&
          (element[axis] === 'fit_content' ||
            (element[axis] === undefined && axis !== group.stretchAxis)) &&
          (!children.length || issues.has(`${path}.${axis}`))
        ) {
          result.push({
            id: element.id,
            axis,
            depth: group.depth,
            empty: !children.length,
          });
        }
      }
      groups.push({
        nodes: children,
        parentPath: path,
        depth: group.depth + 1,
        stretchAxis: frameStretchAxis(element.layout, element.alignItems),
      });
    });
  }
  return result;
}

/** A saved size only applies while the content still lacks a size basis. */
function layoutWithFallbacks(
  document: DesignDocument,
  fallback?: (id: string, axis: Axis) => number | undefined,
) {
  const sizes = new Map<string, FrameSizes[string]>();
  let layout = layoutTree(document, sizes);
  while (document.layoutFallbacks || (fallback && layout.issues.length)) {
    const candidates = missingFrameAxes(layout, sizes).flatMap(
      ({ id, axis, depth, empty }) => {
        const saved = document.layoutFallbacks;
        const recorded =
          saved !== undefined && Object.hasOwn(saved, id)
            ? saved[id]?.[axis]
            : undefined;
        // New empty frames fit their padding. Only deletion supplies a saved
        // size when an empty frame used to fit its last visible child.
        const size = recorded ?? (empty ? undefined : fallback?.(id, axis));
        return size === undefined ? [] : [{ id, axis, depth, size }];
      },
    );
    if (candidates.length === 0) {
      break;
    }
    // Give child frames a size first so their parents can still fit content.
    const depth = candidates.reduce(
      (max, candidate) => Math.max(max, candidate.depth),
      0,
    );
    for (const candidate of candidates) {
      if (candidate.depth === depth) {
        const { id, axis, size } = candidate;
        sizes.set(id, { ...sizes.get(id), [axis]: size });
      }
    }
    layout = layoutTree(document, sizes);
  }
  return { layout, sizes };
}

/** Lays out the authored tree, including content that is hidden on the canvas. */
export function layoutAllDesignElements(document: DesignDocument) {
  return layoutWithFallbacks(document).layout;
}

function visibleLayout(document: DesignDocument, previous?: DesignDocument) {
  if (!hasHiddenElements(document.children))
    return layoutWithFallbacks(document);

  let prior: ReturnType<typeof frameBoxes> | undefined;
  let authored: ReturnType<typeof frameBoxes> | undefined;
  return layoutWithFallbacks(
    { ...document, children: visibleChildren(document.children) },
    (id, axis) => {
      if (previous)
        prior ??= frameBoxes(layoutDesignDocumentV2(previous).roots);
      authored ??= frameBoxes(layoutAllDesignElements(document).roots);
      return prior?.get(id)?.[axis] ?? authored.get(id)?.[axis];
    },
  );
}

/** Computes canvas geometry from the visible hierarchy. */
export function layoutDesignDocumentV2(
  document: DesignDocument,
): DesignLayout<DesignElement> {
  return visibleLayout(document).layout;
}

/** Stores exceptional sizes as part of the edit so undo and reopening agree. */
export function rememberVisibilityLayout(
  document: DesignDocument,
  previous: DesignDocument,
): DesignDocument {
  return resolveVisibilityLayout(document, previous).document;
}

/** Keep only the axes that lost their basis in this deletion. Later moves
 * must not be able to borrow a size that was still calculable afterwards. */
export function rememberDeletionLayout(
  document: DesignDocument,
  previous: DesignDocument,
  parentId: string,
): DesignDocument {
  const canvas = layoutDesignDocumentV2(previous);
  const visible = frameBoxes(canvas.roots).get(parentId);
  const before = visible ? canvas : layoutAllDesignElements(previous);
  const prior = visible ?? frameBoxes(before.roots).get(parentId);
  if (!prior) return document;

  const saved = { ...document.layoutFallbacks };
  const measured: FrameSizes[string] = {
    width: prior.width,
    height: prior.height,
  };
  // An earlier operation can leave an axis unresolved. The layout engine's
  // zero placeholder is not a measured size for this deletion.
  if (before.issues.length) {
    for (const { id, axis, empty } of missingFrameAxes(before, new Map())) {
      if (id === parentId && !empty) delete measured[axis];
    }
  }
  const { sizes } = layoutWithFallbacks({
    ...document,
    children:
      visible && hasHiddenElements(document.children)
        ? visibleChildren(document.children)
        : document.children,
    layoutFallbacks: { ...saved, [parentId]: measured },
  });
  const lost = sizes.get(parentId);
  if (lost) {
    return { ...document, layoutFallbacks: { ...saved, [parentId]: lost } };
  }
  if (!Object.hasOwn(saved, parentId)) return document;
  delete saved[parentId];
  return { ...document, layoutFallbacks: saved };
}

/** Translate canvas indices back to the full tree, including hidden siblings. */
function authoredPath(roots: DesignElement[], path: string) {
  let siblings = roots;
  return path.replace(/children\[(\d+)\]/g, (segment, index: string) => {
    let remaining = Number(index);
    for (const [position, element] of siblings.entries()) {
      if (element.enabled === false) continue;
      if (remaining-- === 0) {
        siblings = element.type === 'frame' ? (element.children ?? []) : [];
        return `children[${position}]`;
      }
    }
    return segment;
  });
}

/** Resolve fallbacks and surface any remaining canvas errors before commit. */
export function resolveVisibilityLayout(
  document: DesignDocument,
  previous: DesignDocument,
): { document: DesignDocument; issues: LayoutIssue[] } {
  if (
    document.layoutFallbacks === undefined &&
    !hasHiddenElements(document.children)
  ) {
    return { document, issues: [] };
  }
  const { layout, sizes } = visibleLayout(document, previous);
  const issues = layout.issues.map((issue) => ({
    ...issue,
    path: authoredPath(document.children, issue.path),
  }));
  if (document.layoutFallbacks !== undefined) {
    const visible = frameBoxes(layout.roots);
    const stack = [...document.children];
    for (
      let element = stack.pop();
      element !== undefined;
      element = stack.pop()
    ) {
      if (element.type === 'frame') {
        const { id } = element;
        if (!visible.has(id) && Object.hasOwn(document.layoutFallbacks, id)) {
          sizes.set(id, document.layoutFallbacks[id]);
        }
        for (const child of element.children ?? []) {
          stack.push(child);
        }
      }
    }
  }
  if (sizes.size === 0 && document.layoutFallbacks === undefined) {
    return { document, issues };
  }
  const next = { ...document };
  if (sizes.size === 0) {
    delete next.layoutFallbacks;
  } else {
    next.layoutFallbacks = Object.fromEntries(sizes);
  }
  return { document: next, issues };
}

/** Builds the page description consumed by tools that only need visible content. */
export function exportVisibleDesignDocument(
  document: DesignDocument,
): DesignDocument {
  const { sizes } = visibleLayout(document);
  const exported = {
    ...document,
    children: visibleChildren(document.children, sizes, true),
  };
  delete exported.layoutFallbacks;
  delete exported.filePath;
  return exported;
}
