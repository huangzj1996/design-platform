import type { DesignDocument } from '@design-ai/design-schema';
import {
  isDraggableLayer,
  resolveLayerDrop,
  rootLayerDrop,
  type LayerDropPlacement,
  type LayerDropZone,
} from './layer-drop';
import { useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';

/** Pointer travel that turns a row press into a drag instead of a click. */
const DRAG_THRESHOLD = 4;

/** One previewed panel drop, either on a row or on the root target. */
export type ActiveDrop =
  | {
      kind: 'row';
      rowId: string;
      zone: LayerDropZone;
      placement: LayerDropPlacement;
    }
  | { kind: 'root'; placement: LayerDropPlacement };

/**
 * The drop zone a pointer expresses inside one layer row. `row` must be the
 * row's own band, not the `<li>`, which also spans its nested children.
 */
export function rowDropZone(
  row: HTMLElement,
  clientY: number,
  isContainer: boolean,
): LayerDropZone {
  const rect = row.getBoundingClientRect();
  const height = rect.height;
  const y = clientY - rect.top;
  // A free-layout container row reserves its middle for "move inside"; the
  // edges still insert before or after it among its own siblings.
  if (isContainer) {
    const edge = Math.min(8, height / 4);
    if (y > edge && y < height - edge) {
      return 'inside';
    }
  }
  return y < height / 2 ? 'before' : 'after';
}

/**
 * The element under a pointer. Implicit pointer capture sends touch and pen
 * moves to the pressed row, so hit-test the viewport there and fall back to
 * the event target where hit testing is unavailable.
 */
function pointerTarget(event: PointerEvent): Element | null {
  const hit = globalThis.document?.elementFromPoint?.(
    event.clientX,
    event.clientY,
  );
  if (hit !== null && hit !== undefined) {
    return hit;
  }
  return event.target instanceof Element ? event.target : null;
}

/** The visible target of a drop, ignoring the placement resolved for it. */
function sameDrop(left: ActiveDrop | null, right: ActiveDrop | null): boolean {
  if (left === null || right === null) {
    return left === right;
  }
  if (left.kind !== right.kind) {
    return false;
  }
  if (left.kind === 'root' || right.kind === 'root') {
    return true;
  }
  return left.rowId === right.rowId && left.zone === right.zone;
}

export interface LayerDragOptions {
  /** The document shown by the panel; null disables drops. */
  document: DesignDocument | null;
  /** Commits one resolved placement as a single edit. */
  onPlaceElement: (placement: LayerDropPlacement) => void;
}

export interface LayerDragState {
  /** The layer being dragged, or null when no drag is active. */
  draggingId: string | null;
  /** The previewed drop target, or null when none is valid. */
  drop: ActiveDrop | null;
  /** Starts a potential drag from a row press. */
  begin: (event: ReactPointerEvent<HTMLElement>, elementId: string) => void;
  /** Whether a click belongs to a finished drag and must not select. */
  consumeSuppressedClick: () => boolean;
}

/**
 * Runs layer panel pointer dragging: the press threshold, the live drop
 * preview, Escape/blur/pointercancel cancellation, and the single commit on
 * pointerup. The panel only renders the returned state.
 */
export function useLayerDrag({
  document,
  onPlaceElement,
}: LayerDragOptions): LayerDragState {
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [drop, setDrop] = useState<ActiveDrop | null>(null);
  const pending = useRef<{
    elementId: string;
    pointerId: number | undefined;
    x: number;
    y: number;
  } | null>(null);
  const active = useRef<{ elementId: string } | null>(null);
  const dropRef = useRef<ActiveDrop | null>(null);
  /** A finished drag must not also count as a row click. */
  const suppressClick = useRef(false);
  const latest = useRef({ document, onPlaceElement });
  latest.current = { document, onPlaceElement };

  /** Publishes a new target; an unchanged target still stores its placement. */
  const updateDrop = (next: ActiveDrop | null) => {
    if (sameDrop(dropRef.current, next)) {
      // The row and zone stayed put while the document changed mid-drag (an
      // undo, say), so keep the freshly resolved placement for the commit.
      dropRef.current = next;
      return;
    }
    dropRef.current = next;
    setDrop(next);
  };

  const resetDrag = () => {
    pending.current = null;
    active.current = null;
    dropRef.current = null;
    setDraggingId(null);
    setDrop(null);
  };

  useEffect(() => {
    /** Drops the preview without committing anything. */
    const cancelDrag = () => {
      if (pending.current === null && active.current === null) {
        return;
      }
      resetDrag();
      suppressClick.current = true;
      window.setTimeout(() => {
        suppressClick.current = false;
      }, 0);
    };

    const onPointerMove = (event: PointerEvent) => {
      const start = pending.current;
      if (start === null) {
        return;
      }
      if (
        start.pointerId !== undefined &&
        event.pointerId !== undefined &&
        start.pointerId !== event.pointerId
      ) {
        return;
      }
      if (active.current === null) {
        if (
          Math.hypot(event.clientX - start.x, event.clientY - start.y) <
          DRAG_THRESHOLD
        ) {
          return;
        }
        active.current = { elementId: start.elementId };
        setDraggingId(start.elementId);
      } else if (event.buttons === 0) {
        // The button was released where no pointerup arrived (for example
        // outside the window); never commit a stale placement.
        cancelDrag();
        return;
      }
      event.preventDefault();
      const doc = latest.current.document;
      if (doc === null) {
        updateDrop(null);
        return;
      }
      const target = pointerTarget(event);
      const row = target?.closest<HTMLElement>('[data-layer-id]') ?? null;
      if (row !== null) {
        const rowId = row.dataset.layerId;
        if (rowId === undefined) {
          updateDrop(null);
          return;
        }
        const rowBand = row.querySelector<HTMLElement>('.layer-row') ?? row;
        const zone = rowDropZone(
          rowBand,
          event.clientY,
          row.dataset.layerContainer === 'true',
        );
        const placement = resolveLayerDrop(doc, start.elementId, rowId, zone);
        updateDrop(
          placement === null ? null : { kind: 'row', rowId, zone, placement },
        );
        return;
      }
      if (target?.closest('[data-root-drop]') != null) {
        const placement = rootLayerDrop(doc, start.elementId);
        updateDrop(placement === null ? null : { kind: 'root', placement });
        return;
      }
      updateDrop(null);
    };

    const onPointerUp = (event: PointerEvent) => {
      const start = pending.current;
      if (start === null) {
        return;
      }
      if (
        start.pointerId !== undefined &&
        event.pointerId !== undefined &&
        start.pointerId !== event.pointerId
      ) {
        return;
      }
      if (active.current === null) {
        pending.current = null;
        return;
      }
      event.preventDefault();
      const placement = dropRef.current?.placement ?? null;
      resetDrag();
      suppressClick.current = true;
      window.setTimeout(() => {
        suppressClick.current = false;
      }, 0);
      if (placement !== null) {
        latest.current.onPlaceElement(placement);
      }
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') {
        return;
      }
      if (pending.current === null && active.current === null) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      cancelDrag();
    };

    window.addEventListener('pointermove', onPointerMove, true);
    window.addEventListener('pointerup', onPointerUp, true);
    window.addEventListener('pointercancel', cancelDrag, true);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('blur', cancelDrag);
    return () => {
      window.removeEventListener('pointermove', onPointerMove, true);
      window.removeEventListener('pointerup', onPointerUp, true);
      window.removeEventListener('pointercancel', cancelDrag, true);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('blur', cancelDrag);
    };
  }, []);

  const begin = (event: ReactPointerEvent<HTMLElement>, elementId: string) => {
    const doc = latest.current.document;
    if (event.button !== 0 || doc === null) {
      return;
    }
    if (!isDraggableLayer(doc, elementId)) {
      return;
    }
    pending.current = {
      elementId,
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
    };
  };

  return {
    draggingId,
    drop,
    begin,
    consumeSuppressedClick: () => {
      if (!suppressClick.current) {
        return false;
      }
      suppressClick.current = false;
      return true;
    },
  };
}
