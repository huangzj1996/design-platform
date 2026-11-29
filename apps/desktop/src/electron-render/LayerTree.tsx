import type { DesignDocument, DesignElement } from '@design-ai/design-schema';
import {
  ChevronDown,
  Circle,
  Frame,
  Sparkles,
  Square,
  Type,
} from 'lucide-react';
import { useRef, useState } from 'react';
import { cn } from '@/lib/utils';
import { ELEMENT_TYPE_LABELS, elementLabel } from './element-labels';

function ElementTypeIcon({ element }: { element: DesignElement }) {
  const props = { size: 16, strokeWidth: 2 } as const;
  switch (element.type) {
    case 'frame':
      return <Frame {...props} />;
    case 'rectangle':
      return <Square {...props} />;
    case 'ellipse':
      return <Circle {...props} />;
    case 'text':
      return <Type {...props} />;
    case 'icon':
      return <Sparkles {...props} />;
  }
}

interface LayerRowIconsProps {
  element: DesignElement;
  hasChildren: boolean;
  selected: boolean;
}

/** The disclosure and type icons shared by the display and editing rows. */
function LayerRowIcons({ element, hasChildren, selected }: LayerRowIconsProps) {
  return (
    <>
      <span
        className={cn(
          'flex w-3.5 shrink-0 items-center justify-center',
          selected ? 'text-inherit' : 'text-[#94A3B8]',
        )}
      >
        {hasChildren ? <ChevronDown size={14} /> : null}
      </span>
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
  element: DesignElement;
  depth: number;
  selectionId: string | null;
  onSelect: (id: string) => void;
  onRename: (id: string, name: string) => void;
}

function LayerTreeItem({
  element,
  depth,
  selectionId,
  onSelect,
  onRename,
}: LayerTreeItemProps) {
  const selected = element.id === selectionId;
  const label = elementLabel(element);
  const children = element.type === 'frame' ? (element.children ?? []) : [];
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
  const selectedRowClasses = 'bg-layer-selected text-layer-selected-foreground';
  const idleRowClasses = 'rounded-lg text-[#1F2937]';

  return (
    <li
      data-layer-id={element.id}
      data-selected={selected ? 'true' : 'false'}
      className="layer-item data-[selected=true]:overflow-hidden data-[selected=true]:rounded-lg"
    >
      <div className="group/layer relative">
        {editing ? (
          <div
            className={cn(
              'layer-row flex h-7 w-full items-center gap-1.5 text-[12px]',
              selected ? selectedRowClasses : idleRowClasses,
            )}
            style={rowStyle}
          >
            <LayerRowIcons
              element={element}
              hasChildren={children.length > 0}
              selected={selected}
            />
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
          <button
            type="button"
            className={cn(
              'layer-row group flex h-7 w-full cursor-pointer items-center gap-1.5 text-left text-[12px] transition-colors',
              selected
                ? selectedRowClasses
                : cn(idleRowClasses, 'group-hover/layer:bg-layer-hover'),
            )}
            style={rowStyle}
            onClick={() => onSelect(element.id)}
            aria-pressed={selected}
            title={ELEMENT_TYPE_LABELS[element.type]}
          >
            <LayerRowIcons
              element={element}
              hasChildren={children.length > 0}
              selected={selected}
            />
            <span
              className="layer-label truncate"
              onDoubleClick={(event) => {
                event.stopPropagation();
                startEditing();
              }}
            >
              {label}
            </span>
          </button>
        )}
      </div>
      {children.length > 0 ? (
        <ul
          className={cn('layer-children', selected && 'bg-layer-descendants')}
        >
          {children.map((child) => (
            <LayerTreeItem
              key={child.id}
              element={child}
              depth={depth + 1}
              selectionId={selectionId}
              onSelect={onSelect}
              onRename={onRename}
            />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

export interface LayerTreeProps {
  document: DesignDocument | null;
  selectionId: string | null;
  onSelect: (id: string) => void;
  onRename: (id: string, name: string) => void;
}

export function LayerTree({
  document,
  selectionId,
  onSelect,
  onRename,
}: LayerTreeProps) {
  const elements = document?.children ?? [];

  return (
    <div className="layer-tree" data-testid="layer-tree">
      <h2 className="sr-only">图层</h2>
      {elements.length === 0 ? (
        <p className="panel-empty">还没有元素</p>
      ) : (
        <ul className="layer-roots">
          {elements.map((element) => (
            <LayerTreeItem
              key={element.id}
              element={element}
              depth={0}
              selectionId={selectionId}
              onSelect={onSelect}
              onRename={onRename}
            />
          ))}
        </ul>
      )}
    </div>
  );
}
