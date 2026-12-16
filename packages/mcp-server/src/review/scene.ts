import { createHash } from 'node:crypto';
import {
  isPlainObject,
  resolveVariableValue,
  type DesignDocument,
} from '@design-ai/design-schema';
import { inspectLayout } from '@design-ai/editor-core';

export interface ReviewContext {
  prompt: string;
  initial: DesignDocument;
  origins(): string[];
  identity(id: string): string | undefined;
  cache: Map<
    string,
    { identity: string; verified?: string; automatic: boolean }
  >;
}

function hash(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

export function reviewScene(
  document: DesignDocument,
  identity: ReviewContext['identity'],
) {
  const { elements, findings } = inspectLayout(document);
  const nodes = new Map(elements.map((n) => [n.id, n]));
  const local = new Map<string, string>();
  const direct = new Map<string, string>();
  const ancestors = new Map<string, string[]>();
  const resources = new Set<string>();
  const neighbors = new Map<string, Set<string>>();
  const children = new Map<string, string[]>();
  const previousSibling = new Map<string, string>();
  const signals = new Map<string, unknown[]>();
  for (const { id, parentId, element, bounds } of elements) {
    const path = parentId ? [parentId, ...(ancestors.get(parentId) ?? [])] : [];
    ancestors.set(id, path);
    if (parentId) {
      const siblings = children.get(parentId)!;
      const previous = siblings.at(-1);
      if (previous) previousSibling.set(id, previous);
      siblings.push(id);
    }
    children.set(id, []);
    neighbors.set(id, new Set());
    signals.set(id, []);
    const own = JSON.stringify(
      { ...element, children: undefined },
      (_, v: unknown) => {
        // Validation can reorder keys on the first commit of an imported file.
        if (isPlainObject(v))
          return Object.fromEntries(
            Object.keys(v)
              .sort()
              .map((key) => [key, v[key]]),
          );
        if (typeof v !== 'string') return v;
        return resolveVariableValue(v, document.variables);
      },
    );
    if (/"type":"(image|shader|icon)"|"fontFamily":/.test(own))
      resources.add(id);
    direct.set(id, hash([identity(id), parentId, own]));
    local.set(id, hash([direct.get(id), bounds]));
  }
  for (const finding of findings) {
    const { elementId, relatedIds, type } = finding;
    signals.get(elementId)?.push(finding);
    // New pages have no pre-turn positions. A preceding sibling directly
    // displaces the overflowing item along the container's layout axis.
    if (
      type === 'overflow' &&
      nodes.get(elementId)?.parentId === finding.containerId
    ) {
      const parent = nodes.get(finding.containerId)?.element;
      const previous = previousSibling.get(elementId);
      if (
        previous &&
        parent?.type === 'frame' &&
        parent.layout !== 'none' &&
        (parent.layout === 'vertical'
          ? finding.overflow.bottom
          : finding.overflow.right) > 0
      )
        neighbors.get(elementId)?.add(previous);
    }
    for (const id of relatedIds) {
      neighbors.get(elementId)?.add(id);
      neighbors.get(id)?.add(elementId);
      if (type === 'overlap') signals.get(id)?.push(finding);
    }
  }
  const fingerprints = new Map<string, string>();
  const volatile = new Set<string>();
  for (const { id } of elements) {
    const context = [
      id,
      ...ancestors.get(id)!,
      ...[...neighbors.get(id)!].flatMap((other) => [
        other,
        ...(ancestors.get(other) ?? []),
      ]),
      ...children.get(id)!,
    ];
    if (context.some((other) => resources.has(other))) volatile.add(id);
    fingerprints.set(
      id,
      hash([context.map((other) => local.get(other)), signals.get(id)]),
    );
  }
  return { nodes, ancestors, neighbors, fingerprints, volatile, direct };
}
export type Scene = ReturnType<typeof reviewScene>;

export function subtree(scene: Scene, roots: string[]) {
  const ids = new Set(roots);
  for (const id of roots)
    if (!scene.nodes.has(id)) throw new Error('检查对象不存在或不可见 ' + id);
  for (const { id, parentId } of scene.nodes.values())
    if (parentId && ids.has(parentId)) ids.add(id);
  return ids;
}

export function affected(scene: Scene, previous: Scene) {
  return [...scene.fingerprints]
    .filter(([id, value]) => previous.fingerprints.get(id) !== value)
    .map(([id]) => id);
}

export function related(
  scene: Scene,
  initial: Scene,
  id: string,
  other: string,
) {
  if (
    id === other ||
    scene.neighbors.get(id)?.has(other) ||
    scene.ancestors.get(id)?.includes(other)
  )
    return true;
  const moved = initial.nodes.get(id)?.bounds;
  const current = scene.nodes.get(id)?.bounds;
  if (
    !moved ||
    !current ||
    scene.direct.get(other) === initial.direct.get(other)
  )
    return false;
  const common = scene.ancestors
    .get(id)
    ?.find((parent) => scene.ancestors.get(other)?.includes(parent));
  const container = common && scene.nodes.get(common)?.element;
  if (!container || container.type !== 'frame') return false;
  return (
    (container.layout === 'vertical' && moved.y !== current.y) ||
    (container.layout === 'horizontal' && moved.x !== current.x)
  );
}
