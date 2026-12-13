import type { DesignDocument, DesignElement } from '@design-ai/design-schema';
import {
  ChevronDown,
  ChevronRight,
  Circle,
  Eye,
  EyeOff,
  Frame,
  Sparkles,
  Square,
  Triangle,
  Type,
} from 'lucide-react';
import { useRef, useState } from 'react';
import { ControlTooltip } from '@/components/control-tooltip';
import { RowDropIndicator } from '@/components/row-drop-indicator';
import { Button } from '@/components/ui/button';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible';
import { cn } from '@/lib/utils';
import { ELEMENT_TYPE_LABELS, elementLabel } from './element-labels';
import type { LayerDropPlacement, LayerDropZone } from './layer-drop';
import { isAdditiveSelection } from './selection-modifier';
import { useLayerDrag } from './use-layer-drag';

function ElementTypeIcon({ element }: { element: DesignElement }) {
  const props = { size: 16, strokeWidth: 2 } as const;
  switch (element.type) {
    case 'frame':
      return <Frame {...props} />;
    case 'rectangle':
      return <Square {...props} />;
    case 'ellipse':
      return <Circle {...props} />;
    case 'polygon':
      return <Triangle {...props} />;
    case 'text':
      return <Type {...props} />;
    case 'icon':
      return <Sparkles {...props} />;
  }
}

interface LayerRowIconsProps {
  element: DesignElement;
  selected: boolean;
}

/** Indentation and type icon shared by the display and editing rows. */
function LayerRowIcons({ element, selected }: LayerRowIconsProps) {
  return (
    <>
      <span className="w-3.5 shrink-0" aria-hidden="true" />
      <span
        className={cn(
          'flex shrink-0 items-center',
          selected ? 'text-inherit' : 'text-[#64748B]',
        )}
      >
        <ElementTypeIcon element={element} />
      </span>
    </>
  );
}

interface LayerTreeItemProps {
  writeLocked?: boolean;
  element: DesignElement;
  depth: number;
  selectionIds: readonly string[];
  collapsedLayerIds: ReadonlySet<string>;
  ancestorHidden: boolean;
  draggingId: string | null;
  dropZone: LayerDropZone | null;
  dropZoneById: ReadonlyMap<string, LayerDropZone>;
  onRename: (id: string, name: string) => void;
  onSetLayerCollapsed: (id: string, collapsed: boolean) => void;
  onToggleLayerVisibility: (id: string) => void;
  onDragStart: (
    event: React.PointerEvent<HTMLElement>,
    element: DesignElement,
  ) => void;
  onRowClick: (id: string, additive: boolean) => void;
}

function LayerTreeItem({
  writeLocked,
  element,
  depth,
  selectionIds,
  collapsedLayerIds,
  ancestorHidden,
  draggingId,
  dropZone,
  dropZoneById,
  onRename,
  onSetLayerCollapsed,
  onToggleLayerVisibility,
  onDragStart,
  onRowClick,
}: LayerTreeItemProps) {
  const selected = selectionIds.includes(element.id);
  const label = elementLabel(element);
  const children = element.type === 'frame' ? (element.children ?? []) : [];
  const collapsed = collapsedLayerIds.has(element.id);
  const enabled = element.enabled !== false;
  const hidden = ancestorHidden || !enabled;
  const DisclosureIcon = collapsed ? ChevronRight : ChevronDown;
  const VisibilityIcon = enabled ? Eye : EyeOff;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  /** Whether this edit already committed or cancelled, so blur cannot repeat. */
  const settled = useRef(false);

  /**
   * Opens inline editing. Unnamed elements start blank so an empty submit
   * keeps the existing display fallback instead of storing a generated name.
   */
  const startEditing = () => {
    settled.current = false;
    setDraft(element.name ?? '');
    setEditing(true);
  };

  /** Commits the draft once; Enter and the following blur share this guard. */
  const commit = () => {
    if (settled.current) {
      return;
    }
    settled.current = true;
    setEditing(false);
    onRename(element.id, draft);
  };

  /** Leaves editing without committing; a later blur cannot submit again. */
  const cancel = () => {
    settled.current = true;
    setEditing(false);
  };

  const rowStyle = {
    paddingLeft: `${8 + depth * 12}px`,
    paddingRight: 32,
  };
  const selectedRowClasses = cn(
    'rounded-lg bg-layer-selected',
    ancestorHidden ? 'text-muted-foreground' : 'text-layer-selected-foreground',
  );
  const idleRowClasses = cn(
    'rounded-lg',
    hidden ? 'text-muted-foreground' : 'text-[#1F2937]',
  );
  const insideDropClasses = 'bg-[#EFF6FF] ring-2 ring-inset ring-[#4592FF]';
  const rowActionClasses = cn(
    'absolute inset-y-0 h-full cursor-pointer rounded-sm',
    selected && !ancestorHidden
      ? 'text-layer-selected-foreground hover:bg-transparent hover:text-layer-selected-foreground'
      : 'text-muted-foreground',
  );

  const item = (
    <li
      data-layer-id={element.id}
      data-selected={selected ? 'true' : 'false'}
      data-layer-container={element.type === 'frame' ? 'true' : 'false'}
      className="layer-item relative"
    >
      {dropZone === 'before' ? (
        <RowDropIndicator position="before" testId="layer-drop-before" />
      ) : null}
      <div
        className={cn(
          'group/layer relative',
          draggingId === element.id && 'opacity-40',
        )}
      >
        {editing ? (
          <div
            className={cn(
              'layer-row flex h-7 w-full items-center gap-1.5 text-[12px]',
              selected ? selectedRowClasses : idleRowClasses,
            )}
            style={rowStyle}
          >
            <LayerRowIcons element={element} selected={selected} />
            <input
              autoFocus
              data-testid="layer-name-input"
              aria-label="图层名称"
              className="min-w-0 flex-1 rounded-[4px] border border-[#7A9FE8] bg-white px-1 py-0.5 text-[12px] text-[#1F2937] outline-none"
              value={draft}
              placeholder={label}
              onChange={(event) => setDraft(event.target.value)}
              onClick={(event) => event.stopPropagation()}
              onDoubleClick={(event) => event.stopPropagation()}
              onFocus={(event) => event.currentTarget.select()}
              onBlur={commit}
              onKeyDown={(event) => {
                // Editing keys belong to the input, never to the canvas or
                // element shortcuts behind the layer panel.
                event.stopPropagation();
                if (event.key === 'Enter') {
                  event.preventDefault();
                  commit();
                } else if (event.key === 'Escape') {
                  event.preventDefault();
                  cancel();
                }
              }}
            />
          </div>
        ) : (
          <ControlTooltip content={ELEMENT_TYPE_LABELS[element.type]}>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              className={cn(
                // touch-none keeps a touch or pen press from turning into a
                // native pan that would cancel the drag.
                'layer-row group flex h-7 w-full cursor-pointer touch-none justify-start gap-1.5 text-left text-[12px] font-normal hover:bg-transparent hover:text-inherit',
                selected
                  ? selectedRowClasses
                  : cn(idleRowClasses, 'group-hover/layer:bg-layer-hover'),
                ancestorHidden && 'hover:text-muted-foreground',
                dropZone === 'inside' && insideDropClasses,
              )}
              style={rowStyle}
              onClick={(event) =>
                onRowClick(element.id, isAdditiveSelection(event))
              }
              onPointerDown={
                writeLocked ? undefined : (event) => onDragStart(event, element)
              }
              aria-pressed={selected}
              aria-description={ancestorHidden ? '父级画框已隐藏' : undefined}
            >
              <LayerRowIcons element={element} selected={selected} />
              <span
                className="layer-label truncate"
                onDoubleClick={(event) => {
                  event.stopPropagation();
                  if (!writeLocked) startEditing();
                }}
              >
                {label}
              </span>
            </Button>
          </ControlTooltip>
        )}
        {children.length > 0 ? (
          <CollapsibleTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              className={cn(rowActionClasses, 'w-3.5')}
              style={{ left: rowStyle.paddingLeft }}
              aria-label={`${collapsed ? '展开' : '折叠'} ${label}`}
            >
              <DisclosureIcon data-icon="inline-start" aria-hidden="true" />
            </Button>
          </CollapsibleTrigger>
        ) : null}
        {ancestorHidden ? null : (
          <ControlTooltip content={enabled ? '隐藏图层' : '显示图层'}>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              className={cn(
                rowActionClasses,
                'right-1.5 w-6 opacity-0 transition group-hover/layer:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100',
              )}
              aria-label={`${enabled ? '隐藏' : '显示'} ${label}`}
              onClick={() => onToggleLayerVisibility(element.id)}
              disabled={writeLocked}
            >
              <VisibilityIcon data-icon="inline-start" aria-hidden="true" />
            </Button>
          </ControlTooltip>
        )}
      </div>
      {children.length > 0 ? (
        <CollapsibleContent asChild>
          <ul
            className={cn(
              'layer-children',
              selected && 'rounded-lg bg-layer-descendants',
            )}
          >
            {children.map((child) => (
              <LayerTreeItem
                writeLocked={writeLocked}
                key={child.id}
                element={child}
                depth={depth + 1}
                selectionIds={selectionIds}
                collapsedLayerIds={collapsedLayerIds}
                ancestorHidden={hidden}
                draggingId={draggingId}
                dropZone={dropZoneById.get(child.id) ?? null}
                dropZoneById={dropZoneById}
                onRename={onRename}
                onSetLayerCollapsed={onSetLayerCollapsed}
                onToggleLayerVisibility={onToggleLayerVisibility}
                onDragStart={onDragStart}
                onRowClick={onRowClick}
              />
            ))}
          </ul>
        </CollapsibleContent>
      ) : null}
      {dropZone === 'after' ? (
        <RowDropIndicator position="after" testId="layer-drop-after" />
      ) : null}
    </li>
  );
  return children.length > 0 ? (
    <Collapsible
      asChild
      open={!collapsed}
      onOpenChange={(open) => onSetLayerCollapsed(element.id, !open)}
    >
      {item}
    </Collapsible>
  ) : (
    item
  );
}

export interface LayerTreeProps {
  writeLocked?: boolean;
  document: DesignDocument | null;
  selectionIds: readonly string[];
  collapsedLayerIds: ReadonlySet<string>;
  onSelect: (id: string, additive?: boolean) => void;
  onRename: (id: string, name: string) => void;
  onSetLayerCollapsed: (id: string, collapsed: boolean) => void;
  onToggleLayerVisibility: (id: string) => void;
  /** Commits one panel placement as a single edit. */
  onPlaceElement: (placement: LayerDropPlacement) => void;
}

export function LayerTree({
  writeLocked,
  document,
  selectionIds,
  collapsedLayerIds,
  onSelect,
  onRename,
  onSetLayerCollapsed,
  onToggleLayerVisibility,
  onPlaceElement,
}: LayerTreeProps) {
  const elements = document?.children ?? [];
  const { draggingId, drop, begin, consumeSuppressedClick } = useLayerDrag({
    document,
    onPlaceElement,
  });

  /** Selects a row unless its press turned into a drag. */
  const handleRowClick = (id: string, additive: boolean) => {
    if (consumeSuppressedClick()) {
      return;
    }
    onSelect(id, additive);
  };

  const dropZoneById = new Map<string, LayerDropZone>();
  if (drop?.kind === 'row') {
    dropZoneById.set(drop.rowId, drop.zone);
  }

  return (
    <div
      className={cn('layer-tree', draggingId !== null && 'select-none')}
      data-testid="layer-tree"
    >
      <h2 className="sr-only">图层</h2>
      {elements.length === 0 ? (
        <p className="panel-empty">还没有元素</p>
      ) : (
        // Rows follow the element-tree order, which is also Leafer's paint
        // order: later siblings paint in front. A row's top edge therefore
        // inserts before it (behind on the canvas) and its bottom edge inserts
        // after it (in front); the root target appends the front-most layer.
        <ul className="layer-roots">
          {elements.map((element) => (
            <LayerTreeItem
              writeLocked={writeLocked}
              key={element.id}
              element={element}
              depth={0}
              selectionIds={selectionIds}
              collapsedLayerIds={collapsedLayerIds}
              ancestorHidden={false}
              draggingId={draggingId}
              dropZone={dropZoneById.get(element.id) ?? null}
              dropZoneById={dropZoneById}
              onRename={onRename}
              onSetLayerCollapsed={onSetLayerCollapsed}
              onToggleLayerVisibility={onToggleLayerVisibility}
              onDragStart={(event, element) => begin(event, element.id)}
              onRowClick={handleRowClick}
            />
          ))}
        </ul>
      )}
      {draggingId === null ? null : (
        <div
          data-root-drop="true"
          data-testid="layer-root-drop"
          className={cn(
            'mt-1 flex h-10 items-center justify-center rounded-lg border border-dashed text-[11px] transition-colors',
            drop?.kind === 'root'
              ? 'border-[#4592FF] bg-[#EFF6FF] text-[#2B6CB0]'
              : 'border-[#D8DADF] text-[#94A3B8]',
          )}
        >
          拖到此处移到根层
        </div>
      )}
    </div>
  );
}
