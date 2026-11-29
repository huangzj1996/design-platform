import type { ElementPosition } from '@design-ai/editor-core';
import type { CanvasScene, CanvasSelection } from './canvas-scene';

/** One completed drag the editor may commit. */
export interface CanvasDrop {
  elementId: string;
  /** Container under the pointer, or null for the document root. */
  parentId: string | null;
  /** Landing top-left of the element in absolute scene coordinates. */
  position: ElementPosition;
  /** Pointer landing in absolute scene coordinates, used by auto layout. */
  pointer: ElementPosition;
}

export interface CanvasEngineOptions {
  /**
   * Called when the pointer selects an element, or null for empty space.
   * `additive` extends the current selection instead of replacing it.
   */
  onSelect: (id: string | null, additive?: boolean) => void;
  /**
   * Called when a drag ends over the editor with its landing container and
   * position. The editor resolves the placement and commits atomically.
   * Returning false restores the pre-drag position.
   */
  onDropElement?: (drop: CanvasDrop) => boolean;
}

/**
 * Canvas viewport in UI state: the scale and the screen offset of the scene
 * from its centered position. Never part of the saved design document.
 */
export interface CanvasViewport {
  /** 1 renders the scene at 100%. */
  scale: number;
  /** Horizontal drag offset in screen pixels. */
  x: number;
  /** Vertical drag offset in screen pixels. */
  y: number;
}

/** The scene at 100% with no drag offset. */
export const DEFAULT_CANVAS_VIEWPORT: CanvasViewport = {
  scale: 1,
  x: 0,
  y: 0,
};

/** Drawing surface shared by the LeaferJS engine and test doubles. */
export interface CanvasEngine {
  /** Rebuilds the drawing when the scene changes, and always updates the selection. */
  setScene(scene: CanvasScene, selection: CanvasSelection | null): void;
  /** Applies a viewport change without rebuilding the scene. */
  setViewport(viewport: CanvasViewport): void;
  destroy(): void;
}

/** Creates the drawing surface for a stage host; may load its renderer lazily. */
export type CanvasEngineFactory = (
  host: HTMLElement,
  options: CanvasEngineOptions,
) => CanvasEngine | Promise<CanvasEngine>;
