import {
  findLayoutNode,
  layoutAllDesignElements,
  layoutDesignDocument,
  type DesignDocument,
  type DesignElement,
  type ElementType,
} from '@design-ai/design-schema';
import {
  PROPERTY_GROUPS,
  findElementParent,
  type ElementAlignment,
  type ElementPatch,
  type ElementPreview,
} from '@design-ai/editor-core';
import {
  AlignHorizontalJustifyCenter,
  AlignHorizontalJustifyEnd,
  AlignHorizontalJustifyStart,
  AlignVerticalJustifyCenter,
  AlignVerticalJustifyEnd,
  AlignVerticalJustifyStart,
  ChevronDown,
  Circle,
  DiamondPlus,
  Download,
  Frame,
  Layers,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  Sparkles,
  Square,
  Triangle,
  Type,
  type LucideIcon,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { useId, useMemo, useState } from 'react';
import { cn } from '@/lib/utils';
import { ELEMENT_TYPE_LABELS, selectionLabel } from './element-labels';
import type { FillAssetControlProps } from './fill-control';
import {
  CONTROL_CLASS,
  INPUT_CLASS,
  SECTION_ACTION_CLASS,
  SECTION_CLASS,
  TITLE_CLASS,
} from './inspector-styles';
import { InspectorScrollArea } from './InspectorScrollArea';
import { PropertyFields } from './property-fields';

interface InspectorFieldsProps extends FillAssetControlProps {
  document: DesignDocument;
  /** Selected elements in selection order. */
  elements: readonly DesignElement[];
  onUpdate: (patch: ElementPatch) => void;
  /** Publishes uncommitted property previews to the canvas. */
  onPreviewProperties: (previews: readonly ElementPreview[]) => void;
  /** Commits the accumulated property preview as one history step. */
  onCommitProperty: () => void;
  /** Discards the property preview. */
  onCancelProperty: () => void;
  onAlign: (alignment: ElementAlignment) => void;
  onAddChild: (type: ElementType) => void;
  onDelete: () => void;
}

interface PropertiesPanelProps extends InspectorFieldsProps {
  expanded: boolean;
  onToggle: () => void;
}

type IconElement = Extract<DesignElement, { type: 'icon' }>;

const CHILD_TYPES: readonly ElementType[] = [
  'text',
  'rectangle',
  'ellipse',
  'polygon',
  'icon',
  'frame',
];

const DISABLED_ACTION_CLASS =
  'flex h-[30px] w-full cursor-not-allowed items-center justify-center gap-1.5 rounded-lg bg-[#111111] text-[12px] font-medium text-white';

const ALIGNMENT_GROUPS: ReadonlyArray<{
  label: string;
  buttons: ReadonlyArray<{
    alignment: ElementAlignment;
    label: string;
    icon: LucideIcon;
  }>;
}> = [
  {
    label: '水平对齐',
    buttons: [
      { alignment: 'left', label: '左对齐', icon: AlignHorizontalJustifyStart },
      {
        alignment: 'center',
        label: '水平居中',
        icon: AlignHorizontalJustifyCenter,
      },
      { alignment: 'right', label: '右对齐', icon: AlignHorizontalJustifyEnd },
    ],
  },
  {
    label: '垂直对齐',
    buttons: [
      { alignment: 'top', label: '顶部对齐', icon: AlignVerticalJustifyStart },
      {
        alignment: 'middle',
        label: '垂直居中',
        icon: AlignVerticalJustifyCenter,
      },
      { alignment: 'bottom', label: '底部对齐', icon: AlignVerticalJustifyEnd },
    ],
  },
];

interface TextFieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
}

function TextField({ label, value, onChange }: TextFieldProps) {
  return (
    <label className={CONTROL_CLASS}>
      <span className="shrink-0">{label}</span>
      <input
        type="text"
        aria-label={label}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className={INPUT_CLASS}
      />
    </label>
  );
}

function Section({
  title,
  testId,
  action,
  children,
  divided = true,
}: {
  title: string;
  testId?: string;
  action?: ReactNode;
  children?: ReactNode;
  divided?: boolean;
}) {
  return (
    <section
      data-testid={testId}
      className={`${SECTION_CLASS} ${divided ? '' : 'border-b-0 pb-0'}`}
    >
      <div className="flex h-[18px] items-center justify-between">
        <span className={TITLE_CLASS}>{title}</span>
        {action}
      </div>
      {children}
    </section>
  );
}

function ElementTypeIcon({ element }: { element: DesignElement }) {
  const props = { size: 14, strokeWidth: 2 } as const;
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

interface ElementFieldsProps<T extends DesignElement> {
  element: T;
  onUpdate: (patch: ElementPatch) => void;
}

function AlignmentSection({
  enabled,
  onAlign,
}: {
  enabled: boolean;
  onAlign: (alignment: ElementAlignment) => void;
}) {
  return (
    <section
      data-testid="alignment-section"
      className={cn(SECTION_CLASS, 'gap-2.5 p-3.5')}
    >
      <div className="flex h-[22px] items-center text-[13px] font-medium text-[#1C1C1F]">
        对齐
      </div>
      <div className="grid grid-cols-2 gap-3">
        {ALIGNMENT_GROUPS.map(({ label, buttons }) => (
          <div
            key={label}
            role="group"
            aria-label={label}
            className="grid h-[30px] grid-cols-3 gap-0.5 rounded-[7px] bg-[#F1F1F2] p-[3px]"
          >
            {buttons.map(({ alignment, label: buttonLabel, icon: Icon }) => (
              <button
                key={alignment}
                type="button"
                data-testid={`align-${alignment}`}
                aria-label={buttonLabel}
                title={buttonLabel}
                disabled={!enabled}
                onClick={() => onAlign(alignment)}
                className="flex min-w-0 cursor-pointer items-center justify-center rounded-md text-[#54545A] enabled:hover:bg-[#E4E4E7] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Icon size={15} aria-hidden="true" />
              </button>
            ))}
          </div>
        ))}
      </div>
    </section>
  );
}

function IconFields({ element, onUpdate }: ElementFieldsProps<IconElement>) {
  return (
    <Section title="图标" testId="icon-section">
      <TextField
        label="图标库"
        value={element.library}
        onChange={(value) => onUpdate({ library: value })}
      />
      <TextField
        label="图标名称"
        value={element.icon}
        onChange={(value) => onUpdate({ icon: value })}
      />
    </Section>
  );
}

function DisabledSections() {
  return (
    <>
      <Section
        title="效果"
        testId="effects-section"
        action={
          <button
            type="button"
            data-testid="effects-add"
            aria-label="添加效果（暂不可用）"
            title="添加效果（暂不可用）"
            disabled
            className={SECTION_ACTION_CLASS}
          >
            <Plus size={14} />
          </button>
        }
      />

      <Section title="导出" testId="export-section">
        <div className="flex gap-2">
          <label className={CONTROL_CLASS}>
            <select
              aria-label="导出倍率"
              data-testid="export-scale"
              disabled
              defaultValue="2x"
              className="w-full cursor-not-allowed bg-transparent text-[12px] text-[#171717] outline-none"
            >
              <option value="2x">2x</option>
            </select>
          </label>
          <label className={CONTROL_CLASS}>
            <select
              aria-label="导出格式"
              data-testid="export-format"
              disabled
              defaultValue="png"
              className="w-full cursor-not-allowed bg-transparent text-[12px] text-[#171717] outline-none"
            >
              <option value="png">PNG</option>
            </select>
          </label>
        </div>
        <button
          type="button"
          data-testid="export-layer"
          disabled
          className={DISABLED_ACTION_CLASS}
        >
          <Download size={14} />
          导出图层
        </button>
      </Section>
    </>
  );
}

function ElementActions({
  element,
  onAddChild,
  onDelete,
}: {
  element: DesignElement;
  onAddChild: (type: ElementType) => void;
  onDelete: () => void;
}) {
  const [open, setOpen] = useState(false);

  return (
    <div className="px-3.5 py-2.5">
      <button
        type="button"
        data-testid="element-actions"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex w-full cursor-pointer items-center justify-between text-[12px] text-[#171717]"
      >
        元素操作
        <ChevronDown size={14} className={open ? 'rotate-180' : undefined} />
      </button>
      {open ? (
        <div className="mt-2 flex flex-col gap-2">
          {element.type === 'frame' ? (
            <div className="flex flex-wrap gap-1.5">
              {CHILD_TYPES.map((type) => (
                <button
                  key={type}
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    onAddChild(type);
                  }}
                  className="cursor-pointer rounded border border-border bg-background px-2 py-1 text-[11px]"
                >
                  添加{ELEMENT_TYPE_LABELS[type]}
                </button>
              ))}
            </div>
          ) : null}
          <button
            type="button"
            className="cursor-pointer self-start rounded px-1 py-0.5 text-[12px] text-destructive hover:bg-accent"
            onClick={onDelete}
          >
            删除元素
          </button>
        </div>
      ) : null}
    </div>
  );
}

function InspectorFields({
  document,
  elements,
  onUpdate,
  onPreviewProperties,
  onCommitProperty,
  onCancelProperty,
  onAlign,
  onAddChild,
  onDelete,
  imageErrors,
  shaderErrors,
  onRetryImage,
  onRetryShader,
  onChooseImage,
}: InspectorFieldsProps) {
  const layout = useMemo(() => layoutDesignDocument(document), [document]);
  let authoredLayout: typeof layout | undefined;
  const propertyElements = elements.map((element) => {
    const layoutNode =
      findLayoutNode(layout, element.id) ??
      findLayoutNode(
        (authoredLayout ??= layoutAllDesignElements(document)),
        element.id,
      );
    const parentFrame = findElementParent(document, element.id);
    return {
      element,
      parent: parentFrame,
      computed:
        parentFrame !== null && (parentFrame.layout ?? 'horizontal') !== 'none',
      layoutX: layoutNode?.box.x ?? 0,
      layoutY: layoutNode?.box.y ?? 0,
      resolvedWidth: layoutNode?.box.width,
      resolvedHeight: layoutNode?.box.height,
    };
  });
  const element = elements.length === 1 ? elements[0] : undefined;
  const parentFrame =
    element === undefined ? null : findElementParent(document, element.id);
  const canAlign =
    parentFrame !== null && (parentFrame.layout ?? 'horizontal') === 'none';
  // Every selected element feeds the same configured property transaction.
  const propertyFieldsProps = {
    document,
    elements: propertyElements,
    onPreview: onPreviewProperties,
    onCommit: onCommitProperty,
    onCancel: onCancelProperty,
    imageErrors,
    shaderErrors,
    onRetryImage,
    onRetryShader,
    onChooseImage,
  };

  return (
    <>
      <button
        type="button"
        data-testid="create-component"
        disabled
        className="flex h-10 shrink-0 cursor-not-allowed items-start gap-1.5 border-b border-[#E8E8E8] px-3.5 pt-2 text-[12px] font-medium text-[#171717]"
      >
        <DiamondPlus size={15} strokeWidth={2} />
        创建组件
      </button>

      <button
        type="button"
        data-testid="context-row"
        disabled
        className="flex h-11 w-full shrink-0 cursor-not-allowed items-center justify-between border-b border-[#E9E9E9] px-3.5 text-[12px] font-medium text-[#171717]"
      >
        <span>Context</span>
        <ChevronDown size={14} />
      </button>

      {element === undefined ? (
        <>
          {PROPERTY_GROUPS.map((group) => (
            <PropertyFields
              key={group.id}
              {...propertyFieldsProps}
              groupId={group.id}
            />
          ))}
        </>
      ) : (
        <>
          <AlignmentSection enabled={canAlign} onAlign={onAlign} />

          {PROPERTY_GROUPS.map((group) => (
            <PropertyFields
              key={group.id}
              {...propertyFieldsProps}
              groupId={group.id}
            />
          ))}

          {element.type === 'icon' ? (
            <IconFields element={element} onUpdate={onUpdate} />
          ) : null}

          <DisabledSections />
          <ElementActions
            key={element.id}
            element={element}
            onAddChild={onAddChild}
            onDelete={onDelete}
          />
        </>
      )}
    </>
  );
}

export function PropertiesPanel({
  expanded,
  onToggle,
  ...fields
}: PropertiesPanelProps) {
  const contentId = useId();
  const { elements } = fields;
  const single = elements.length === 1 ? elements[0] : undefined;
  const label = selectionLabel(elements);
  const toggleLabel = expanded ? '折叠属性面板' : '展开属性面板';
  const ToggleIcon = expanded ? PanelRightClose : PanelRightOpen;

  return (
    <aside
      aria-label="属性面板"
      className={`pointer-events-auto absolute top-1 right-2 z-20 flex w-[var(--inspector-width)] flex-col overflow-hidden rounded-lg border border-[#ECEDEF] ${expanded ? 'bottom-2 bg-white shadow-[0_4px_18px_#00000014]' : 'bg-[#FAFAFA]'}`}
      data-testid="property-panel"
    >
      <div className="flex shrink-0 items-center justify-between gap-2 py-2 pr-2 pl-3.5">
        <div className="flex min-w-0 items-center gap-1.5 text-[#111111] [&>svg]:shrink-0">
          {single === undefined ? (
            <Layers size={14} strokeWidth={2} aria-hidden="true" />
          ) : (
            <ElementTypeIcon element={single} />
          )}
          <span className="truncate text-[13px] font-semibold" title={label}>
            {label}
          </span>
        </div>
        <button
          type="button"
          data-testid="inspector-toggle"
          aria-label={toggleLabel}
          aria-expanded={expanded}
          aria-controls={expanded ? contentId : undefined}
          title={toggleLabel}
          onClick={onToggle}
          className="flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-[#6B7280] transition-colors hover:bg-[#ECEDEF]"
        >
          <ToggleIcon size={18} strokeWidth={1.75} aria-hidden="true" />
        </button>
      </div>
      {expanded ? (
        <InspectorScrollArea id={contentId}>
          <InspectorFields {...fields} />
        </InspectorScrollArea>
      ) : null}
    </aside>
  );
}
