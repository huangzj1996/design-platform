import {
  findLayoutNode,
  frameAlignItems,
  frameJustifyContent,
  frameLayouts,
  frameStretchAxis,
  layoutAllDesignElements,
  layoutDesignDocument,
  type DesignDocument,
  type DesignElement,
  type DesignLayout,
  type LayoutNode,
} from '@design-ai/design-schema';
import {
  commonPropertiesForElements,
  frameAlignmentCell,
  frameAlignmentProps,
  getPropertyValue,
  propertyPatch,
  resolvePropertyPath,
  updateElement,
  type ElementPreview,
  type FrameAlignmentCell,
  type PropertyDefinition,
} from '@design-ai/editor-core';
import {
  ArrowDown,
  ArrowDownFromLine,
  ArrowDownToLine,
  ArrowLeftToLine,
  ArrowRight,
  ArrowRightFromLine,
  ArrowRightToLine,
  ArrowUpToLine,
  Check,
  Grid2X2Check,
  Grid2X2Plus,
  LayoutGrid,
  LayoutTemplate,
  Minus,
  SeparatorVertical,
  SquareDashed,
} from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import {
  DISABLED_REASON_CLASS,
  INVALID_REASON_CLASS,
} from './inspector-styles';
import { cn } from './lib/utils';
import { useNumberDraft, type NumberDraftOptions } from './number-draft';
import {
  previewsFor,
  resolvedNumber,
  selectionKeyOf,
  type FrameElement,
  type PropertyRuleContext,
} from './property-context';

interface LayoutSectionProps {
  document: DesignDocument;
  contexts: readonly PropertyRuleContext[];
  onPreview: (previews: readonly ElementPreview[]) => void;
  onCommit: () => void;
  onCancel: () => void;
}

type DimensionAxis = 'width' | 'height';
type DimensionModeName = 'fixed' | 'fit_content' | 'fill_container';
type FrameLayoutMode = NonNullable<FrameElement['layout']>;
type FlexDirection = Exclude<FrameLayoutMode, 'none'>;
type FrameRuleContext = PropertyRuleContext & {
  readonly element: FrameElement;
};
type FlexFrameContext = FrameRuleContext & {
  readonly direction: FlexDirection;
};

/** Display prefixes registered for special property ids. */
const PROPERTY_PREFIXES: Readonly<Record<string, string>> = {
  width: 'W',
  height: 'H',
};

/** Whether a frame lays its children out itself rather than at free positions. */
function autoLayoutDirection(frame: FrameElement): FlexDirection | null {
  const layout = frame.layout ?? 'horizontal';
  return layout === 'none' ? null : layout;
}

function textGrowth(element: DesignElement) {
  return element.type === 'text'
    ? (element.textStyle.textGrowth ?? 'auto')
    : undefined;
}

/** Why a text growth mode owns this axis, or `undefined` when it does not. */
function textDimensionDisabledReason(
  element: DesignElement,
  axis: DimensionAxis,
): string | undefined {
  const growth = textGrowth(element);
  if (growth === 'auto') {
    return '文字自适应模式下宽高由内容决定';
  }
  if (growth === 'fixed-width' && axis === 'height') {
    return '高度由文字内容决定';
  }
  return undefined;
}

/**
 * The mode a size control shows. An omitted dimension can still be owned by
 * the layout: auto-layout stretch fills the cross axis and auto-layout frames
 * fit their content.
 */
function dimensionMode(
  context: PropertyRuleContext,
  axis: DimensionAxis,
  stored: unknown,
  declared: number | undefined,
): DimensionModeName {
  if (stored === 'fit_content' || stored === 'fill_container') {
    return stored;
  }
  if (declared !== undefined) {
    return 'fixed';
  }
  const element = context.element;
  if (element.type === 'text') {
    return 'fit_content';
  }
  const parent = context.parent;
  if (
    parent !== null &&
    frameStretchAxis(parent.layout, parent.alignItems) === axis
  ) {
    return 'fill_container';
  }
  if (element.type === 'frame' && (element.layout ?? 'horizontal') !== 'none') {
    return 'fit_content';
  }
  return 'fixed';
}

function dimensionDisabledReason(
  context: PropertyRuleContext,
  mode: DimensionModeName,
): string | undefined {
  const parent = context.parent;
  if (mode !== 'fill_container' || parent === null) {
    return undefined;
  }
  return autoLayoutDirection(parent) !== null
    ? '由父级自动布局计算'
    : '由父级内容区计算';
}

/** Explains why a field cannot be edited; renders nothing when it can. */
function DisabledReason({
  testId,
  reason,
}: {
  testId: string;
  reason: string | undefined;
}) {
  if (reason === undefined) {
    return null;
  }
  return (
    <span data-testid={testId} className={DISABLED_REASON_CLASS}>
      {reason}
    </span>
  );
}

interface DimensionContextState {
  readonly context: PropertyRuleContext;
  readonly path: string;
  readonly mode: DimensionModeName;
  readonly contentDriven: boolean;
  readonly disabledReason: string | undefined;
  readonly value: number;
}

function dimensionContextState(
  context: PropertyRuleContext,
  property: PropertyDefinition,
  axis: DimensionAxis,
): DimensionContextState {
  const path = resolvePropertyPath(property, context.element.type);
  const stored = getPropertyValue(context.element, path);
  const textReason = textDimensionDisabledReason(context.element, axis);
  const declared =
    textReason === undefined
      ? resolvedNumber(stored, context.variables)
      : undefined;
  const mode =
    textReason === undefined
      ? dimensionMode(context, axis, stored, declared)
      : 'fit_content';
  return {
    context,
    path,
    mode,
    contentDriven: textReason !== undefined,
    disabledReason: textReason ?? dimensionDisabledReason(context, mode),
    // A mode without a fixed value shows the size the layout resolved.
    value:
      declared ??
      (axis === 'width' ? context.resolvedWidth : context.resolvedHeight) ??
      0,
  };
}

function canFitContent(element: DesignElement): boolean {
  return (
    element.type === 'text' ||
    (element.type === 'frame' && autoLayoutDirection(element) !== null)
  );
}

const DIMENSION_MODE_CHOICES = [
  { mode: 'fill_container', label: '填充' },
  { mode: 'fit_content', label: '适应内容' },
] as const;

const LAYOUT_FIELD_SIZE = {
  dimension: 'h-[32px] gap-[6px] px-[9px] text-[12.5px]',
  gap: 'h-[21px] gap-[5px] px-2 text-[12px]',
  padding: 'h-[30px] gap-[5px] px-[7px] text-[12px]',
} as const;

const LAYOUT_LABEL_CLASS = 'text-[11px] leading-[13px] text-[#8C8C91]';

function LayoutNumberField({
  prefix,
  variant,
  reason,
  ...options
}: NumberDraftOptions & {
  prefix: ReactNode;
  variant: keyof typeof LAYOUT_FIELD_SIZE;
  reason?: string;
}) {
  const { invalid, inputProps } = useNumberDraft(options);
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label
        title={reason ?? `${options.label}（px）`}
        data-invalid={invalid || undefined}
        className={cn(
          'flex min-w-0 items-center rounded-lg bg-[#F4F4F5] text-[#1C1C1F] focus-within:ring-1 focus-within:ring-ring focus-within:ring-inset data-invalid:ring-1 data-invalid:ring-destructive data-invalid:ring-inset',
          LAYOUT_FIELD_SIZE[variant],
        )}
      >
        <span
          aria-hidden="true"
          className="shrink-0 text-[12px] leading-none text-[#A5A5AB]"
        >
          {prefix}
        </span>
        <input
          {...inputProps}
          className="w-full min-w-0 appearance-none bg-transparent p-0 outline-none placeholder:text-[#8C8C91] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
        />
      </label>
      {invalid && (
        <span
          data-testid={`${options.testId}-invalid`}
          className={INVALID_REASON_CLASS}
        >
          请输入有效数值
        </span>
      )}
      <DisabledReason
        testId={`${options.testId}-disabled-reason`}
        reason={reason}
      />
    </div>
  );
}

function DimensionModeCheckbox({
  label,
  fixedLabel,
  testId,
  checked,
  mixed,
  disabled,
  onChange,
}: {
  label: string;
  fixedLabel: string;
  testId: string;
  checked: boolean;
  mixed: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex min-h-[18px] min-w-0 items-center gap-[6px] text-[11px] leading-[13px] text-[#5C5C63] has-enabled:cursor-pointer has-disabled:opacity-60">
      <span className="relative flex size-[14px] shrink-0">
        <input
          ref={(input) => {
            if (input !== null) input.indeterminate = mixed;
          }}
          type="checkbox"
          data-testid={testId}
          aria-label={label}
          title={mixed ? fixedLabel : undefined}
          checked={checked || mixed}
          disabled={disabled}
          onChange={(event) => onChange(event.target.checked)}
          className="size-full appearance-none rounded-[4px] border border-[#DCDCE0] bg-white checked:border-[#3B82F6] checked:bg-[#3B82F6] indeterminate:border-[#3B82F6] indeterminate:bg-[#3B82F6] focus-visible:outline-2 focus-visible:outline-ring"
        />
        {mixed ? (
          <Minus
            aria-hidden="true"
            size={10}
            className="pointer-events-none absolute inset-0 m-auto text-white"
          />
        ) : checked ? (
          <Check
            aria-hidden="true"
            size={10}
            className="pointer-events-none absolute inset-0 m-auto text-white"
          />
        ) : null}
      </span>
      <span>{label}</span>
    </label>
  );
}

/** Width and height keep their own mode and use the current size when made fixed. */
function sizePreviews(
  states: readonly DimensionContextState[],
  valueFor: (
    state: DimensionContextState,
  ) => number | DimensionModeName | undefined,
): ElementPreview[] {
  return states.map((state) => ({
    elementId: state.context.element.id,
    patch: propertyPatch(state.path, valueFor(state)),
  }));
}

function LayoutDimensions({
  properties,
  document,
  contexts,
  onPreview,
  onCommit,
  onCancel,
}: LayoutSectionProps & {
  properties: readonly PropertyDefinition[];
}) {
  const dimensions = properties.map((property) => {
    const axis: DimensionAxis = property.id === 'height' ? 'height' : 'width';
    return {
      property,
      states: contexts.map((context) =>
        dimensionContextState(context, property, axis),
      ),
    };
  });
  const showFit =
    contexts.every(({ element }) => canFitContent(element)) ||
    dimensions.some(({ states }) =>
      states.some(({ mode }) => mode === 'fit_content'),
    );
  const modeChoices = showFit
    ? DIMENSION_MODE_CHOICES
    : DIMENSION_MODE_CHOICES.slice(0, 1);
  const observedKey = selectionKeyOf(contexts);

  return (
    <div className="flex flex-col gap-[6px]">
      <span className={LAYOUT_LABEL_CLASS}>尺寸</span>
      <div className="grid grid-cols-2 gap-2">
        {dimensions.map(({ property, states }) => {
          const first = states[0];
          if (first === undefined) return null;
          const mixed = states.some(
            ({ mode, value }) => mode !== first.mode || value !== first.value,
          );
          return (
            <LayoutNumberField
              key={property.id}
              variant="dimension"
              label={property.label}
              testId={`property-${property.id}`}
              prefix={PROPERTY_PREFIXES[property.id]}
              value={mixed ? undefined : first.value}
              placeholder={mixed ? '混合' : undefined}
              min={0}
              disabled={states.some(
                ({ mode, disabledReason }) =>
                  mode !== 'fixed' || disabledReason !== undefined,
              )}
              reason={
                states.find(
                  ({ disabledReason }) => disabledReason !== undefined,
                )?.disabledReason
              }
              observedKey={observedKey}
              committedKey={document}
              onPreviewValue={(next) =>
                onPreview(sizePreviews(states, () => next))
              }
              onCommit={onCommit}
              onCancel={onCancel}
            />
          );
        })}
      </div>
      {modeChoices.map(({ mode, label }) => (
        <div key={mode} className="grid grid-cols-2 gap-2">
          {dimensions.map(({ property, states }) => {
            const checked = states.every((state) => state.mode === mode);
            const mixed =
              !checked && states.some((state) => state.mode === mode);
            const canApply = states.every(({ context }) =>
              mode === 'fill_container'
                ? context.parent !== null
                : canFitContent(context.element),
            );
            return (
              <DimensionModeCheckbox
                key={property.id}
                label={`${label}${property.label}`}
                fixedLabel={`将选区${property.label}设为固定值`}
                testId={`property-${property.id}-mode-${mode}`}
                checked={checked}
                mixed={mixed}
                disabled={
                  states.some(({ contentDriven }) => contentDriven) ||
                  (!checked && !mixed && !canApply)
                }
                onChange={(next) => {
                  const changed = states.filter((state) =>
                    next ? state.mode !== mode : state.mode !== 'fixed',
                  );
                  onPreview(
                    sizePreviews(changed, (state) =>
                      next ? mode : state.value,
                    ),
                  );
                  onCommit();
                }}
              />
            );
          })}
        </div>
      ))}
    </div>
  );
}

const PADDING_SIDES = [
  { index: 0, label: '上内边距', id: 'top', icon: ArrowUpToLine },
  { index: 1, label: '右内边距', id: 'right', icon: ArrowRightToLine },
  { index: 2, label: '下内边距', id: 'bottom', icon: ArrowDownToLine },
  { index: 3, label: '左内边距', id: 'left', icon: ArrowLeftToLine },
] as const;

/** Expands the scalar, two-value and four-value padding forms to four sides. */
function paddingEntries(padding: unknown) {
  if (Array.isArray(padding)) {
    const [top, right] = padding;
    return padding.length === 2 ? [top, right, top, right] : padding;
  }
  return [padding, padding, padding, padding];
}

type LayoutControlProps = Omit<LayoutSectionProps, 'contexts'> & {
  contexts: readonly FrameRuleContext[];
};

function LayoutPadding({
  property,
  document,
  contexts,
  onPreview,
  onCommit,
  onCancel,
}: LayoutControlProps & { property: PropertyDefinition }) {
  const [perSide, setPerSide] = useState(true);
  const states = contexts.map((context) => {
    const entries = paddingEntries(
      framePropertyValue(context.element, property),
    );
    return {
      elementId: context.element.id,
      entries,
      values: entries.map(
        (entry) => resolvedNumber(entry, context.variables) ?? 0,
      ),
    };
  });
  const draft = {
    variant: 'padding' as const,
    min: 0,
    observedKey: selectionKeyOf(contexts),
    committedKey: document,
    onCommit,
    onCancel,
  };

  return (
    <div
      className="flex flex-col gap-[6px]"
      data-testid="property-padding-field"
    >
      <span className={LAYOUT_LABEL_CLASS}>{property.label}</span>
      <div className="flex items-start gap-2">
        {perSide ? (
          <div className="grid min-w-0 flex-1 grid-cols-2 gap-2">
            {PADDING_SIDES.map(({ index, id, label, icon: Icon }) => {
              const value = commonLayoutValue(
                states.map(({ values }) => values[index]),
              );
              return (
                <LayoutNumberField
                  {...draft}
                  key={id}
                  label={label}
                  testId={`property-padding-${id}`}
                  prefix={<Icon size={12} />}
                  value={value}
                  placeholder={value === undefined ? '混合' : undefined}
                  onPreviewValue={(next) =>
                    onPreview(
                      states.map(({ elementId, entries }) => ({
                        elementId,
                        patch: framePropertyPatch(
                          property,
                          entries.map((entry, side) =>
                            side === index ? (next ?? 0) : (entry ?? 0),
                          ),
                        ),
                      })),
                    )
                  }
                />
              );
            })}
          </div>
        ) : (
          <div className="min-w-0 flex-1">
            <LayoutNumberField
              {...draft}
              label={property.label}
              testId="property-padding"
              prefix={<SquareDashed size={12} />}
              value={commonLayoutValue(states.flatMap(({ values }) => values))}
              placeholder="混合"
              onPreviewValue={(next) =>
                onPreview(
                  previewsFor(contexts, () =>
                    framePropertyPatch(property, next),
                  ),
                )
              }
            />
          </div>
        )}
        <button
          type="button"
          aria-label="分别设置四边内边距"
          title={perSide ? '统一设置内边距' : '分别设置四边内边距'}
          data-testid="property-padding-sides-toggle"
          aria-pressed={perSide}
          onClick={() => setPerSide(!perSide)}
          className="flex size-[30px] shrink-0 cursor-pointer items-center justify-center rounded-lg border border-transparent bg-[#F4F4F5] text-[#75757C] aria-pressed:border-[#BFD6FB] aria-pressed:bg-[#EAF1FE] aria-pressed:text-[#3B82F6]"
        >
          <SquareDashed size={14} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

function commonLayoutValue<T>(values: readonly T[]): T | undefined {
  const first = values[0];
  return values.every((value) => value === first) ? first : undefined;
}

const LAYOUT_DIRECTIONS = [
  {
    value: 'none',
    label: '自由布局',
    freeIcon: Grid2X2Check,
    flexIcon: LayoutGrid,
  },
  {
    value: 'vertical',
    label: '纵向布局',
    freeIcon: ArrowDownFromLine,
    flexIcon: ArrowDown,
  },
  {
    value: 'horizontal',
    label: '横向布局',
    freeIcon: ArrowRightFromLine,
    flexIcon: ArrowRight,
  },
] as const;

type SizeCandidates = Map<string, Set<DimensionAxis>>;

function unresolvedSizePreviews(
  layout: DesignLayout,
  sizeBefore: (id: string, axis: DimensionAxis) => number | undefined,
  candidates: SizeCandidates,
): ElementPreview[] {
  const missing = new Set(layout.issues.map(({ path }) => path));
  const fallbacks: ElementPreview[] = [];
  const pending: { nodes: LayoutNode[]; prefix: string }[] = [
    { nodes: layout.roots, prefix: '$.children' },
  ];
  for (let group = pending.pop(); group !== undefined; group = pending.pop()) {
    group.nodes.forEach(({ element, children }, index) => {
      const path = `${group.prefix}[${index}]`;
      for (const axis of candidates.get(element.id) ?? []) {
        if (!missing.has(`${path}.${axis}`)) continue;
        const size = sizeBefore(element.id, axis);
        if (size !== undefined) {
          fallbacks.push({ elementId: element.id, patch: { [axis]: size } });
        }
      }
      if (children.length > 0)
        pending.push({ nodes: children, prefix: `${path}.children` });
    });
  }
  return fallbacks;
}

/**
 * A direction or alignment edit can remove the basis for a computed size.
 * Recover affected children first, so their frame can still fit its content.
 */
function preserveLayoutSizes(
  document: DesignDocument,
  contexts: readonly FrameRuleContext[],
  edits: ElementPreview[],
): ElementPreview[] {
  const fittingFrames: SizeCandidates = new Map();
  const stretchedChildren: SizeCandidates = new Map();
  const mark = (
    candidates: SizeCandidates,
    id: string,
    axis: DimensionAxis,
  ) => {
    const axes = candidates.get(id) ?? new Set<DimensionAxis>();
    axes.add(axis);
    candidates.set(id, axes);
  };
  for (const context of contexts) {
    const { element, variables } = context;
    for (const axis of ['width', 'height'] as const) {
      const stored = element[axis];
      if (
        dimensionMode(
          context,
          axis,
          stored,
          resolvedNumber(stored, variables),
        ) === 'fit_content'
      ) {
        mark(fittingFrames, element.id, axis);
      }
    }
    const stretchAxis = frameStretchAxis(element.layout, element.alignItems);
    if (stretchAxis !== undefined) {
      for (const child of element.children ?? []) {
        if (child.type !== 'text' && child[stretchAxis] === undefined) {
          mark(stretchedChildren, child.id, stretchAxis);
        }
      }
    }
  }
  if (fittingFrames.size === 0 && stretchedChildren.size === 0) return edits;

  const applyEdit = (
    draft: DesignDocument,
    { elementId, patch }: ElementPreview,
  ) => updateElement(draft, elementId, patch);
  let editedDocument = edits.reduce(applyEdit, document);
  let original: DesignLayout | undefined;
  let authored: DesignLayout | undefined;
  const sizeBefore = (id: string, axis: DimensionAxis) => {
    const node =
      findLayoutNode((original ??= layoutDesignDocument(document)), id) ??
      findLayoutNode((authored ??= layoutAllDesignElements(document)), id);
    return node?.box[axis];
  };
  const previews = [...edits];
  for (const candidates of [stretchedChildren, fittingFrames]) {
    if (candidates.size === 0) continue;
    const layout = layoutAllDesignElements(editedDocument);
    if (layout.issues.length === 0) break;
    const fallbacks = unresolvedSizePreviews(layout, sizeBefore, candidates);
    previews.push(...fallbacks);
    editedDocument = fallbacks.reduce(applyEdit, editedDocument);
  }
  return previews;
}

function framePropertyValue(frame: FrameElement, property: PropertyDefinition) {
  return getPropertyValue(frame, resolvePropertyPath(property, 'frame'));
}

function frameEnumValue<T extends string>(
  frame: FrameElement,
  property: PropertyDefinition,
  values: readonly T[],
): T | undefined {
  const value = framePropertyValue(frame, property);
  return values.find((candidate) => candidate === value);
}

function readLayoutMode(
  frame: FrameElement,
  property: PropertyDefinition,
): FrameLayoutMode {
  return frameEnumValue(frame, property, frameLayouts) ?? 'horizontal';
}

function framePropertyPatch(property: PropertyDefinition, value: unknown) {
  return propertyPatch(resolvePropertyPath(property, 'frame'), value);
}

function LayoutDirection({
  property,
  document,
  contexts,
  flex,
  onPreview,
  onCommit,
}: Pick<
  LayoutControlProps,
  'document' | 'contexts' | 'onPreview' | 'onCommit'
> & {
  property: PropertyDefinition;
  flex: boolean;
}) {
  const mode = commonLayoutValue(
    contexts.map(({ element }) => readLayoutMode(element, property)),
  );

  return (
    <div className="flex flex-col gap-1">
      <div
        role="group"
        aria-label="布局方向"
        data-testid="property-layout"
        className="grid h-[32px] grid-cols-3 gap-[3px] rounded-lg bg-[#F1F1F2] p-[3px]"
      >
        {LAYOUT_DIRECTIONS.filter(({ value }) =>
          property.enumValues?.includes(value),
        ).map(({ value, label, freeIcon, flexIcon }) => {
          const Icon = flex ? flexIcon : freeIcon;
          return (
            <button
              key={value}
              type="button"
              aria-label={label}
              title={label}
              data-testid={`property-layout-${value}`}
              aria-pressed={mode === value}
              className="flex cursor-pointer items-center justify-center rounded-[6px] border border-transparent text-[#75757C] hover:bg-white/60 aria-pressed:border-[#E7E7EA] aria-pressed:bg-white aria-pressed:text-[#1C1C1F] aria-pressed:shadow-[0_1px_2px_#00000016]"
              onClick={() => {
                const changed = contexts.filter(
                  ({ element }) => readLayoutMode(element, property) !== value,
                );
                if (changed.length === 0) return;
                const edits = previewsFor(changed, () =>
                  framePropertyPatch(property, value),
                );
                onPreview(preserveLayoutSizes(document, changed, edits));
                onCommit();
              }}
            >
              <Icon size={15} aria-hidden="true" />
            </button>
          );
        })}
      </div>
      {mode === undefined && <span className={LAYOUT_LABEL_CLASS}>混合</span>}
    </div>
  );
}

const ALIGNMENT_ROWS = [
  ['左上对齐', '上方居中', '右上对齐'],
  ['左侧居中', '居中对齐', '右侧居中'],
  ['左下对齐', '下方居中', '右下对齐'],
] as const;
const ALIGNMENT_INDICES = [0, 1, 2] as const;

const SPACING_MODES = [
  { value: 'fixed', label: '固定间距' },
  { value: 'space_between', label: '两端对齐' },
  { value: 'space_around', label: '环绕均分' },
] as const;
type SpacingMode = (typeof SPACING_MODES)[number]['value'];

function spacingMode(justify: unknown): SpacingMode {
  return justify === 'space_between' || justify === 'space_around'
    ? justify
    : 'fixed';
}

function FlexLayoutDistribution({
  gapProperty,
  alignProperty,
  justifyProperty,
  document,
  contexts,
  onPreview,
  onCommit,
  onCancel,
}: Omit<LayoutControlProps, 'contexts'> & {
  contexts: readonly FlexFrameContext[];
  gapProperty: PropertyDefinition;
  alignProperty: PropertyDefinition;
  justifyProperty: PropertyDefinition;
}) {
  const radioGroup = useId();
  const empty = contexts.some(({ element }) => !element.children?.length);
  const distribution = commonLayoutValue(
    contexts.map(({ element }) =>
      spacingMode(framePropertyValue(element, justifyProperty)),
    ),
  );
  const gap = commonLayoutValue(
    contexts.map(
      ({ element, variables }) =>
        resolvedNumber(framePropertyValue(element, gapProperty), variables) ??
        0,
    ),
  );
  const alignment = contexts.map(({ direction, element }) =>
    frameAlignmentCell(direction, {
      alignItems: frameEnumValue(element, alignProperty, [
        ...frameAlignItems,
        'stretch',
      ]),
      justifyContent: frameEnumValue(
        element,
        justifyProperty,
        frameJustifyContent,
      ),
    }),
  );
  const mixedAlignment = alignment.some(
    (cell) =>
      cell?.column !== alignment[0]?.column || cell?.row !== alignment[0]?.row,
  );
  const editAlignment = (cell: FrameAlignmentCell) => {
    const edits = previewsFor(contexts, ({ direction }) => {
      const { alignItems, justifyContent } = frameAlignmentProps(
        direction,
        cell,
      );
      return {
        ...framePropertyPatch(alignProperty, alignItems),
        ...framePropertyPatch(justifyProperty, justifyContent),
      };
    });
    onPreview(preserveLayoutSizes(document, contexts, edits));
    onCommit();
  };
  const editSpacing = (mode: SpacingMode) => {
    const changed = contexts.filter(
      ({ element }) =>
        spacingMode(framePropertyValue(element, justifyProperty)) !== mode,
    );
    onPreview(
      previewsFor(changed, () =>
        framePropertyPatch(justifyProperty, mode === 'fixed' ? 'start' : mode),
      ),
    );
    onCommit();
  };

  return (
    <div className="grid grid-cols-2 items-start gap-[10px]">
      <div className="flex min-w-0 flex-col gap-[6px]">
        <span className={LAYOUT_LABEL_CLASS}>
          {mixedAlignment ? '对齐（混合）' : '对齐'}
        </span>
        <div
          role="group"
          aria-label="子元素对齐"
          className="grid grid-cols-[repeat(3,14px)] justify-between gap-y-[7px] rounded-lg bg-[#F4F4F5] px-[11px] py-[9px]"
        >
          {ALIGNMENT_INDICES.flatMap((row) =>
            ALIGNMENT_INDICES.map((column) => {
              const label = ALIGNMENT_ROWS[row][column];
              const active = alignment.every(
                (cell) => cell?.column === column && cell.row === row,
              );
              return (
                <button
                  key={label}
                  type="button"
                  aria-label={label}
                  title={label}
                  data-testid={`property-align-${column}-${row}`}
                  aria-pressed={active}
                  disabled={empty}
                  onClick={() => editAlignment({ column, row })}
                  className="group flex size-[14px] cursor-pointer items-center justify-center rounded-[3px] enabled:hover:bg-[#E7E7EA] disabled:cursor-not-allowed"
                >
                  <span className="size-1 rounded-full bg-[#C3C3C9] group-aria-pressed:size-2 group-aria-pressed:rounded-[2px] group-aria-pressed:bg-[#3B82F6]" />
                </button>
              );
            }),
          )}
        </div>
      </div>
      <div
        role="radiogroup"
        aria-label="间距分布"
        className="flex min-w-0 flex-col gap-2"
      >
        <span className={LAYOUT_LABEL_CLASS}>
          {distribution === undefined ? '间距（混合）' : '间距'}
        </span>
        {SPACING_MODES.filter(
          ({ value }) =>
            value === 'fixed' || justifyProperty.enumValues?.includes(value),
        ).map(({ value, label }) => (
          <div key={value} className="flex items-start gap-2">
            <label
              className={cn(
                'flex min-w-0 items-center gap-2 text-[11px] leading-[13px] text-[#5C5C63] has-enabled:cursor-pointer has-disabled:opacity-60',
                value === 'fixed' ? 'h-[21px]' : 'min-h-4',
              )}
            >
              <input
                type="radio"
                name={radioGroup}
                aria-label={label}
                checked={distribution === value}
                disabled={empty}
                onChange={() => editSpacing(value)}
                className="mx-px size-[14px] shrink-0 appearance-none rounded-full border-[1.5px] border-[#D6D6DB] bg-white checked:border-[#1C1C1F] checked:bg-[#1C1C1F] checked:bg-[radial-gradient(circle,#FFFFFF_2.5px,transparent_2.5px)] focus-visible:outline-2 focus-visible:outline-ring"
              />
              {value !== 'fixed' && <span>{label}</span>}
            </label>
            {value === 'fixed' && (
              <div className="min-w-0 flex-1">
                <LayoutNumberField
                  variant="gap"
                  prefix={<SeparatorVertical size={11} />}
                  label={gapProperty.label}
                  testId="property-gap"
                  value={gap}
                  placeholder={gap === undefined ? '混合' : undefined}
                  min={0}
                  disabled={empty || distribution !== 'fixed'}
                  reason={empty ? '没有子节点，间距不起作用' : undefined}
                  observedKey={selectionKeyOf(contexts)}
                  committedKey={document}
                  onPreviewValue={(next) =>
                    onPreview(
                      previewsFor(contexts, () =>
                        framePropertyPatch(gapProperty, next),
                      ),
                    )
                  }
                  onCommit={onCommit}
                  onCancel={onCancel}
                />
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

export function LayoutSection(controlProps: LayoutSectionProps) {
  const [collapsed, setCollapsed] = useState(false);
  const contentId = useId();
  const { contexts } = controlProps;
  const frames = contexts.filter(
    (context): context is FrameRuleContext => context.element.type === 'frame',
  );
  const fields = commonPropertiesForElements(
    contexts.map(({ element }) => element.type),
  ).filter(({ group }) => group === 'layout');
  const [direction, padding, gap, justify, align] = [
    'layout',
    'padding',
    'gap',
    'justify',
    'align',
  ].map((id) => fields.find((field) => field.id === id));
  const flexFrames =
    direction === undefined
      ? []
      : frames.flatMap((context) => {
          const mode = readLayoutMode(context.element, direction);
          return mode === 'none' ? [] : [{ ...context, direction: mode }];
        });
  const allFrames = frames.length === contexts.length;
  const flex = allFrames && flexFrames.length === frames.length;
  const HeaderIcon = flex ? LayoutTemplate : Grid2X2Plus;
  const dimensions = fields.filter(
    ({ id }) => id === 'width' || id === 'height',
  );

  return (
    <section
      className="layout-section flex shrink-0 flex-col gap-[10px] border-b border-[#E9E9E9] p-[14px]"
      data-testid="property-group-layout"
      data-property-group="layout"
    >
      <div className="flex h-6 items-center justify-between">
        <button
          type="button"
          data-testid="property-group-layout-toggle"
          aria-expanded={!collapsed}
          aria-controls={collapsed ? undefined : contentId}
          onClick={() => setCollapsed(!collapsed)}
          className="h-full flex-1 cursor-pointer text-left text-[13px] leading-none font-medium text-[#1C1C1F]"
        >
          {flex ? '弹性布局' : (direction?.label ?? '布局')}
        </button>
        {allFrames && (
          <button
            type="button"
            aria-label="布局标题栏操作"
            title="布局标题栏操作（待确认）"
            disabled
            className={cn(
              'flex size-6 items-center justify-center rounded-[6px] disabled:cursor-not-allowed',
              flex ? 'bg-[#EAF1FE] text-[#3B82F6]' : 'text-[#9A9AA0]',
            )}
          >
            <HeaderIcon size={14} aria-hidden="true" />
          </button>
        )}
      </div>
      {!collapsed && (
        <div id={contentId} className="flex flex-col gap-[10px]">
          {allFrames && direction !== undefined && (
            <LayoutDirection
              {...controlProps}
              contexts={frames}
              property={direction}
              flex={flex}
            />
          )}
          {flex && gap && align && justify && (
            <FlexLayoutDistribution
              {...controlProps}
              contexts={flexFrames}
              gapProperty={gap}
              alignProperty={align}
              justifyProperty={justify}
            />
          )}
          {flex && padding && (
            <LayoutPadding
              key={selectionKeyOf(contexts)}
              {...controlProps}
              contexts={flexFrames}
              property={padding}
            />
          )}
          <LayoutDimensions {...controlProps} properties={dimensions} />
        </div>
      )}
    </section>
  );
}
