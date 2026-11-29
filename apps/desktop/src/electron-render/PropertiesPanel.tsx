import {
  findLayoutNode,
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
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignStartHorizontal,
  AlignStartVertical,
  ChevronDown,
  Circle,
  DiamondPlus,
  Download,
  Frame,
  Layers,
  Minus,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  Sparkles,
  Square,
  Type,
} from 'lucide-react';
import type { ChangeEvent, ReactNode } from 'react';
import { useId, useMemo, useState } from 'react';
import { ELEMENT_TYPE_LABELS, selectionLabel } from './element-labels';
import {
  CONTROL_CLASS,
  INPUT_CLASS,
  SECTION_ACTION_CLASS,
  SECTION_CLASS,
  TITLE_CLASS,
} from './inspector-styles';
import { InspectorScrollArea } from './InspectorScrollArea';
import { PropertyFields } from './property-fields';

interface InspectorFieldsProps {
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

type TextElement = Extract<DesignElement, { type: 'text' }>;
type IconElement = Extract<DesignElement, { type: 'icon' }>;
type FillLayer = NonNullable<DesignElement['fill']>[number];

const CHILD_TYPES: readonly ElementType[] = [
  'text',
  'rectangle',
  'ellipse',
  'icon',
  'frame',
];

const ICON_BUTTON_CLASS =
  'flex h-[30px] min-w-0 cursor-pointer items-center justify-center rounded-[5px] border border-[#E4E4E4] bg-[#F7F7F7] text-[#747D89] transition-colors enabled:hover:bg-[#ECECEE] disabled:cursor-not-allowed disabled:text-[#9CA3AF]';
const DISABLED_ACTION_CLASS =
  'flex h-[30px] w-full cursor-not-allowed items-center justify-center gap-1.5 rounded-lg bg-[#111111] text-[12px] font-medium text-white';

const ALIGNMENT_BUTTONS: ReadonlyArray<{
  alignment: ElementAlignment;
  label: string;
  icon: typeof AlignStartHorizontal;
}> = [
  { alignment: 'left', label: '左对齐', icon: AlignStartHorizontal },
  { alignment: 'center', label: '水平居中', icon: AlignCenterHorizontal },
  { alignment: 'right', label: '右对齐', icon: AlignEndHorizontal },
  { alignment: 'top', label: '顶部对齐', icon: AlignStartVertical },
  { alignment: 'middle', label: '垂直居中', icon: AlignCenterVertical },
  { alignment: 'bottom', label: '底部对齐', icon: AlignEndVertical },
];

function normalizeColor(value: string | undefined): string {
  return value !== undefined && /^#[0-9a-f]{6}$/i.test(value)
    ? value
    : '#000000';
}

function numeric(value: unknown, fallback = 0): number {
  return typeof value === 'number' ? value : fallback;
}

function numericOrUndefined(value: unknown): number | undefined {
  return typeof value === 'number' ? value : undefined;
}

function colorFill(layers: readonly FillLayer[] | undefined) {
  return layers?.find((layer) => layer.type === 'color');
}

function withFillColor(
  layers: readonly FillLayer[] | undefined,
  color: string,
): FillLayer[] {
  const next = [...(layers ?? [])];
  const index = next.findIndex((layer) => layer.type === 'color');
  if (index < 0) {
    next.push({ type: 'color', color });
    return next;
  }
  const current = next[index];
  next[index] =
    current?.type === 'color' && current.opacity !== undefined
      ? { type: 'color', color, opacity: current.opacity }
      : { type: 'color', color };
  return next;
}

function withFillOpacity(
  layers: readonly FillLayer[] | undefined,
  opacity: number | undefined,
): FillLayer[] {
  const next = [...(layers ?? [])];
  const index = next.findIndex((layer) => layer.type === 'color');
  if (index < 0) {
    return next;
  }
  const current = next[index];
  if (current?.type !== 'color') {
    return next;
  }
  next[index] =
    opacity === undefined
      ? { type: 'color', color: current.color }
      : { type: 'color', color: current.color, opacity };
  return next;
}

function strokeColor(element: DesignElement): string | undefined {
  return colorFill(element.stroke?.fill)?.color;
}

function withStrokeColor(
  element: DesignElement,
  color: string,
): NonNullable<DesignElement['stroke']> {
  const stroke = element.stroke;
  if (stroke === undefined) {
    return { fill: [{ type: 'color', color }] };
  }
  return { ...stroke, fill: withFillColor(stroke.fill, color) };
}

interface NumberFieldProps {
  label: string;
  prefix?: ReactNode;
  suffix?: string;
  value: number | undefined;
  min?: number;
  max?: number;
  step?: number | 'any';
  disabled?: boolean;
  onChange: (value: number | undefined) => void;
}

function NumberField({
  label,
  prefix = label,
  suffix,
  value,
  min,
  max,
  step,
  disabled = false,
  onChange,
}: NumberFieldProps) {
  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.target.value;
    if (input === '') {
      onChange(undefined);
      return;
    }
    const parsed = event.target.valueAsNumber;
    if (!Number.isFinite(parsed)) {
      return;
    }
    if (min !== undefined && parsed < min) {
      return;
    }
    if (max !== undefined && parsed > max) {
      return;
    }
    onChange(parsed);
  };

  return (
    <label className={CONTROL_CLASS}>
      {prefix === null ? null : (
        <span aria-hidden="true" className="shrink-0">
          {prefix}
        </span>
      )}
      <input
        type="number"
        aria-label={label}
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        value={value ?? ''}
        onChange={handleChange}
        className={INPUT_CLASS}
      />
      {suffix ? (
        <span aria-hidden="true" className="font-mono text-[#171717]">
          {suffix}
        </span>
      ) : null}
    </label>
  );
}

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

function ColorField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string | undefined;
  onChange: (value: string) => void;
}) {
  return (
    <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 px-2">
      <input
        type="color"
        aria-label={label}
        value={normalizeColor(value)}
        onChange={(event) => onChange(event.target.value)}
        className="size-3.5 shrink-0 cursor-pointer rounded border border-[#D5D9E0] p-0 [&::-webkit-color-swatch]:rounded-sm [&::-webkit-color-swatch]:border-0 [&::-webkit-color-swatch-wrapper]:p-0"
      />
      <span className="truncate font-mono text-[12px] text-[#171717]">
        {value ?? normalizeColor(value)}
      </span>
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
    <Section title="对齐" testId="alignment-section">
      <div className="grid grid-cols-6 gap-1.5">
        {ALIGNMENT_BUTTONS.map(({ alignment, label, icon: Icon }) => (
          <button
            key={alignment}
            type="button"
            data-testid={`align-${alignment}`}
            aria-label={label}
            title={label}
            disabled={!enabled}
            onClick={() => onAlign(alignment)}
            className={ICON_BUTTON_CLASS}
          >
            <Icon size={15} strokeWidth={2} />
          </button>
        ))}
      </div>
    </Section>
  );
}

function TextFields({ element, onUpdate }: ElementFieldsProps<TextElement>) {
  const updateStyle = (patch: Partial<TextElement['textStyle']>) => {
    onUpdate({ textStyle: { ...element.textStyle, ...patch } });
  };

  return (
    <Section title="文字" testId="text-section">
      <label className="flex flex-col gap-1 text-[11px] text-[#666666]">
        <span>文案</span>
        <textarea
          aria-label="文案"
          rows={3}
          value={element.textStyle.content}
          onChange={(event) => updateStyle({ content: event.target.value })}
          className="resize-none rounded-lg border border-[#E3E3E3] bg-[#F8F8F8] px-2 py-1.5 text-[12px] text-[#262626] outline-none"
        />
      </label>
      <div className="flex gap-2">
        <NumberField
          label="字号"
          value={numericOrUndefined(element.textStyle.fontSize)}
          min={1}
          onChange={(value) => updateStyle({ fontSize: value })}
        />
        <NumberField
          label="字重"
          value={numericOrUndefined(element.textStyle.fontWeight)}
          min={1}
          onChange={(value) => updateStyle({ fontWeight: value })}
        />
      </div>
      <label className={CONTROL_CLASS}>
        <span className="shrink-0">对齐</span>
        <select
          aria-label="文字对齐"
          value={element.textStyle.textAlign ?? 'left'}
          onChange={(event) =>
            updateStyle({
              textAlign: event.target
                .value as TextElement['textStyle']['textAlign'],
            })
          }
          className="min-w-0 flex-1 bg-transparent text-[12px] text-[#262626] outline-none"
        >
          <option value="left">左对齐</option>
          <option value="center">居中</option>
          <option value="right">右对齐</option>
          <option value="justify">两端对齐</option>
        </select>
      </label>
    </Section>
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

function PercentField({
  label,
  value,
  onChange,
  prefix,
}: {
  label: string;
  value: number | undefined;
  onChange: (value: number | undefined) => void;
  prefix?: string;
}) {
  return (
    <NumberField
      label={label}
      prefix={prefix ?? null}
      suffix={prefix === undefined ? '%' : undefined}
      value={Number(((value ?? 1) * 100).toFixed(10))}
      min={0}
      max={100}
      step="any"
      onChange={(next) => onChange(next === undefined ? undefined : next / 100)}
    />
  );
}

function PaintSection({
  title,
  testId,
  onAdd,
  onRemove,
  children,
}: {
  title: string;
  testId: string;
  onAdd: () => void;
  onRemove: () => void;
  children: ReactNode;
}) {
  return (
    <Section
      title={title}
      testId={testId}
      action={
        <button
          type="button"
          aria-label={`添加${title}`}
          data-testid={`${testId}-add`}
          disabled={children !== null}
          onClick={onAdd}
          className={SECTION_ACTION_CLASS}
        >
          <Plus size={13} />
        </button>
      }
    >
      {children === null ? null : (
        <div className="flex items-center">
          <div className="flex h-8 min-w-0 flex-1 items-stretch rounded-lg border border-[#E4E4E4] bg-[#F7F7F7] focus-within:border-ring [&>label:last-child]:h-full [&>label:last-child]:max-w-[72px] [&>label:last-child]:rounded-none [&>label:last-child]:border-0 [&>label:last-child]:border-l">
            {children}
          </div>
          <button
            type="button"
            aria-label={`移除${title}`}
            onClick={onRemove}
            className={SECTION_ACTION_CLASS}
          >
            <Minus size={13} />
          </button>
        </div>
      )}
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
}: InspectorFieldsProps) {
  const layout = useMemo(() => layoutDesignDocument(document), [document]);
  const propertyElements = elements.map((element) => {
    const layoutNode = findLayoutNode(layout, element.id);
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

          <PaintSection
            title="填充"
            testId="fill-section"
            onAdd={() =>
              onUpdate({ fill: [{ type: 'color', color: '#f3f4f6' }] })
            }
            onRemove={() => onUpdate({ fill: undefined })}
          >
            {element.fill === undefined ? null : (
              <>
                <ColorField
                  label="填充颜色"
                  value={colorFill(element.fill)?.color}
                  onChange={(value) =>
                    onUpdate({ fill: withFillColor(element.fill, value) })
                  }
                />
                <PercentField
                  label="填充透明度"
                  value={numericOrUndefined(colorFill(element.fill)?.opacity)}
                  onChange={(value) =>
                    onUpdate({ fill: withFillOpacity(element.fill, value) })
                  }
                />
              </>
            )}
          </PaintSection>

          <PaintSection
            title="描边"
            testId="stroke-section"
            onAdd={() =>
              onUpdate({
                stroke: {
                  fill: [{ type: 'color', color: '#000000' }],
                  width: 1,
                },
              })
            }
            onRemove={() => onUpdate({ stroke: undefined })}
          >
            {element.stroke === undefined ? null : (
              <>
                <ColorField
                  label="描边颜色"
                  value={strokeColor(element)}
                  onChange={(value) =>
                    onUpdate({ stroke: withStrokeColor(element, value) })
                  }
                />
                <NumberField
                  label="描边宽度"
                  prefix={null}
                  value={numeric(element.stroke.width, 1)}
                  min={0}
                  onChange={(value) =>
                    onUpdate({
                      stroke: { ...element.stroke, width: value },
                    })
                  }
                />
              </>
            )}
          </PaintSection>

          {element.type === 'text' ? (
            <TextFields element={element} onUpdate={onUpdate} />
          ) : null}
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
