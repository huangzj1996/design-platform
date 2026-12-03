import type { LayoutBox } from '@design-ai/design-schema';
import {
  DEFAULT_ICON_SIZE,
  createDefaultElement,
  type ElementPosition,
} from '@design-ai/editor-core';
import {
  useCallback,
  useLayoutEffect,
  useRef,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react';
import type { CanvasCreationTool, CanvasEngine } from './canvas-engine';

const DRAG_THRESHOLD = 3;

type CanvasPointerEvent = ReactPointerEvent<HTMLDivElement>;

interface CreationGesture {
  target: HTMLDivElement;
  pointerId: number;
  clientX: number;
  clientY: number;
  point: ElementPosition;
}

function iconBounds(point: ElementPosition): LayoutBox {
  return {
    x: point.x - DEFAULT_ICON_SIZE / 2,
    y: point.y - DEFAULT_ICON_SIZE / 2,
    width: DEFAULT_ICON_SIZE,
    height: DEFAULT_ICON_SIZE,
  };
}

function dragBounds(
  start: ElementPosition,
  end: ElementPosition,
  constrained: boolean,
): LayoutBox {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const side = Math.max(Math.abs(dx), Math.abs(dy));
  const width = Math.max(0.01, constrained ? side : Math.abs(dx));
  const height = Math.max(0.01, constrained ? side : Math.abs(dy));
  return {
    x: dx < 0 ? start.x - width : start.x,
    y: dy < 0 ? start.y - height : start.y,
    width,
    height,
  };
}

function moved(
  start: CreationGesture,
  event: CanvasPointerEvent,
  tool: CanvasCreationTool,
): boolean {
  const dx = event.clientX - start.clientX;
  const distance =
    tool === 'text'
      ? Math.abs(dx)
      : Math.hypot(dx, event.clientY - start.clientY);
  return distance >= DRAG_THRESHOLD;
}

export function useCanvasCreation(
  tool: CanvasCreationTool | undefined,
  engineRef: RefObject<CanvasEngine | null>,
  onCreate: (
    type: CanvasCreationTool,
    bounds: LayoutBox,
    anchor: ElementPosition,
  ) => void,
) {
  const gesture = useRef<CreationGesture | null>(null);

  const clear = useCallback(() => {
    const active = gesture.current;
    gesture.current = null;
    if (active?.target.hasPointerCapture?.(active.pointerId)) {
      active.target.releasePointerCapture(active.pointerId);
    }
    engineRef.current?.setCreationPreview?.(null);
  }, [engineRef]);

  useLayoutEffect(() => clear, [tool, clear]);

  function start(event: CanvasPointerEvent): void {
    if (tool === undefined || event.button !== 0 || gesture.current !== null) {
      return;
    }
    const point = engineRef.current?.scenePoint?.(event);
    if (point === undefined) {
      return;
    }
    const { currentTarget, pointerId, clientX, clientY } = event;
    currentTarget.setPointerCapture?.(pointerId);
    gesture.current = {
      target: currentTarget,
      pointerId,
      clientX,
      clientY,
      point,
    };
  }

  function move(event: CanvasPointerEvent): void {
    const active = gesture.current;
    if (
      tool === undefined ||
      (active !== null && active.pointerId !== event.pointerId)
    ) {
      return;
    }
    const engine = engineRef.current;
    if (tool === 'icon') {
      const point = engine?.scenePoint?.(event);
      if (point !== undefined) {
        engine?.setCreationPreview?.({ type: tool, bounds: iconBounds(point) });
      }
    } else if (active !== null) {
      const point = engine?.scenePoint?.(event);
      engine?.setCreationPreview?.(
        point !== undefined && moved(active, event, tool)
          ? {
              type: tool,
              bounds: dragBounds(
                active.point,
                point,
                tool !== 'text' && event.shiftKey,
              ),
            }
          : null,
      );
    }
  }

  function finish(event: CanvasPointerEvent): void {
    const active = gesture.current;
    if (tool === undefined || active?.pointerId !== event.pointerId) {
      return;
    }
    const point = engineRef.current?.scenePoint?.(event);
    clear();
    if (point === undefined) {
      return;
    }
    const dragged = moved(active, event, tool);
    if (tool === 'icon') {
      if (!dragged) {
        onCreate(tool, iconBounds(point), point);
      }
      return;
    }
    if (dragged) {
      onCreate(
        tool,
        dragBounds(active.point, point, tool !== 'text' && event.shiftKey),
        active.point,
      );
      return;
    }
    if (tool === 'text' || tool === 'frame') {
      return;
    }
    const element = createDefaultElement(tool, '');
    if (
      element.type !== 'text' &&
      typeof element.width === 'number' &&
      typeof element.height === 'number'
    ) {
      onCreate(
        tool,
        { ...active.point, width: element.width, height: element.height },
        active.point,
      );
    }
  }

  function cancel(event: CanvasPointerEvent): void {
    if (gesture.current?.pointerId === event.pointerId) {
      clear();
    }
  }

  function leave(): void {
    if (gesture.current === null) {
      engineRef.current?.setCreationPreview?.(null);
    }
  }

  return { start, move, finish, cancel, leave };
}
