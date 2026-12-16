import type { DesignDocument, DesignLayout } from '@design-ai/design-schema';
import {
  findElement,
  type ElementAlignment,
  type ElementPatch,
  type ElementPreview,
  type ElementTransform,
} from '@design-ai/editor-core';
import { CircleUser, Menu, PanelLeft, Play } from 'lucide-react';
import {
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { ControlTooltip } from '@/components/control-tooltip';
import { AgentPanel, type ReadingPositions } from './AgentPanel';
import { Canvas } from './Canvas';
import {
  DEFAULT_CANVAS_VIEWPORT,
  type CanvasCreation,
  type CanvasDrop,
  type CanvasEngineFactory,
  type CanvasViewport,
} from './canvas-engine';
import { CanvasToolbar, type CanvasTool } from './CanvasToolbar';
import { selectionLabel } from './element-labels';
import type { LayerDropPlacement } from './layer-drop';
import { LayerTree } from './LayerTree';
import { cn } from './lib/utils';
import { PromptDock } from './PromptDock';
import { PropertiesPanel, type LayerExportControls } from './PropertiesPanel';
import type { AgentControls } from './use-agent';

/** Zoom stops used by the canvas zoom control. */
export const ZOOM_LEVELS = [
  0.1, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4,
] as const;

export function nextZoom(scale: number, direction: -1 | 1): number {
  if (direction === 1) {
    return ZOOM_LEVELS.find((level) => level > scale) ?? scale;
  }
  return ZOOM_LEVELS.findLast((level) => level < scale) ?? scale;
}

const SIDEBAR_TOGGLE_CLASS =
  'flex size-7 cursor-pointer items-center justify-center rounded-lg text-[#6B7280] transition-colors hover:bg-[#ECEDEF]';
const FILE_MENU_ITEM_CLASS =
  'cursor-pointer rounded-md px-2 py-1 text-left text-xs hover:bg-[#F6F6F6]';
const MIN_SIDEBAR_CARD_WIDTH = 250;
const DEFAULT_SIDEBAR_CARD_WIDTH = 280;
const MIN_SPACE_OUTSIDE_SIDEBAR_CARDS = 380;
const SIDEBAR_TAB_CLASS =
  'flex h-[30px] cursor-pointer items-center rounded-lg px-2 text-[13px] text-[#5F6068] hover:bg-[#F4F4F5] aria-pressed:bg-[#E9E9E9] aria-pressed:font-medium aria-pressed:text-[#1A1A1A] focus-visible:outline-2 focus-visible:outline-ring';

function isEditingTarget(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable ||
      target.closest(
        'input, textarea, select, [contenteditable="true"], [role="combobox"], [role="listbox"]',
      ) !== null)
  );
}

interface SidebarToggleProps {
  open: boolean;
  onToggle: () => void;
}

function SidebarToggle({ open, onToggle }: SidebarToggleProps) {
  return (
    <ControlTooltip content="切换左侧面板">
      <button
        type="button"
        aria-label="切换左侧面板"
        aria-pressed={open}
        onClick={onToggle}
        className={SIDEBAR_TOGGLE_CLASS}
      >
        <PanelLeft size={16} strokeWidth={2} />
      </button>
    </ControlTooltip>
  );
}

interface PanStart {
  target: HTMLDivElement;
  pointerId: number;
  clientX: number;
  clientY: number;
  x: number;
  y: number;
}

interface SidebarResizeStart {
  pointerId: number;
  clientX: number;
  width: number;
}

export interface EditorProps {
  writeLocked?: boolean;
  agent?: AgentControls;
  document: DesignDocument | null;
  layout: DesignLayout | null;
  canvasSessionKey: string;
  /** Uncommitted property preview rendered instead of the committed document. */
  previewDocument: DesignDocument | null;
  /** Declared image references mapped to sources the canvas can load. */
  imageSources?: ReadonlyMap<string, string>;
  /** Image references whose load failed, mapped to their reason. */
  imageErrors?: ReadonlyMap<string, string>;
  /** Rendered shader fills keyed by `shaderFillKey`. */
  shaderSources?: ReadonlyMap<string, string>;
  /** Shader references whose load or render failed, mapped to their reason. */
  shaderErrors?: ReadonlyMap<string, string>;
  /** Retries loading every failed image reference. */
  onRetryImage: () => void;
  /** Retries loading and rendering every failed shader reference. */
  onRetryShader: () => void;
  /** Lets the user pick a local image and returns its stored reference. */
  onChooseImage: () => Promise<string | undefined>;
  /** Selected element ids in selection order. */
  selectionIds: readonly string[];
  collapsedLayerIds: ReadonlySet<string>;
  /** The active tab's inspector expansion, owned by its session snapshot. */
  inspectorExpanded: boolean;
  /** The shared top tab bar, rendered in the editor window chrome. */
  tabBar: ReactNode;
  documentName: string;
  saveStatus: string | null;
  busy: boolean;
  onOpen: () => void;
  onCreate: () => void;
  onExport: () => void;
  layerExport: LayerExportControls;
  onSelect: (id: string | null, additive?: boolean) => void;
  onSelectMany: (ids: readonly string[], additive: boolean) => void;
  onToggleInspector: () => void;
  /** Commits a drag landing into its target container. */
  onDropElement: (drop: CanvasDrop) => boolean;
  onCreateElement: (creation: CanvasCreation) => void;
  onEditText: (id: string, content: string) => void;
  onUpdate: (patch: ElementPatch) => void;
  /** Publishes uncommitted property previews to the canvas. */
  onPreviewProperties: (previews: readonly ElementPreview[]) => void;
  /** Commits the accumulated property preview as one history step. */
  onCommitProperty: () => void;
  /** Discards the property preview. */
  onCancelProperty: () => void;
  onAlign: (alignment: ElementAlignment) => void;
  onTransform: (operation: ElementTransform) => void;
  /** Commits an inline layer rename as one edit. */
  onRename: (id: string, name: string) => void;
  onSetLayerCollapsed: (id: string, collapsed: boolean) => void;
  onToggleLayerVisibility: (id: string) => void;
  /** Commits one layer panel placement as one edit. */
  onPlaceElement: (placement: LayerDropPlacement) => void;
  onDelete: () => void;
  /** Whether the tab's session can restore an earlier design document. */
  canUndo: boolean;
  /** Whether the tab's session can reapply the last undone document. */
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  /** Commits a legal property draft and saves the latest document now. */
  onSave: () => void;
  /** Canvas engine factory, injectable for tests. */
  createCanvasEngine?: CanvasEngineFactory;
}

/**
 * Editor shell: left sidebar, window chrome with the shared tab bar,
 * floating canvas toolbar, zoom and pan, and the right inspector.
 */
export function Editor({
  writeLocked,
  agent,
  document,
  layout,
  canvasSessionKey,
  previewDocument,
  imageSources,
  imageErrors,
  shaderSources,
  shaderErrors,
  onRetryImage,
  onRetryShader,
  onChooseImage,
  selectionIds,
  collapsedLayerIds,
  inspectorExpanded,
  tabBar,
  documentName,
  saveStatus,
  busy,
  onOpen,
  onCreate,
  onExport,
  layerExport,
  onSelect,
  onSelectMany,
  onToggleInspector,
  onDropElement,
  onCreateElement,
  onEditText,
  onUpdate,
  onPreviewProperties,
  onCommitProperty,
  onCancelProperty,
  onAlign,
  onTransform,
  onRename,
  onSetLayerCollapsed,
  onToggleLayerVisibility,
  onPlaceElement,
  onDelete,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onSave,
  createCanvasEngine,
}: EditorProps) {
  const [tool, setTool] = useState<CanvasTool>('pointer');
  const [spaceHeld, setSpaceHeld] = useState(false);
  const activeTool =
    spaceHeld || tool === 'hand' ? 'hand' : writeLocked ? 'pointer' : tool;
  const creationTool =
    activeTool === 'pointer' || activeTool === 'hand' ? undefined : activeTool;
  const [viewport, setViewport] = useState<CanvasViewport>(
    DEFAULT_CANVAS_VIEWPORT,
  );
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sidebarView, setSidebarView] = useState<'agent' | 'layers'>('agent');
  const [readingPositions] = useState<ReadingPositions>(() => new Map());
  const agentPanelId = useId();
  const layersPanelId = useId();
  const [sidebarCardWidth, setSidebarCardWidth] = useState(
    DEFAULT_SIDEBAR_CARD_WIDTH,
  );
  const panStart = useRef<PanStart | null>(null);
  const canvasArea = useRef<HTMLDivElement>(null);
  const sidebarResizeStart = useRef<SidebarResizeStart | null>(null);
  const fileMenu = useRef<HTMLDetailsElement>(null);

  const zoomBy = (direction: -1 | 1, anchor?: { x: number; y: number }) => {
    setViewport((current) => {
      const scale = nextZoom(current.scale, direction);
      if (scale === current.scale) {
        return current;
      }
      if (anchor === undefined) {
        return { ...current, scale };
      }
      const ratio = scale / current.scale;
      return {
        scale,
        x: anchor.x + (current.x - anchor.x) * ratio,
        y: anchor.y + (current.y - anchor.y) * ratio,
      };
    });
  };
  const emitZoom = useEffectEvent(zoomBy);

  function clearPan() {
    const start = panStart.current;
    panStart.current = null;
    if (start?.target.hasPointerCapture?.(start.pointerId)) {
      start.target.releasePointerCapture(start.pointerId);
    }
  }

  const releaseSpacePan = useEffectEvent((lostFocus: boolean) => {
    if (lostFocus || (spaceHeld && tool !== 'hand')) {
      clearPan();
    }
    setSpaceHeld(false);
  });

  // Undo and redo follow the active tab's session history. Text inputs keep
  // their native editing shortcuts instead.
  const emitUndo = useEffectEvent(() => {
    if (canUndo) {
      onUndo();
    }
  });
  const emitRedo = useEffectEvent(() => {
    if (canRedo) {
      onRedo();
    }
  });
  const emitSave = useEffectEvent(onSave);
  const emitDelete = useEffectEvent(() => {
    if (!writeLocked) onDelete();
  });
  const cancelCreation = useEffectEvent(() => {
    if (creationTool === undefined) {
      return false;
    }
    setTool('pointer');
    return true;
  });

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) {
        return;
      }
      if (event.key === 'Escape' && cancelCreation()) {
        event.preventDefault();
        return;
      }
      const key = event.key.toLowerCase();
      // Ctrl+S saves from anywhere, including a focused property or text
      // input, before any native browser shortcut can run.
      const command = event.ctrlKey || event.metaKey;
      if (command && !event.altKey && key === 's') {
        event.preventDefault();
        emitSave();
        return;
      }
      if (isEditingTarget(event.target)) {
        return;
      }

      if (!command && !event.altKey && !event.shiftKey && key === 'delete') {
        event.preventDefault();
        if (!event.repeat) {
          emitDelete();
        }
        return;
      }

      if (!command && !event.altKey && key === ' ') {
        if (
          event.target instanceof HTMLElement &&
          event.target.closest('button, [role="button"], summary, a[href]')
        ) {
          return;
        }
        event.preventDefault();
        if (!event.repeat) {
          setSpaceHeld(true);
        }
        return;
      }
      if (!command && !event.altKey && ['+', '=', '-'].includes(key)) {
        event.preventDefault();
        emitZoom(key === '-' ? -1 : 1);
        return;
      }
      if (!command || event.altKey) {
        return;
      }

      const redo = key === 'y' || (key === 'z' && event.shiftKey);
      const undo = key === 'z' && !event.shiftKey;
      if (!undo && !redo) {
        return;
      }
      event.preventDefault();
      if (undo) {
        emitUndo();
      } else {
        emitRedo();
      }
    };
    const handleKeyUp = (event: KeyboardEvent) => {
      if (event.key === ' ') {
        releaseSpacePan(false);
      }
    };
    const handleBlur = () => releaseSpacePan(true);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', handleBlur);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', handleBlur);
    };
  }, []);

  useEffect(() => {
    const area = canvasArea.current;
    if (area === null) {
      return;
    }
    const handleWheel = (event: WheelEvent) => {
      if (
        (!event.ctrlKey && !event.shiftKey) ||
        isEditingTarget(event.target)
      ) {
        return;
      }
      event.preventDefault();
      if (!event.ctrlKey) {
        const unit =
          event.deltaMode === WheelEvent.DOM_DELTA_PAGE
            ? area.clientWidth
            : event.deltaMode === WheelEvent.DOM_DELTA_LINE
              ? 16
              : 1;
        const distance = (event.deltaY || event.deltaX) * unit;
        setViewport((current) => ({ ...current, x: current.x - distance }));
        return;
      }
      if (event.deltaY === 0) {
        return;
      }
      // The renderer centers the scene in the canvas before applying pan.
      const bounds = area.getBoundingClientRect();
      emitZoom(event.deltaY < 0 ? 1 : -1, {
        x: event.clientX - bounds.left - bounds.width / 2,
        y: event.clientY - bounds.top - bounds.height / 2,
      });
    };
    area.addEventListener('wheel', handleWheel, {
      capture: true,
      passive: false,
    });
    return () => area.removeEventListener('wheel', handleWheel, true);
  }, []);

  const selectedElements =
    document === null
      ? []
      : selectionIds.flatMap((id) => {
          const element = findElement(document, id);
          return element === undefined ? [] : [element];
        });
  const selectionText = selectionLabel(selectedElements);
  const zoomPercent = Math.round(viewport.scale * 100);
  const maxSidebarCardWidth = () =>
    Math.max(
      MIN_SIDEBAR_CARD_WIDTH,
      window.innerWidth - MIN_SPACE_OUTSIDE_SIDEBAR_CARDS,
    );

  const resizeSidebar = (width: number) => {
    setSidebarCardWidth(
      Math.max(MIN_SIDEBAR_CARD_WIDTH, Math.min(width, maxSidebarCardWidth())),
    );
  };

  const startSidebarResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || sidebarResizeStart.current !== null) {
      return;
    }
    event.currentTarget.setPointerCapture?.(event.pointerId);
    sidebarResizeStart.current = {
      pointerId: event.pointerId,
      clientX: event.clientX,
      width: Math.min(sidebarCardWidth, maxSidebarCardWidth()),
    };
  };

  const moveSidebarResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    const start = sidebarResizeStart.current;
    if (start === null || start.pointerId !== event.pointerId) {
      return;
    }
    resizeSidebar(start.width + event.clientX - start.clientX);
  };

  const endSidebarResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (sidebarResizeStart.current?.pointerId === event.pointerId) {
      sidebarResizeStart.current = null;
    }
  };

  const runFileAction = (action: () => void) => {
    if (fileMenu.current !== null) {
      fileMenu.current.open = false;
    }
    action();
  };

  const startPan = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (
      activeTool !== 'hand' ||
      event.button !== 0 ||
      panStart.current !== null
    ) {
      return;
    }
    event.currentTarget.setPointerCapture?.(event.pointerId);
    panStart.current = {
      target: event.currentTarget,
      pointerId: event.pointerId,
      clientX: event.clientX,
      clientY: event.clientY,
      x: viewport.x,
      y: viewport.y,
    };
  };

  const movePan = (event: ReactPointerEvent<HTMLDivElement>) => {
    const start = panStart.current;
    if (start === null || start.pointerId !== event.pointerId) {
      return;
    }
    setViewport((current) => ({
      ...current,
      x: start.x + event.clientX - start.clientX,
      y: start.y + event.clientY - start.clientY,
    }));
  };

  const endPan = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (panStart.current?.pointerId === event.pointerId) {
      clearPan();
    }
  };

  function focusCanvasAfterPointerClick(
    event: ReactMouseEvent<HTMLDivElement>,
  ): void {
    if (event.detail > 0) {
      canvasArea.current?.focus({ preventScroll: true });
    }
  }

  return (
    <div
      className="relative isolate min-h-0 flex-1 bg-[#F6F6F6]"
      data-testid="editor"
    >
      <div ref={canvasArea} tabIndex={-1} className="absolute inset-0 z-0">
        <Canvas
          key={canvasSessionKey}
          document={previewDocument ?? document}
          selectionIds={selectionIds}
          imageSources={imageSources}
          imageErrors={imageErrors}
          shaderSources={shaderSources}
          viewport={viewport}
          selectable={activeTool === 'pointer'}
          creationTool={creationTool}
          onCreateElement={(creation) => {
            onCreateElement(creation);
            if (creation.type !== 'text') {
              setTool('pointer');
            }
          }}
          onTextCreationEnd={() => {
            setTool((current) => (current === 'text' ? 'pointer' : current));
          }}
          onEditText={writeLocked ? undefined : onEditText}
          onSelect={onSelect}
          onSelectMany={onSelectMany}
          onDropElement={writeLocked ? undefined : onDropElement}
          onPointerDown={startPan}
          onPointerMove={movePan}
          onPointerUp={endPan}
          onPointerCancel={endPan}
          createEngine={createCanvasEngine}
        />
      </div>

      <div className="pointer-events-none absolute inset-0 flex flex-col">
        <header
          data-testid="window-chrome"
          className="relative z-30 flex h-[63px] shrink-0 items-center justify-center px-24"
        >
          <div className="pointer-events-auto absolute left-3 flex h-8 items-center gap-2 rounded-full bg-[#F6F6F6] px-1.5">
            <SidebarToggle
              open={sidebarOpen}
              onToggle={() => {
                sidebarResizeStart.current = null;
                setSidebarOpen((open) => !open);
              }}
            />
            {sidebarOpen ? (
              <details
                ref={fileMenu}
                className="relative z-30"
                onBlur={(event) => {
                  if (!event.currentTarget.contains(event.relatedTarget)) {
                    event.currentTarget.open = false;
                  }
                }}
              >
                <ControlTooltip content="更多操作">
                  <summary
                    aria-label="更多操作"
                    data-testid="file-actions-toggle"
                    className={`${SIDEBAR_TOGGLE_CLASS} list-none [&::-webkit-details-marker]:hidden`}
                  >
                    <Menu size={16} strokeWidth={2} />
                  </summary>
                </ControlTooltip>
                <div className="absolute top-full left-0 mt-1 flex w-52 flex-col gap-1 rounded-xl border border-[#ECECEE] bg-white p-2 shadow-[0_4px_18px_#00000014]">
                  <div className="flex items-center justify-between gap-2 px-2 py-1">
                    <ControlTooltip content={documentName}>
                      <span className="truncate text-xs font-medium">
                        {documentName}
                      </span>
                    </ControlTooltip>
                    {saveStatus === null ? null : (
                      <span
                        data-testid="save-status"
                        className="shrink-0 text-[11px] text-[#8A8C93]"
                      >
                        {saveStatus}
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => runFileAction(onOpen)}
                    disabled={busy}
                    className={`${FILE_MENU_ITEM_CLASS} disabled:cursor-progress disabled:opacity-60`}
                  >
                    打开设计稿
                  </button>
                  <button
                    type="button"
                    onClick={() => runFileAction(onCreate)}
                    disabled={busy}
                    className={`${FILE_MENU_ITEM_CLASS} disabled:cursor-progress disabled:opacity-60`}
                  >
                    新建设计稿
                  </button>
                  <button
                    type="button"
                    onClick={() => runFileAction(onExport)}
                    disabled={busy || document === null}
                    className={`${FILE_MENU_ITEM_CLASS} disabled:cursor-not-allowed disabled:opacity-40`}
                  >
                    导出页面 JSON
                  </button>
                  <button
                    type="button"
                    onClick={() => runFileAction(onUndo)}
                    disabled={busy || !canUndo}
                    className={`${FILE_MENU_ITEM_CLASS} disabled:cursor-not-allowed disabled:opacity-40`}
                  >
                    撤销
                  </button>
                  <button
                    type="button"
                    onClick={() => runFileAction(onRedo)}
                    disabled={busy || !canRedo}
                    className={`${FILE_MENU_ITEM_CLASS} disabled:cursor-not-allowed disabled:opacity-40`}
                  >
                    重做
                  </button>
                </div>
              </details>
            ) : null}
          </div>
          <div className="flex min-w-0 [&>*]:pointer-events-auto">{tabBar}</div>
          <div
            aria-hidden="true"
            className="pointer-events-auto absolute right-3 hidden h-8 items-center gap-5 rounded-full bg-[#F6F6F6] px-2 text-[#222222] md:flex"
          >
            <CircleUser size={16} strokeWidth={2} />
            <Play size={16} strokeWidth={2} />
          </div>
        </header>

        <div className="flex min-h-0 flex-1">
          {sidebarOpen ? (
            <aside
              data-testid="layer-sidebar"
              className="flex shrink-0 flex-col pr-2 pl-2.5"
            >
              <div
                className="flex min-h-0 flex-1 flex-col gap-2.5 pb-2.5 [&>section]:pointer-events-auto"
                style={{
                  width: sidebarCardWidth,
                  maxWidth: `max(${MIN_SIDEBAR_CARD_WIDTH}px, calc(100vw - ${MIN_SPACE_OUTSIDE_SIDEBAR_CARDS}px))`,
                }}
              >
                <section
                  aria-label="左侧面板"
                  className="relative flex min-h-0 flex-1 flex-col rounded-2xl border border-[#ECECEE] bg-white p-2 shadow-[0_6px_24px_#00000012]"
                >
                  <div
                    role="group"
                    aria-label="左侧面板视图"
                    className="flex h-10 shrink-0 items-center gap-3"
                  >
                    <button
                      type="button"
                      data-testid="sidebar-tab-agent"
                      aria-controls={agentPanelId}
                      aria-pressed={sidebarView === 'agent'}
                      onClick={() => setSidebarView('agent')}
                      className={SIDEBAR_TAB_CLASS}
                    >
                      Agent
                      {agent && agent.runningCount > 0 && (
                        <span
                          data-testid="agent-running-count"
                          role="status"
                          aria-label={`${agent.runningCount} 名协作者正在执行子任务`}
                          className="ml-1.5 min-w-4 rounded-full bg-[#23272F] px-1 text-[10px] leading-4 text-white"
                        >
                          {agent.runningCount}
                        </span>
                      )}
                    </button>
                    <button
                      type="button"
                      data-testid="sidebar-tab-layers"
                      aria-controls={layersPanelId}
                      aria-pressed={sidebarView === 'layers'}
                      onClick={() => setSidebarView('layers')}
                      className={SIDEBAR_TAB_CLASS}
                    >
                      图层
                    </button>
                  </div>

                  <div
                    id={agentPanelId}
                    hidden={sidebarView !== 'agent'}
                    className="min-h-0 flex-1"
                  >
                    {agent && (
                      <AgentPanel
                        key={agent.current.id}
                        agent={agent}
                        positions={readingPositions}
                      />
                    )}
                  </div>
                  <div
                    id={layersPanelId}
                    hidden={sidebarView !== 'layers'}
                    className="min-h-0 flex-1 overflow-auto"
                  >
                    <LayerTree
                      writeLocked={writeLocked}
                      document={document}
                      selectionIds={selectionIds}
                      collapsedLayerIds={collapsedLayerIds}
                      onSelect={onSelect}
                      onRename={onRename}
                      onSetLayerCollapsed={onSetLayerCollapsed}
                      onToggleLayerVisibility={onToggleLayerVisibility}
                      onPlaceElement={onPlaceElement}
                    />
                  </div>
                  <div
                    role="separator"
                    aria-label="调整左侧面板宽度"
                    aria-orientation="vertical"
                    aria-valuemin={MIN_SIDEBAR_CARD_WIDTH}
                    aria-valuemax={maxSidebarCardWidth()}
                    aria-valuenow={Math.min(
                      sidebarCardWidth,
                      maxSidebarCardWidth(),
                    )}
                    tabIndex={0}
                    className="absolute inset-y-0 -right-2 w-3 cursor-ew-resize touch-none select-none outline-none after:absolute after:inset-y-2 after:left-1/2 after:w-0.5 after:-translate-x-1/2 after:rounded-full focus-visible:after:bg-[#7599DB]"
                    onPointerDown={startSidebarResize}
                    onPointerMove={moveSidebarResize}
                    onPointerUp={endSidebarResize}
                    onPointerCancel={endSidebarResize}
                    onLostPointerCapture={endSidebarResize}
                    onKeyDown={(event) => {
                      const width = Math.min(
                        sidebarCardWidth,
                        maxSidebarCardWidth(),
                      );
                      if (
                        event.key === 'ArrowLeft' ||
                        event.key === 'ArrowRight'
                      ) {
                        event.preventDefault();
                        resizeSidebar(
                          width + (event.key === 'ArrowLeft' ? -10 : 10),
                        );
                      }
                    }}
                  />
                </section>

                <PromptDock
                  key={agent?.current.id ?? canvasSessionKey}
                  agent={agent}
                  layers={sidebarView === 'layers'}
                  blocked={
                    document === null
                      ? '设计稿尚未加载完成'
                      : writeLocked
                        ? '当前设计稿已有写入任务，请等待任务结束'
                        : undefined
                  }
                  onSent={() => setSidebarView('agent')}
                />
              </div>
            </aside>
          ) : null}

          <div
            className={cn(
              'relative min-w-0 flex-1',
              // The expanded inspector's borders surround 259px of content.
              inspectorExpanded
                ? '[--inspector-width:min(261px,50%)]'
                : '[--inspector-width:min(259px,50%)]',
            )}
          >
            <CanvasToolbar
              writeLocked={writeLocked}
              tool={activeTool}
              onToolChange={setTool}
              onClick={focusCanvasAfterPointerClick}
              className={cn(
                'pointer-events-auto',
                sidebarOpen ? 'left-0' : 'left-3',
              )}
            />

            <div
              data-testid="zoom-control"
              onClick={focusCanvasAfterPointerClick}
              className={`pointer-events-auto absolute bottom-3.5 flex h-10 w-[143px] items-center justify-between rounded-[14px] border border-[#ECECEE] bg-white px-[18px] shadow-[0_4px_18px_#00000010] ${
                selectedElements.length === 0 || !inspectorExpanded
                  ? 'right-8'
                  : 'right-[calc(2rem+var(--inspector-width))]'
              }`}
            >
              <ControlTooltip content="缩小">
                <button
                  type="button"
                  aria-label="缩小"
                  data-testid="zoom-out"
                  disabled={viewport.scale <= ZOOM_LEVELS[0]}
                  onClick={() => zoomBy(-1)}
                  className="cursor-pointer text-[24px] leading-none font-light text-[#666971] transition-colors hover:text-[#1A1A1A] disabled:cursor-not-allowed disabled:text-[#C2C3C9]"
                >
                  −
                </button>
              </ControlTooltip>
              <span
                data-testid="zoom-percentage"
                className="text-[14px] font-medium text-[#575A62]"
              >
                {zoomPercent}%
              </span>
              <ControlTooltip content="放大">
                <button
                  type="button"
                  aria-label="放大"
                  data-testid="zoom-in"
                  disabled={
                    viewport.scale >= ZOOM_LEVELS[ZOOM_LEVELS.length - 1]
                  }
                  onClick={() => zoomBy(1)}
                  className="cursor-pointer text-[20px] leading-none font-normal text-[#666971] transition-colors hover:text-[#1A1A1A] disabled:cursor-not-allowed disabled:text-[#C2C3C9]"
                >
                  +
                </button>
              </ControlTooltip>
            </div>

            {selectedElements.length === 0 ? null : (
              <div
                data-testid="selection-pill"
                className={`pointer-events-none absolute bottom-5 -translate-x-1/2 rounded-[14px] border border-[#E7E7E9] bg-[#F6F6F6] px-4 py-1 text-[14px] font-medium text-[#6A6B72] ${inspectorExpanded ? 'left-[calc((100%-var(--inspector-width))/2)]' : 'left-1/2'}`}
              >
                {selectionText}
              </div>
            )}
            {document !== null &&
            layout !== null &&
            selectedElements.length > 0 ? (
              <PropertiesPanel
                writeLocked={writeLocked}
                document={document}
                layout={layout}
                previewDocument={previewDocument}
                elements={selectedElements}
                layerExport={layerExport}
                expanded={inspectorExpanded}
                onToggle={onToggleInspector}
                onUpdate={onUpdate}
                onPreviewProperties={onPreviewProperties}
                onCommitProperty={onCommitProperty}
                onCancelProperty={onCancelProperty}
                onAlign={onAlign}
                onTransform={onTransform}
                imageErrors={imageErrors}
                shaderErrors={shaderErrors}
                onRetryImage={onRetryImage}
                onRetryShader={onRetryShader}
                onChooseImage={onChooseImage}
              />
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
