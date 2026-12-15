import type { DesignVariables, LayoutNode } from '@design-ai/design-schema';
import {
  createLeaferSceneNode,
  type LeaferSceneNode,
} from '@design-ai/editor-core/leafer';
import {
  Bounds,
  Leafer,
  type IBounds,
  type IBoundsData,
  type UI,
} from 'leafer-ui';

export function createExportStage() {
  return new Leafer({ width: 1, height: 1, pixelRatio: 1, hittable: false });
}

/** The frame box and its own stroke and effects, excluding its children. */
export function frameSurfaceBounds(node: UI): IBoundsData {
  const bounds = new Bounds(node.boxBounds);
  const spread = node.__layout.renderSpread;
  // For boxes, -1 means changes to child render bounds must be tracked.
  if (spread && spread !== -1) bounds.spread(spread);
  return bounds.toOuterOf(node.worldTransform).get();
}

export function regionResourceNodes(
  roots: readonly LayoutNode[],
  variables: DesignVariables,
  region: IBoundsData,
  placeholder: string,
) {
  const needed = new Map<string, LayoutNode>();
  const crop = new Bounds(region);
  function visit(scene: LeaferSceneNode, area: IBounds) {
    const { node, element, box } = scene;
    if (node.opacity === 0 || area.width <= 0 || area.height <= 0) return;
    const surface = node.isFrame
      ? frameSurfaceBounds(node)
      : node.worldRenderBounds;
    const overlap = area.getIntersect(surface);
    if (overlap.width > 0 && overlap.height > 0)
      needed.set(element.id, { element, box, children: [] });
    let childResourceBounds = scene.clips
      ? area.getIntersect(node.worldBoxBounds)
      : area;
    if (scene.hasLayerBlur && area.hit(node.worldRenderBounds))
      childResourceBounds = new Bounds(node.worldRenderBounds);
    for (const child of scene.children) visit(child, childResourceBounds);
  }
  const stage = createExportStage();
  try {
    const scenes = roots.map((root) =>
      createLeaferSceneNode(root, variables, {
        resolveImageUrl: () => placeholder,
        resolveShaderFill: () => placeholder,
      }),
    );
    for (const scene of scenes) stage.add(scene.node);
    for (const scene of scenes) visit(scene, crop);
    return needed;
  } finally {
    stage.destroy(true);
  }
}

function sceneBounds(scene: LeaferSceneNode): IBounds {
  const { node } = scene;
  if (!node.isFrame) return new Bounds(node.worldRenderBounds);
  if (scene.clips || scene.hasLayerBlur || node.filter) {
    return new Bounds(node.worldBoxBounds).add(node.worldRenderBounds);
  }

  // Leafer's frame bounds enclose descendants before applying the frame's
  // transform. Union their world bounds to avoid oversized rotated exports.
  const result = new Bounds(frameSurfaceBounds(node));
  if (node.opacity !== 0) {
    for (const child of scene.children) {
      if (child.node.visible !== false && child.node.opacity !== 0)
        result.add(sceneBounds(child));
    }
  }
  return result;
}

export function layerExportBounds(root: LeaferSceneNode): IBoundsData {
  const { x, y, width, height } = sceneBounds(root);
  if (
    ![x, y, width, height].every(Number.isFinite) ||
    width <= 0 ||
    height <= 0
  ) {
    throw new Error('选中元素没有有效的导出尺寸');
  }
  return { x, y, width, height };
}

/** Ignore empty surfaces, but keep strokes or effects extending beyond a zero-size box. */
export function screenshotBounds(
  roots: readonly LeaferSceneNode[],
): IBoundsData {
  let result: IBounds | undefined;
  for (const root of roots) {
    if (root.node.opacity === 0) continue;
    const bounds = sceneBounds(root);
    if (bounds.width <= 0 || bounds.height <= 0) continue;
    if (result) result.add(bounds);
    else result = bounds;
  }
  if (
    !result ||
    ![result.x, result.y, result.width, result.height].every(Number.isFinite)
  ) {
    throw new Error('没有可见内容');
  }
  return result.get();
}
