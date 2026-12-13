import type { LayoutBox } from '@design-ai/design-schema';
import type { ElementPosition } from '@design-ai/editor-core';
import type { CanvasScene } from './canvas-scene';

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

export type CanvasCreationTool =
  | 'frame'
  | 'rectangle'
  | 'ellipse'
  | 'polygon'
  | 'icon'
  | 'text';

export interface CanvasCreationPreview {
  type: CanvasCreationTool;
  bounds: LayoutBox;
}

type CanvasPlacement = {
  bounds: LayoutBox;
  parentId: string | null;
  pointer: ElementPosition;
};

export type CanvasCreation =
  | { type: 'frame'; bounds: LayoutBox }
  | (CanvasPlacement & { type: Exclude<CanvasCreationTool, 'frame' | 'text'> })
  | (CanvasPlacement & { type: 'text'; content: string });

export type CanvasTextTarget = { bounds: LayoutBox } | { elementId: string };

export interface CanvasTextEditor {
  target: CanvasTextTarget;
  input: HTMLTextAreaElement;
}

export interface CanvasEngineOptions {
  /**
   * Called when the pointer selects an element, or null for empty space.
   * `additive` extends the current selection instead of replacing it.
   */
  onSelect: (id: string | null, additive?: boolean) => void;
  /** Replaces or extends the selection with the result of a canvas marquee. */
  onSelectMany?: (ids: readonly string[], additive: boolean) => void;
  /** Opens the canvas input for a double-clicked text element. */
  onTextEdit?: (id: string) => void;
  /** Checked at drag start, before Leafer moves the element for preview. */
  canDragElement?: () => boolean;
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
  /** Rebuilds the drawing and optionally keeps its origin fixed across a size change. */
  setScene(
    scene: CanvasScene,
    selectionIds: readonly string[],
    preserveOrigin?: boolean,
  ): void;
  /** Disables selection gestures while another canvas tool owns the pointer. */
  setSelectable?(selectable: boolean): void;
  /** Applies a viewport change without rebuilding the scene. */
  setViewport(viewport: CanvasViewport): void;
  /** Converts a DOM pointer to design coordinates. */
  scenePoint?(pointer: { clientX: number; clientY: number }): ElementPosition;
  /** Displays a transient, non-interactive creation preview. */
  setCreationPreview?(preview: CanvasCreationPreview | null): void;
  /** Places the focused input over its canvas target. */
  setTextEditor?(editor: CanvasTextEditor | null): void;
  destroy(): void;
}

/** Creates the drawing surface for a stage host; may load its renderer lazily. */
export type CanvasEngineFactory = (
  host: HTMLElement,
  options: CanvasEngineOptions,
) => CanvasEngine | Promise<CanvasEngine>;
