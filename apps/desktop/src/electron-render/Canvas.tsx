import type { DesignDocument } from '@design-ai/design-schema';
import {
  shaderFillKey,
  type ShaderFillSourceRequest,
} from '@design-ai/editor-core';
import type { IconPaintMap } from '@design-ai/editor-core/leafer';
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  type PointerEventHandler,
} from 'react';
import {
  DEFAULT_CANVAS_VIEWPORT,
  type CanvasCreation,
  type CanvasCreationTool,
  type CanvasDrop,
  type CanvasEngine,
  type CanvasEngineFactory,
  type CanvasViewport,
} from './canvas-engine';
import { CanvasTextInput } from './CanvasTextInput';
import {
  buildCanvasScene,
  collectCanvasIconKeys,
  findCanvasDropTarget,
  findSceneNodeBox,
  loadCanvasIconPaints,
} from './canvas-scene';
import { createLeaferEngine } from './leafer-canvas';
import { isAdditiveSelection } from './selection-modifier';
import { useCanvasCreation } from './use-canvas-creation';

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
  selectionIds?: readonly string[];
  /** Declared image references mapped to sources the canvas can load. */
  imageSources?: ReadonlyMap<string, string>;
  /** Image references whose load failed, mapped to their reason. */
  imageErrors?: ReadonlyMap<string, string>;
  /** Rendered shader fills keyed by `shaderFillKey`. */
  shaderSources?: ReadonlyMap<string, string>;
  /** Canvas scale and offset; UI state only, never saved with the document. */
  viewport?: CanvasViewport;
  /** False while another tool owns pointer gestures. */
  selectable?: boolean;
  creationTool?: CanvasCreationTool;
  onCreateElement?: (creation: CanvasCreation) => void;
  onTextCreationEnd?: () => void;
  onEditText?: (id: string, content: string) => void;
  /**
   * Selects a tap target; `additive` extends the current selection when the
   * press held Ctrl, Meta or Shift.
   */
  onSelect?: (id: string | null, additive?: boolean) => void;
  onSelectMany?: (ids: readonly string[], additive: boolean) => void;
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

const EMPTY_SELECTION: readonly string[] = [];
const NO_EXCLUDED_ELEMENTS: ReadonlySet<string> = new Set();

type TextPlacement = Omit<CanvasCreation & { type: 'text' }, 'content'>;
type TextDraft =
  | { placement: TextPlacement }
  | { elementId: string; initialValue: string };

export function Canvas({
  document,
  selectionIds = EMPTY_SELECTION,
  imageSources,
  imageErrors,
  shaderSources,
  viewport = DEFAULT_CANVAS_VIEWPORT,
  selectable: selectionEnabled = true,
  creationTool,
  onCreateElement,
  onTextCreationEnd,
  onEditText,
  onSelect,
  onSelectMany,
  onDropElement,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerCancel,
  createEngine = createLeaferEngine,
}: CanvasProps) {
  const [textDraft, setTextDraft] = useState<TextDraft | null>(null);
  const selectable =
    selectionEnabled && creationTool === undefined && textDraft === null;
  const hostRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<CanvasEngine | null>(null);
  const preserveOriginRef = useRef(false);
  const attachTextInput = useCallback(
    (input: HTMLTextAreaElement | null) => {
      if (input !== null && textDraft !== null) {
        const target =
          'placement' in textDraft ? textDraft.placement : textDraft;
        engineRef.current?.setTextEditor?.({ input, target });
        input.focus({ preventScroll: true });
      } else {
        engineRef.current?.setTextEditor?.(null);
      }
    },
    [textDraft],
  );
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
  const canDragElement = useEffectEvent(
    () => selectable && onDropElement !== undefined,
  );
  const emitDropElement = useEffectEvent((drop: CanvasDrop) => {
    if (!selectable) {
      return false;
    }
    return onDropElement?.(drop) ?? false;
  });
  const emitSelectMany = useEffectEvent(
    (ids: readonly string[], additive: boolean) => {
      additiveRef.current = false;
      if (selectable) {
        onSelectMany?.(ids, additive);
      }
    },
  );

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
  const emitTextEdit = useEffectEvent((elementId: string) => {
    if (
      !selectable ||
      !selectionIds.includes(elementId) ||
      scene === null ||
      onEditText === undefined
    ) {
      return;
    }
    const node = findSceneNodeBox(scene, elementId)?.node;
    if (node?.type === 'text') {
      setTextDraft({
        elementId,
        initialValue: (node.text ?? '').replace(/\r\n?/g, '\n'),
      });
    }
  });
  const hasElements = scene !== null && scene.roots.length > 0;
  const needsEngine =
    scene !== null &&
    (hasElements || creationTool !== undefined || textDraft !== null);
  const sceneRef = useRef(scene);
  const selectionIdsRef = useRef(selectionIds);
  const viewportRef = useRef(viewport);
  const selectableRef = useRef(selectable);

  useEffect(() => {
    const preserveOrigin =
      scene !== sceneRef.current && preserveOriginRef.current;
    if (preserveOrigin) {
      preserveOriginRef.current = false;
    }
    sceneRef.current = scene;
    selectionIdsRef.current = selectionIds;
    if (scene === null) {
      return;
    }
    engineRef.current?.setScene(scene, selectionIds, preserveOrigin);
  }, [scene, selectionIds]);

  useEffect(() => {
    selectableRef.current = selectable;
    engineRef.current?.setSelectable?.(selectable);
  }, [selectable]);

  useEffect(() => {
    viewportRef.current = viewport;
    engineRef.current?.setViewport(viewport);
  }, [viewport]);

  useEffect(() => {
    if (!needsEngine) {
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
          onSelectMany: emitSelectMany,
          onTextEdit: emitTextEdit,
          canDragElement,
          onDropElement: emitDropElement,
        });
        if (disposed) {
          created.destroy();
          return;
        }
        engine = created;
        engineRef.current = created;
        if (sceneRef.current !== null) {
          created.setScene(sceneRef.current, selectionIdsRef.current);
        }
        created.setSelectable?.(selectableRef.current);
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
  }, [createEngine, needsEngine]);

  const creation = useCanvasCreation(
    creationTool,
    engineRef,
    (type, bounds, pointer) => {
      if (scene === null || onCreateElement === undefined) {
        return;
      }
      if (type === 'frame') {
        preserveOriginRef.current = true;
        onCreateElement({ type, bounds });
        return;
      }
      const { parentId } = findCanvasDropTarget(
        scene,
        pointer,
        NO_EXCLUDED_ELEMENTS,
      );
      if (type === 'text') {
        setTextDraft({ placement: { type, bounds, parentId, pointer } });
        return;
      }
      preserveOriginRef.current = true;
      onCreateElement({ type, bounds, parentId, pointer });
    },
  );

  const handlePointerDown: PointerEventHandler<HTMLDivElement> = (event) => {
    if (textDraft !== null) {
      return;
    }
    if (creationTool !== undefined) {
      creation.start(event);
      return;
    }
    additiveRef.current = isAdditiveSelection(event);
    onPointerDown?.(event);
  };

  function finishTextInput(value: string | null): void {
    if (textDraft === null) {
      return;
    }
    setTextDraft(null);
    if ('placement' in textDraft) {
      if (value !== null && value.trim() !== '') {
        preserveOriginRef.current = true;
        onCreateElement?.({ ...textDraft.placement, content: value });
      }
      onTextCreationEnd?.();
    } else if (value !== null && value !== textDraft.initialValue) {
      preserveOriginRef.current = true;
      onEditText?.(textDraft.elementId, value);
    }
  }

  if (scene === null) {
    return <div className="canvas canvas-empty">尚未打开设计稿</div>;
  }

  if (!needsEngine) {
    return (
      <div
        className={`canvas canvas-empty ${selectable ? '' : 'canvas-panning'}`}
        data-empty="true"
        data-testid="canvas"
        data-zoom={viewport.scale}
        data-pan-x={viewport.x}
        data-pan-y={viewport.y}
        onPointerDown={handlePointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onLostPointerCapture={onPointerCancel}
      >
        空白设计稿
      </div>
    );
  }

  return (
    <div
      className={`canvas ${textDraft !== null ? '' : creationTool !== undefined ? 'canvas-creating' : selectable ? '' : 'canvas-panning'}`}
      data-testid="canvas"
      data-zoom={viewport.scale}
      data-pan-x={viewport.x}
      data-pan-y={viewport.y}
      onPointerDown={handlePointerDown}
      onPointerMove={creationTool === undefined ? onPointerMove : creation.move}
      onPointerUp={creationTool === undefined ? onPointerUp : creation.finish}
      onPointerCancel={
        creationTool === undefined ? onPointerCancel : creation.cancel
      }
      onLostPointerCapture={
        creationTool === undefined ? onPointerCancel : creation.cancel
      }
      onPointerLeave={creation.leave}
    >
      <div
        ref={hostRef}
        className={`canvas-stage ${selectable ? '' : 'pointer-events-none'}`}
        data-testid="canvas-stage"
      />
      {textDraft !== null ? (
        <CanvasTextInput
          inputRef={attachTextInput}
          initialValue={
            'initialValue' in textDraft ? textDraft.initialValue : ''
          }
          onFinish={finishTextInput}
        />
      ) : null}
    </div>
  );
}
