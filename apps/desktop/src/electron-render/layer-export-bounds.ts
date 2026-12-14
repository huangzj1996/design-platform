import type { LeaferSceneNode } from '@design-ai/editor-core/leafer';
import { Bounds, type IBounds, type IBoundsData, type UI } from 'leafer-ui';

/** The frame box and its own stroke and effects, excluding its children. */
export function frameSurfaceBounds(node: UI): IBoundsData {
  const bounds = new Bounds(node.boxBounds);
  const spread = node.__layout.renderSpread;
  // For boxes, -1 means changes to child render bounds must be tracked.
  if (spread && spread !== -1) bounds.spread(spread);
  return bounds.toOuterOf(node.worldTransform).get();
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
