import type { DesignDocument } from '@design-ai/design-schema';
import {
  shaderFillKey,
  type ShaderFillSourceRequest,
} from '@design-ai/editor-core';
import type { IconPaintMap } from '@design-ai/editor-core/leafer';
import {
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  type PointerEventHandler,
} from 'react';
import {
  DEFAULT_CANVAS_VIEWPORT,
  type CanvasDrop,
  type CanvasEngine,
  type CanvasEngineFactory,
  type CanvasViewport,
} from './canvas-engine';
import {
  buildCanvasScene,
  collectCanvasIconKeys,
  findCanvasSelection,
  loadCanvasIconPaints,
} from './canvas-scene';
import { createLeaferEngine } from './leafer-canvas';
import { isAdditiveSelection } from './selection-modifier';

/**
 * Loads the paint paths of every icon in the document. Missing paints fall back
 * to the adapter's placeholder until the lazy icon modules resolve.
 */
function useCanvasIconPaints(
  document: DesignDocument | null,
): IconPaintMap | undefined {
  const iconKeys = useMemo(
    () => (document === null ? [] : collectCanvasIconKeys(document)),
    [document],
  );
  // Keying the effect on the joined keys rather than the array identity keeps
  // edits that do not change the icon set from reloading its paints.
  const iconKeySignature = iconKeys.join('\n');
  const [iconPaints, setIconPaints] = useState<IconPaintMap | undefined>(
    undefined,
  );

  useEffect(() => {
    if (iconKeys.length === 0) {
      setIconPaints(undefined);
      return;
    }
    let cancelled = false;
    void loadCanvasIconPaints(iconKeys).then((paints) => {
      if (!cancelled) {
        setIconPaints(paints);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [iconKeySignature]);

  return iconKeys.length === 0 ? undefined : iconPaints;
}

export interface CanvasProps {
  document: DesignDocument | null;
  selectionId?: string | null;
  /** Declared image references mapped to sources the canvas can load. */
  imageSources?: ReadonlyMap<string, string>;
  /** Image references whose load failed, mapped to their reason. */
  imageErrors?: ReadonlyMap<string, string>;
  /** Rendered shader fills keyed by `shaderFillKey`. */
  shaderSources?: ReadonlyMap<string, string>;
  /** Canvas scale and offset; UI state only, never saved with the document. */
  viewport?: CanvasViewport;
  /** False while the hand tool owns pointer gestures, so taps do not select. */
  selectable?: boolean;
  /**
   * Selects a tap target; `additive` extends the current selection when the
   * press held Ctrl, Meta or Shift.
   */
  onSelect?: (id: string | null, additive?: boolean) => void;
  /**
   * Commits a drag landing into its target container. Returning false
   * restores the pre-drag preview.
   */
  onDropElement?: (drop: CanvasDrop) => boolean;
  /** Pointer handlers, used by the editor's hand tool to pan the viewport. */
  onPointerDown?: PointerEventHandler<HTMLDivElement>;
  onPointerMove?: PointerEventHandler<HTMLDivElement>;
  onPointerUp?: PointerEventHandler<HTMLDivElement>;
  onPointerCancel?: PointerEventHandler<HTMLDivElement>;
  /** Engine factory, injectable for tests; defaults to the LeaferJS renderer. */
  createEngine?: CanvasEngineFactory;
}

export function Canvas({
  document,
  selectionId = null,
  imageSources,
  imageErrors,
  shaderSources,
  viewport = DEFAULT_CANVAS_VIEWPORT,
  selectable = true,
  onSelect,
  onDropElement,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerCancel,
  createEngine = createLeaferEngine,
}: CanvasProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<CanvasEngine | null>(null);
  /** Modifier state of the press that produced the pending canvas tap. */
  const additiveRef = useRef(false);
  const emitSelect = useEffectEvent(
    (id: string | null, additiveFromEngine = false) => {
      if (!selectable) {
        return;
      }
      const additive = additiveFromEngine || additiveRef.current;
      additiveRef.current = false;
      onSelect?.(id, additive);
    },
  );
  const handlePointerDown: PointerEventHandler<HTMLDivElement> = (event) => {
    additiveRef.current = isAdditiveSelection(event);
    onPointerDown?.(event);
  };
  const emitDropElement = useEffectEvent((drop: CanvasDrop) => {
    if (!selectable) {
      return false;
    }
    return onDropElement?.(drop) ?? false;
  });

  const iconPaints = useCanvasIconPaints(document);
  const resolveImageUrl = useMemo(() => {
    if (imageSources === undefined && imageErrors === undefined) {
      return undefined;
    }
    return (url: string) => {
      if (imageErrors?.has(url) === true) {
        return undefined;
      }
      return imageSources?.get(url) ?? url;
    };
  }, [imageSources, imageErrors]);
  const resolveShaderFill = useMemo(() => {
    if (shaderSources === undefined) {
      return undefined;
    }
    return (request: ShaderFillSourceRequest) =>
      shaderSources.get(shaderFillKey(request));
  }, [shaderSources]);
  const scene = useMemo(
    () =>
      document === null
        ? null
        : buildCanvasScene(
            document,
            iconPaints,
            resolveImageUrl,
            resolveShaderFill,
          ),
    [document, iconPaints, resolveImageUrl, resolveShaderFill],
  );
  const hasElements = scene !== null && scene.roots.length > 0;
  const selection = useMemo(
    () => (scene === null ? null : findCanvasSelection(scene, selectionId)),
    [scene, selectionId],
  );
  const sceneRef = useRef(scene);
  const selectionRef = useRef(selection);
  const viewportRef = useRef(viewport);

  useEffect(() => {
    sceneRef.current = scene;
    selectionRef.current = selection;
    if (scene === null) {
      return;
    }
    engineRef.current?.setScene(scene, selection);
  }, [scene, selection]);

  useEffect(() => {
    viewportRef.current = viewport;
    engineRef.current?.setViewport(viewport);
  }, [viewport]);

  useEffect(() => {
    if (!hasElements) {
      return;
    }
    const host = hostRef.current;
    if (host === null) {
      return;
    }

    let disposed = false;
    let engine: CanvasEngine | null = null;
    void (async () => {
      try {
        const created = await createEngine(host, {
          onSelect: emitSelect,
          onDropElement: emitDropElement,
        });
        if (disposed) {
          created.destroy();
          return;
        }
        engine = created;
        engineRef.current = created;
        if (sceneRef.current !== null) {
          created.setScene(sceneRef.current, selectionRef.current);
        }
        created.setViewport(viewportRef.current);
      } catch (error) {
        console.error('无法创建画布', error);
      }
    })();

    return () => {
      disposed = true;
      engine?.destroy();
      engineRef.current = null;
    };
  }, [createEngine, hasElements]);

  if (scene === null) {
    return <div className="canvas canvas-empty">尚未打开设计稿</div>;
  }

  if (scene.roots.length === 0) {
    return (
      <div className="canvas canvas-empty" data-empty="true">
        空白设计稿
      </div>
    );
  }

  return (
    <div
      className={`canvas ${selectable ? '' : 'canvas-panning'}`}
      data-testid="canvas"
      data-zoom={viewport.scale}
      data-pan-x={viewport.x}
      data-pan-y={viewport.y}
      onPointerDown={handlePointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
    >
      <div
        ref={hostRef}
        className={`canvas-stage ${selectable ? '' : 'pointer-events-none'}`}
        data-testid="canvas-stage"
      />
    </div>
  );
}
