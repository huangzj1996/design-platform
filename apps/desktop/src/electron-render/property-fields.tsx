import {
  MAX_POLYGON_SIDES,
  MIN_POLYGON_SIDES,
  resolveVariableValue,
  type DesignDocument,
  type DesignElement,
  type DesignVariables,
} from '@design-ai/design-schema';
import {
  commonPropertiesForElements,
  DEFAULT_STROKE_COLOR,
  getPropertyValue,
  PROPERTY_GROUPS,
  propertyPatch,
  resolvePropertyPath,
  type ElementPatch,
  type ElementPreview,
  type PropertyDefinition,
  type PropertyGroupDefinition,
  type PropertyGroupId,
  type PropertyUnit,
} from '@design-ai/editor-core';
import {
  ChevronDown,
  FlipHorizontal2,
  FlipVertical2,
  RotateCw,
  RotateCwSquare,
  Settings,
} from 'lucide-react';
import {
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import {
  COLOR_SWATCH_CLASS,
  CONTROL_CLASS,
  DEFAULT_BADGE_CLASS,
  INPUT_CLASS,
  SECTION_ACTION_CLASS,
  SECTION_CLASS,
  TITLE_CLASS,
  UNIT_CLASS,
} from './inspector-styles';
import {
  FillPropertyControl,
  type FillAssetControlProps,
} from './fill-control';
import { PropertyDraftContext } from './property-drafts';

type FrameElement = Extract<DesignElement, { type: 'frame' }>;
type TextElement = Extract<DesignElement, { type: 'text' }>;
type DimensionAxis = 'width' | 'height';
type DimensionModeName = 'fixed' | 'fit_content' | 'fill_container';
type TextGrowth = NonNullable<TextElement['textStyle']['textGrowth']>;

const DISABLED_REASON_CLASS = 'text-[10px] text-[#8A8C93]';
const INVALID_REASON_CLASS = 'text-[10px] text-destructive';
const CHECKBOX_CLASS =
  'flex h-8 min-w-0 cursor-pointer items-center gap-2 rounded-lg border border-[#E4E4E4] bg-[#F7F7F7] px-2 text-[11px] text-[#555555]';

/** Display prefixes registered for special property ids. */
const PROPERTY_PREFIXES: Readonly<Record<string, string>> = {
  width: 'W',
  height: 'H',
};

/** Unit glyphs appended to the input; storage stays in document units. */
const UNIT_SUFFIXES: Readonly<Record<PropertyUnit, string>> = {
  px: 'px',
  deg: '°',
  '%': '%',
  x: '×',
};

const DIMENSION_MODES: ReadonlyArray<{
  readonly value: DimensionModeName;
  readonly label: string;
}> = [
  { value: 'fixed', label: '固定值' },
  { value: 'fit_content', label: '适应内容' },
  { value: 'fill_container', label: '填满父级' },
];

const ENUM_LABELS: Readonly<Record<string, Readonly<Record<string, string>>>> =
  {
    layout: {
      none: '自由布局',
      horizontal: '横向布局',
      vertical: '纵向布局',
    },
    justify: {
      start: '起始',
      center: '居中',
      end: '末端',
      space_between: '两端分布',
      space_around: '环绕分布',
    },
    align: {
      start: '起始',
      center: '居中',
      end: '末端',
      stretch: '拉伸',
    },
    strokeAlignment: { inner: '内侧', center: '居中', outer: '外侧' },
    strokeStyle: { solid: '实线', dashed: '虚线', dotted: '点线' },
    textAlign: {
      left: '左对齐',
      center: '居中',
      right: '右对齐',
      justify: '两端对齐',
    },
    textGrowth: {
      auto: '自适应',
      'fixed-width': '固定宽度',
      'fixed-width-height': '固定宽高',
    },
  };

const ENUM_DEFAULT_VALUES: Readonly<Record<string, string>> = {
  layout: 'horizontal',
  justify: 'start',
  align: 'start',
  strokeAlignment: 'center',
  strokeStyle: 'solid',
  textAlign: 'left',
  textGrowth: 'auto',
};

/** Document defaults shown for optional string properties. */
const STRING_DEFAULT_VALUES: Readonly<Record<string, string>> = {
  fontFamily: 'sans-serif',
};

/** Names the stored default next to the clearing option. */
function defaultEnumLabel(
  property: PropertyDefinition,
  labels: Readonly<Record<string, string>>,
): string {
  const defaultValue = ENUM_DEFAULT_VALUES[property.id];
  const label = defaultValue === undefined ? undefined : labels[defaultValue];
  return label === undefined ? '默认' : `默认（${label}）`;
}

/** The option an enum select shows for the current selection. */
function enumDisplayValue(
  property: PropertyDefinition,
  value: string | undefined,
  mixed: boolean,
): string {
  if (mixed) {
    return '';
  }
  if (value !== undefined && value !== '') {
    return value;
  }
  if (property.optional) {
    return '';
  }
  return ENUM_DEFAULT_VALUES[property.id] ?? property.enumValues?.[0] ?? '';
}

/** Rules registered by property id: defaults, ranges and disable reasons. */
interface PropertyRule {
  readonly defaultValue: number;
  /** Display multiplier; opacity stores 0–1 but shows 0–100. */
  readonly scale?: number;
  readonly min?: number;
  readonly max?: number;
  readonly step?: number | 'any';
  readonly integer?: boolean;
  readonly disabledReason?: (
    context: PropertyRuleContext,
  ) => string | undefined;
}

interface PropertyRuleContext {
  readonly element: DesignElement;
  readonly variables: Readonly<DesignVariables>;
  /** Direct frame parent, or `null` for a root element. */
  readonly parent: FrameElement | null;
  /** Whether the parent auto layout computes x and y. */
  readonly computed: boolean;
  readonly layoutX: number;
  readonly layoutY: number;
  readonly resolvedWidth: number | undefined;
  readonly resolvedHeight: number | undefined;
}

/** Identity of the current selection, used to reset per-selection drafts. */
function selectionKeyOf(contexts: readonly PropertyRuleContext[]): string {
  return contexts.map((context) => context.element.id).join('\n');
}

/** Whether a frame lays its children out itself rather than at free positions. */
function autoLayoutDirection(
  frame: FrameElement,
): 'horizontal' | 'vertical' | null {
  const layout = frame.layout ?? 'horizontal';
  return layout === 'none' ? null : layout;
}

function childrenOf(element: DesignElement): readonly DesignElement[] {
  return element.type === 'frame' ? (element.children ?? []) : [];
}

/** Why a child-arranging property has no effect on this element. */
function childLayoutDisabledReason(
  element: DesignElement,
  propertyLabel: string,
): string | undefined {
  if (element.type !== 'frame' || childrenOf(element).length === 0) {
    return `没有子节点，${propertyLabel}不起作用`;
  }
  if ((element.layout ?? 'horizontal') === 'none') {
    return `自由布局不使用${propertyLabel}`;
  }
  return undefined;
}

function gapDisabledReason(context: PropertyRuleContext): string | undefined {
  return childLayoutDisabledReason(context.element, '间距');
}

function paddingDisabledReason(element: DesignElement): string | undefined {
  return element.type !== 'frame'
    ? '该元素没有子节点，内边距不起作用'
    : undefined;
}

function alignmentDisabledReason(
  context: PropertyRuleContext,
): string | undefined {
  return childLayoutDisabledReason(context.element, '对齐');
}

const PROPERTY_RULES: Readonly<Record<string, PropertyRule>> = {
  x: {
    defaultValue: 0,
    disabledReason: (context) =>
      context.computed ? '由父级自动布局计算' : undefined,
  },
  y: {
    defaultValue: 0,
    disabledReason: (context) =>
      context.computed ? '由父级自动布局计算' : undefined,
  },
  rotation: { defaultValue: 0 },
  opacity: { defaultValue: 1, scale: 100, min: 0, max: 100, step: 'any' },
  cornerRadius: { defaultValue: 0, min: 0 },
  sides: {
    defaultValue: MIN_POLYGON_SIDES,
    min: MIN_POLYGON_SIDES,
    max: MAX_POLYGON_SIDES,
    step: 1,
    integer: true,
  },
  gap: { defaultValue: 0, min: 0, disabledReason: gapDisabledReason },
  strokeWidth: { defaultValue: 1, min: 0 },
  fontSize: { defaultValue: 16, min: 1 },
  fontWeight: { defaultValue: 400, min: 1, max: 1000, step: 1 },
  lineHeight: { defaultValue: 1.2, min: 0.01, step: 'any' },
};

type FillLayer = NonNullable<DesignElement['fill']>[number];
type ColorFillLayer = Extract<FillLayer, { type: 'color' }>;

function normalizeColor(value: string | undefined): string {
  return value !== undefined && /^#[0-9a-f]{6}(?:[0-9a-f]{2})?$/i.test(value)
    ? value.slice(0, 7)
    : DEFAULT_STROKE_COLOR;
}

/** Reads the fill layers stored at a property path of a validated element. */
function fillLayers(
  element: DesignElement,
  path: string,
): readonly FillLayer[] {
  const value = getPropertyValue(element, path);
  return Array.isArray(value) ? (value as readonly FillLayer[]) : [];
}

function colorFill(
  layers: readonly FillLayer[] | undefined,
): ColorFillLayer | undefined {
  return layers?.find(
    (layer): layer is ColorFillLayer => layer.type === 'color',
  );
}

/** Resolved color of the first color layer, if the list declares one. */
function resolvedColor(
  layers: readonly FillLayer[],
  variables: Readonly<DesignVariables>,
): string | undefined {
  const layer = colorFill(layers);
  if (layer === undefined) {
    return undefined;
  }
  const resolved = resolveVariableValue(layer.color, variables);
  return typeof resolved === 'string' ? resolved : undefined;
}

/** Replaces the first color layer while preserving the other layers. */
function withColorLayer(
  layers: readonly FillLayer[],
  color: string,
): FillLayer[] {
  const next = [...layers];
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

function ruleFor(property: PropertyDefinition): PropertyRule {
  return PROPERTY_RULES[property.id] ?? { defaultValue: 0 };
}

/** Rounds floating-point display artifacts such as 0.8 * 100. */
function displayNumber(value: number): string {
  return String(Number(value.toFixed(10)));
}

function resolvedNumber(
  value: unknown,
  variables: Readonly<DesignVariables>,
): number | undefined {
  const resolved = resolveVariableValue(value, variables);
  return typeof resolved === 'number' ? resolved : undefined;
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

/** Whether text content, rather than the declared value, owns this axis. */
function dimensionContentDriven(
  element: DesignElement,
  axis: DimensionAxis,
): boolean {
  return textDimensionDisabledReason(element, axis) !== undefined;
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
  if (parent !== null) {
    const direction = autoLayoutDirection(parent);
    if (
      direction !== null &&
      axis === (direction === 'horizontal' ? 'height' : 'width') &&
      (parent.alignItems ?? 'start') === 'stretch'
    ) {
      return 'fill_container';
    }
  }
  if (element.type === 'frame' && (element.layout ?? 'horizontal') !== 'none') {
    return 'fit_content';
  }
  return 'fixed';
}

function dimensionDisabledReason(
  context: PropertyRuleContext,
  axis: DimensionAxis,
  mode: DimensionModeName,
): string | undefined {
  const growthReason = textDimensionDisabledReason(context.element, axis);
  if (growthReason !== undefined) {
    return growthReason;
  }
  const parent = context.parent;
  if (mode !== 'fill_container' || parent === null) {
    return undefined;
  }
  return autoLayoutDirection(parent) !== null
    ? '由父级自动布局计算'
    : '由父级内容区计算';
}

interface ResolvedDisplay {
  readonly value: number;
  readonly isDefault: boolean;
  /** Selected elements currently hold different values for this property. */
  readonly mixed: boolean;
  readonly disabledReason: string | undefined;
}

interface ResolvedValue {
  readonly value: number;
  readonly isDefault: boolean;
}

function resolveValue(
  property: PropertyDefinition,
  rule: PropertyRule,
  context: PropertyRuleContext,
): ResolvedValue {
  if (context.computed) {
    switch (property.id) {
      case 'x':
        return { value: context.layoutX, isDefault: false };
      case 'y':
        return { value: context.layoutY, isDefault: false };
    }
  }

  const path = resolvePropertyPath(property, context.element.type);
  const raw = getPropertyValue(context.element, path);
  const stored = resolvedNumber(raw, context.variables);
  const scale = rule.scale ?? 1;
  return {
    value: (stored ?? rule.defaultValue) * scale,
    isDefault: raw === undefined,
  };
}

function resolveDisplay(
  property: PropertyDefinition,
  rule: PropertyRule,
  contexts: readonly PropertyRuleContext[],
): ResolvedDisplay {
  const values = contexts.map((context) =>
    resolveValue(property, rule, context),
  );
  const first = values[0];
  const disabledReason = contexts
    .map((context) => rule.disabledReason?.(context))
    .find((reason) => reason !== undefined);
  return {
    value: first?.value ?? rule.defaultValue,
    isDefault: values.every((value) => value.isDefault),
    mixed: values.some((value) => value.value !== first?.value),
    disabledReason,
  };
}

/** One preview per selected element, built from the element's own state. */
function previewsFor(
  contexts: readonly PropertyRuleContext[],
  patchFor: (context: PropertyRuleContext, index: number) => ElementPatch,
): ElementPreview[] {
  return contexts.map((context, index) => ({
    elementId: context.element.id,
    patch: patchFor(context, index),
  }));
}

/** A preview of one stored value for every selected element. */
function propertyPreviews(
  property: PropertyDefinition,
  contexts: readonly PropertyRuleContext[],
  value: unknown,
): ElementPreview[] {
  return previewsFor(contexts, (context) =>
    propertyPatch(resolvePropertyPath(property, context.element.type), value),
  );
}

interface NumberDraftOptions {
  label: string;
  testId: string;
  /** `undefined` displays an empty input, used for mixed values. */
  value: number | undefined;
  min?: number;
  max?: number;
  step?: number | 'any';
  integer?: boolean;
  disabled?: boolean;
  /** Shown while the selected elements hold different values. */
  placeholder?: string;
  /** Resets the local draft whenever this identity changes. */
  observedKey: unknown;
  /** Resets the draft after a committed edit, such as Ctrl+S or undo. */
  committedKey: unknown;
  onPreviewValue: (value: number | undefined) => void;
  onCommit: () => void;
  onCancel: () => void;
}

/**
 * Numeric editor shared by the config-driven controls. Valid keystrokes
 * preview immediately, Enter or blur commits exactly one edit, and Escape
 * restores the committed value.
 */
function useNumberDraft({
  label,
  testId,
  value,
  min,
  max,
  step,
  integer = false,
  disabled = false,
  placeholder,
  observedKey,
  committedKey,
  onPreviewValue,
  onCommit,
  onCancel,
}: NumberDraftOptions) {
  const [draft, setDraftState] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);
  const draftRef = useRef<string | null>(null);
  const invalidRef = useRef(false);
  const cancelledRef = useRef(false);
  const draftRegistry = useContext(PropertyDraftContext);

  // Switching tabs or selecting different elements must not carry the
  // previous selection's draft into the new inspector. Cleanup also stops an
  // unmounted input from protecting its invalid draft from a save.
  useEffect(() => {
    draftRef.current = null;
    invalidRef.current = false;
    cancelledRef.current = false;
    setDraftState(null);
    setInvalid(false);
    return () => {
      draftRegistry?.clear(testId);
    };
  }, [draftRegistry, observedKey, committedKey, testId]);

  const setDraft = (next: string | null) => {
    draftRef.current = next;
    setDraftState(next);
  };

  const setInvalidValue = (next: boolean) => {
    invalidRef.current = next;
    setInvalid(next);
    if (next) {
      draftRegistry?.markInvalid(testId, label);
    } else {
      draftRegistry?.clear(testId);
    }
  };

  const promptInvalid = () => {
    draftRegistry?.promptInvalid(label);
  };

  const preview = (text: string) => {
    if (text === '') {
      setInvalidValue(false);
      onPreviewValue(undefined);
      return true;
    }
    const parsed = Number(text);
    if (
      !Number.isFinite(parsed) ||
      (integer && !Number.isInteger(parsed)) ||
      (min !== undefined && parsed < min) ||
      (max !== undefined && parsed > max)
    ) {
      setInvalidValue(true);
      // An invalid value restores the committed preview immediately; a later
      // valid keystroke starts a fresh preview.
      onCancel();
      return false;
    }
    setInvalidValue(false);
    onPreviewValue(parsed);
    return true;
  };

  const cancel = () => {
    cancelledRef.current = true;
    setDraft(null);
    setInvalidValue(false);
    onCancel();
  };

  const commit = () => {
    if (draftRef.current === null) {
      return;
    }
    if (invalidRef.current) {
      // Leaving an invalid draft restores the committed value, then tells the
      // user why the edit was discarded.
      cancel();
      promptInvalid();
      return;
    }
    onCommit();
    setDraft(null);
  };

  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    const text = event.target.value;
    setDraft(text);
    preview(text);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      if (invalidRef.current) {
        promptInvalid();
        return;
      }
      commit();
      event.currentTarget.blur();
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      cancel();
      event.currentTarget.blur();
    }
  };

  const handleBlur = () => {
    if (cancelledRef.current) {
      cancelledRef.current = false;
      return;
    }
    commit();
  };

  return {
    invalid,
    inputProps: {
      type: 'number',
      'aria-label': label,
      'aria-invalid': invalid || undefined,
      'data-testid': testId,
      min,
      max,
      step,
      disabled,
      value: draft ?? (value === undefined ? '' : displayNumber(value)),
      placeholder,
      onChange: handleChange,
      onKeyDown: handleKeyDown,
      onBlur: handleBlur,
    },
  };
}

interface NumberDraftInputProps extends NumberDraftOptions {
  prefix?: ReactNode;
  suffix?: string;
  showDefault?: boolean;
}

function NumberDraftInput({
  prefix,
  suffix,
  showDefault = false,
  ...options
}: NumberDraftInputProps) {
  const { invalid, inputProps } = useNumberDraft(options);

  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label
        className={`${CONTROL_CLASS} ${options.disabled ? 'opacity-60' : ''} ${
          invalid ? 'border-destructive' : ''
        }`}
      >
        {prefix === undefined ? null : (
          <span aria-hidden="true" className="shrink-0">
            {prefix}
          </span>
        )}
        <input {...inputProps} className={INPUT_CLASS} />
        {showDefault ? (
          <span
            data-testid={`${options.testId}-default`}
            title="使用默认值"
            className={DEFAULT_BADGE_CLASS}
          >
            默认
          </span>
        ) : null}
        {suffix === undefined ? null : (
          <span aria-hidden="true" className={UNIT_CLASS}>
            {suffix}
          </span>
        )}
      </label>
      {invalid ? (
        <span
          data-testid={`${options.testId}-invalid`}
          className={INVALID_REASON_CLASS}
        >
          请输入有效数值
        </span>
      ) : null}
    </div>
  );
}

interface StringDraftInputProps {
  label: string;
  testId: string;
  value: string;
  /** Multiline drafts keep Enter for newlines and complete on Ctrl+Enter. */
  multiline?: boolean;
  placeholder?: string;
  showDefault?: boolean;
  /** Previewed when the field is emptied; `undefined` clears an optional leaf. */
  emptyValue: string | undefined;
  /** Resets the local draft whenever this identity changes. */
  observedKey: unknown;
  /** Resets the draft after a committed edit, such as Ctrl+S or undo. */
  committedKey: unknown;
  onPreviewValue: (value: string | undefined) => void;
  onCommit: () => void;
  onCancel: () => void;
}

/**
 * Text editor shared by the config-driven string controls. Every keystroke
 * previews; single-line fields complete on Enter, multiline fields complete
 * on Ctrl+Enter, and both complete on blur. Escape restores the committed
 * value and the canvas.
 */
function StringDraftInput({
  label,
  testId,
  value,
  multiline = false,
  placeholder,
  showDefault = false,
  emptyValue,
  observedKey,
  committedKey,
  onPreviewValue,
  onCommit,
  onCancel,
}: StringDraftInputProps) {
  const [draft, setDraftState] = useState<string | null>(null);
  const draftRef = useRef<string | null>(null);
  const cancelledRef = useRef(false);

  // Switching selection, committing or undoing starts from the document
  // value instead of carrying the previous draft into the new state.
  useEffect(() => {
    draftRef.current = null;
    cancelledRef.current = false;
    setDraftState(null);
  }, [observedKey, committedKey]);

  const setDraft = (next: string | null) => {
    draftRef.current = next;
    setDraftState(next);
  };

  const preview = (text: string) => {
    // Typing after a cancelled edit starts a fresh draft, even if the blur
    // that followed Escape did not fire (for example, a synthetic key event).
    cancelledRef.current = false;
    setDraft(text);
    onPreviewValue(text === '' ? emptyValue : text);
  };

  const commit = () => {
    if (draftRef.current === null) {
      return;
    }
    onCommit();
    setDraft(null);
  };

  const cancel = () => {
    cancelledRef.current = true;
    setDraft(null);
    onCancel();
  };

  const handleChange = (
    event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
  ) => {
    preview(event.target.value);
  };

  const handleKeyDown = (
    event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>,
  ) => {
    if (event.key === 'Enter') {
      if (multiline && !event.ctrlKey) {
        return;
      }
      event.preventDefault();
      commit();
      event.currentTarget.blur();
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      cancel();
      event.currentTarget.blur();
    }
  };

  const handleBlur = () => {
    if (cancelledRef.current) {
      cancelledRef.current = false;
      return;
    }
    commit();
  };

  const displayValue = draft ?? value;
  const fieldProps = {
    'aria-label': label,
    'data-testid': testId,
    value: displayValue,
    placeholder,
    onChange: handleChange,
    onKeyDown: handleKeyDown,
    onBlur: handleBlur,
  };

  if (multiline) {
    return (
      <label className="col-span-2 flex flex-col gap-1 text-[11px] text-[#666666]">
        <span>{label}</span>
        <textarea
          {...fieldProps}
          rows={3}
          className="resize-none rounded-lg border border-[#E3E3E3] bg-[#F8F8F8] px-2 py-1.5 text-[12px] text-[#262626] outline-none"
        />
      </label>
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label className={CONTROL_CLASS}>
        <span className="shrink-0">{label}</span>
        <input {...fieldProps} type="text" className={INPUT_CLASS} />
        {showDefault ? (
          <span
            data-testid={`${testId}-default`}
            title="使用默认值"
            className={DEFAULT_BADGE_CLASS}
          >
            默认
          </span>
        ) : null}
      </label>
    </div>
  );
}

interface PropertyControlProps extends FillAssetControlProps {
  property: PropertyDefinition;
  document: DesignDocument;
  contexts: readonly PropertyRuleContext[];
  onPreview: (previews: readonly ElementPreview[]) => void;
  onCommit: () => void;
  onCancel: () => void;
}

type NumberPropertyControlProps = Omit<
  PropertyControlProps,
  keyof FillAssetControlProps
>;

function numberPropertyDraftOptions(
  {
    property,
    document,
    contexts,
    onPreview,
    onCommit,
    onCancel,
  }: NumberPropertyControlProps,
  rule: PropertyRule,
  display: ResolvedDisplay,
): NumberDraftOptions {
  const scale = rule.scale ?? 1;
  return {
    label: property.label,
    testId: `property-${property.id}`,
    value: display.mixed ? undefined : display.value,
    placeholder: display.mixed ? '混合' : undefined,
    min: rule.min,
    max: rule.max,
    step: rule.step,
    integer: rule.integer,
    disabled: display.disabledReason !== undefined,
    observedKey: selectionKeyOf(contexts),
    committedKey: document,
    onPreviewValue: (value) =>
      onPreview(
        propertyPreviews(
          property,
          contexts,
          value === undefined ? undefined : value / scale,
        ),
      ),
    onCommit,
    onCancel,
  };
}

function unitSuffix(property: PropertyDefinition): string | undefined {
  return property.unit === undefined ? undefined : UNIT_SUFFIXES[property.unit];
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

/** Config-driven numeric editor for plain number properties. */
function NumberPropertyControl(props: PropertyControlProps) {
  const { property, contexts } = props;
  const rule = ruleFor(property);
  const display = resolveDisplay(property, rule, contexts);
  const options = numberPropertyDraftOptions(props, rule, display);

  return (
    <div className="flex min-w-0 flex-col gap-1">
      <NumberDraftInput
        {...options}
        prefix={PROPERTY_PREFIXES[property.id]}
        suffix={unitSuffix(property)}
        showDefault={display.isDefault && !display.mixed}
      />
      <DisabledReason
        testId={`${options.testId}-disabled-reason`}
        reason={display.disabledReason}
      />
    </div>
  );
}

interface ResolvedStringState {
  readonly context: PropertyRuleContext;
  readonly raw: unknown;
  readonly value: string | undefined;
}

/** Resolves one string-valued property for every selected element. */
function resolveStringStates(
  property: PropertyDefinition,
  contexts: readonly PropertyRuleContext[],
): ResolvedStringState[] {
  return contexts.map((context) => {
    const path = resolvePropertyPath(property, context.element.type);
    const raw = getPropertyValue(context.element, path);
    const resolved = resolveVariableValue(raw, context.variables);
    return {
      context,
      raw,
      value: typeof resolved === 'string' ? resolved : undefined,
    };
  });
}

/** Config-driven text editor for string properties such as font family. */
function StringPropertyControl({
  property,
  document,
  contexts,
  onPreview,
  onCommit,
  onCancel,
}: PropertyControlProps) {
  const states = resolveStringStates(property, contexts);
  const first = states[0];
  if (first === undefined) {
    return null;
  }
  const mixed = states.some((state) => state.value !== first.value);
  const allDefault = states.every((state) => state.raw === undefined);
  const defaultValue = STRING_DEFAULT_VALUES[property.id];
  const displayValue = mixed ? '' : (first.value ?? defaultValue ?? '');

  return (
    <StringDraftInput
      label={property.label}
      testId={`property-${property.id}`}
      value={displayValue}
      multiline={property.id === 'content'}
      placeholder={mixed ? '混合' : undefined}
      showDefault={property.optional && allDefault}
      emptyValue={property.optional ? undefined : ''}
      observedKey={selectionKeyOf(contexts)}
      committedKey={document}
      onPreviewValue={(value) =>
        onPreview(propertyPreviews(property, contexts, value))
      }
      onCommit={onCommit}
      onCancel={onCancel}
    />
  );
}

/** Rounds a resolved layout metric for a fixed text dimension declaration. */
function roundDimension(value: number | undefined): number {
  return Math.round((value ?? 0) * 100) / 100;
}

type TextGrowthChoice = TextGrowth | '';

interface TextGrowthState extends ResolvedStringState {
  readonly value: string;
  readonly width: unknown;
  readonly height: unknown;
}

/**
 * Patch for switching one text to a growth mode. Modes that own a dimension
 * record the size the text currently shows, keeping the visual result stable;
 * axes left to the content lose their declarations.
 */
function textGrowthPatch(
  state: TextGrowthState,
  next: TextGrowthChoice,
): ElementPatch {
  if (next === '' || next === 'auto') {
    return {
      textStyle: {
        textGrowth: next === '' ? undefined : next,
        width: undefined,
        height: undefined,
      },
    };
  }
  const variables = state.context.variables;
  const declaredWidth = resolvedNumber(state.width, variables);
  const declaredHeight = resolvedNumber(state.height, variables);
  const width =
    declaredWidth === undefined
      ? roundDimension(state.context.resolvedWidth)
      : state.width;
  if (next === 'fixed-width') {
    return {
      textStyle: { textGrowth: next, width, height: undefined },
    };
  }
  const height =
    declaredHeight === undefined
      ? roundDimension(state.context.resolvedHeight)
      : state.height;
  return { textStyle: { textGrowth: next, width, height } };
}

/**
 * Text growth editor. Picking a mode completes one edit and writes the
 * dimension declarations that mode requires, so the layout group immediately
 * shows the sizes the text now owns and the axes it leaves to its content.
 */
function TextGrowthPropertyControl({
  property,
  contexts,
  onPreview,
  onCommit,
}: PropertyControlProps) {
  const states: TextGrowthState[] = resolveStringStates(property, contexts).map(
    (state) => ({
      ...state,
      value: state.value ?? '',
      width: getPropertyValue(state.context.element, 'textStyle.width'),
      height: getPropertyValue(state.context.element, 'textStyle.height'),
    }),
  );
  const first = states[0];
  if (first === undefined) {
    return null;
  }
  const mixed = states.some((state) => state.value !== first.value);
  const isDefault = states.every((state) => state.raw === undefined);
  const displayValue = enumDisplayValue(property, first.value, mixed);

  const change = (next: TextGrowthChoice) => {
    onPreview(
      states.map((state) => ({
        elementId: state.context.element.id,
        patch: textGrowthPatch(state, next),
      })),
    );
    onCommit();
  };

  return (
    <EnumSelectControl
      property={property}
      value={displayValue}
      mixed={mixed}
      isDefault={isDefault}
      onChange={(next) => change(next as TextGrowthChoice)}
    />
  );
}

interface DimensionContextState {
  readonly context: PropertyRuleContext;
  readonly path: string;
  readonly stored: unknown;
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
  const declared = resolvedNumber(stored, context.variables);
  const mode = dimensionMode(context, axis, stored, declared);
  return {
    context,
    path,
    stored,
    mode,
    contentDriven: dimensionContentDriven(context.element, axis),
    disabledReason: dimensionDisabledReason(context, axis, mode),
    // A mode without a fixed value shows the size the layout resolved.
    value:
      declared ??
      (axis === 'width' ? context.resolvedWidth : context.resolvedHeight) ??
      0,
  };
}

/**
 * Fixed / fit-content / fill-parent size editor for every selected element.
 * The mode selector completes immediately; the fixed value previews while
 * typing and commits on Enter or blur.
 */
function DimensionPropertyControl({
  property,
  document,
  contexts,
  onPreview,
  onCommit,
  onCancel,
}: PropertyControlProps) {
  const axis: DimensionAxis = property.id === 'height' ? 'height' : 'width';
  const states = contexts.map((context) =>
    dimensionContextState(context, property, axis),
  );
  const first = states[0];
  if (first === undefined) {
    return null;
  }
  const mixedMode = states.some((state) => state.mode !== first.mode);
  const mixedValue = states.some((state) => state.value !== first.value);
  const contentDriven = states.some((state) => state.contentDriven);
  const disabledReason = states
    .map((state) => state.disabledReason)
    .find((reason) => reason !== undefined);
  const allDefault = states.every((state) => state.stored === undefined);

  /** Builds one preview per element from that element's own path and value. */
  const previewStates = (
    patchFor: (state: DimensionContextState) => ElementPatch,
  ) =>
    onPreview(
      states.map((state) => ({
        elementId: state.context.element.id,
        patch: patchFor(state),
      })),
    );

  const changeMode = (next: DimensionModeName) => {
    previewStates((state) =>
      propertyPatch(state.path, next === 'fixed' ? state.value : next),
    );
    onCommit();
  };

  return (
    <div
      className="flex min-w-0 flex-col gap-1"
      data-testid={`property-${property.id}-field`}
    >
      <label
        className={`${CONTROL_CLASS} ${contentDriven ? 'opacity-60' : ''}`}
      >
        <select
          aria-label={`${property.label}模式`}
          data-testid={`property-${property.id}-mode`}
          value={mixedMode ? '' : first.mode}
          disabled={contentDriven}
          onChange={(event) =>
            changeMode(event.target.value as DimensionModeName)
          }
          className="min-w-0 flex-1 appearance-none bg-transparent text-[11px] text-[#333333] outline-none"
        >
          {mixedMode ? <option value="">混合</option> : null}
          {DIMENSION_MODES.map((option) => (
            <option
              key={option.value}
              value={option.value}
              data-testid={`property-${property.id}-mode-${option.value}`}
            >
              {option.label}
            </option>
          ))}
        </select>
      </label>
      <NumberDraftInput
        label={property.label}
        testId={`property-${property.id}`}
        prefix={PROPERTY_PREFIXES[property.id]}
        suffix={unitSuffix(property)}
        value={mixedMode || mixedValue ? undefined : first.value}
        placeholder={mixedMode || mixedValue ? '混合' : undefined}
        min={0}
        disabled={
          disabledReason !== undefined || mixedMode || first.mode !== 'fixed'
        }
        showDefault={allDefault && !mixedMode && first.mode === 'fixed'}
        observedKey={selectionKeyOf(contexts)}
        committedKey={document}
        onPreviewValue={(next) =>
          previewStates((state) => propertyPatch(state.path, next))
        }
        onCommit={onCommit}
        onCancel={onCancel}
      />
      <DisabledReason
        testId={`property-${property.id}-disabled-reason`}
        reason={disabledReason}
      />
    </div>
  );
}

interface PaddingSide {
  readonly index: 0 | 1 | 2 | 3;
  readonly label: string;
  readonly testId: string;
}

const PADDING_SIDES: readonly PaddingSide[] = [
  { index: 0, label: '上内边距', testId: 'property-padding-top' },
  { index: 1, label: '右内边距', testId: 'property-padding-right' },
  { index: 2, label: '下内边距', testId: 'property-padding-bottom' },
  { index: 3, label: '左内边距', testId: 'property-padding-left' },
];

/** Expands the scalar, two-value and four-value padding forms to four sides. */
function paddingEntries(
  padding: unknown,
): [unknown, unknown, unknown, unknown] {
  if (Array.isArray(padding)) {
    const [top, right] = padding;
    return padding.length === 2
      ? [top, right, top, right]
      : [top, right, padding[2], padding[3]];
  }
  return [padding, padding, padding, padding];
}

interface PaddingContextState {
  readonly context: PropertyRuleContext;
  readonly path: string;
  readonly reason: string | undefined;
  readonly raw: unknown;
  readonly entries: [unknown, unknown, unknown, unknown];
  readonly sides: [number, number, number, number];
}

/**
 * Uniform padding plus optional top, right, bottom and left editors. Editing
 * one side keeps the other declared sides, and each completed input is one
 * undo step.
 */
function PaddingPropertyControl({
  property,
  document,
  contexts,
  onPreview,
  onCommit,
  onCancel,
}: PropertyControlProps) {
  const [expanded, setExpanded] = useState(false);
  const states: PaddingContextState[] = contexts.map((context) => {
    const path = resolvePropertyPath(property, context.element.type);
    const raw = getPropertyValue(context.element, path);
    const entries = paddingEntries(raw);
    return {
      context,
      path,
      reason: paddingDisabledReason(context.element),
      raw,
      entries,
      sides: entries.map(
        (entry) => resolvedNumber(entry, context.variables) ?? 0,
      ) as [number, number, number, number],
    };
  });
  const first = states[0];
  if (first === undefined) {
    return null;
  }
  const allSides = states.flatMap((state) => state.sides);
  const uniform = allSides.every((side) => side === allSides[0])
    ? allSides[0]
    : undefined;
  const internallyMixed = states.some(
    (state) => !state.sides.every((side) => side === state.sides[0]),
  );
  const disabledReason = states
    .map((state) => state.reason)
    .find((reason) => reason !== undefined);
  const allDefault = states.every((state) => state.raw === undefined);

  const previewUniform = (value: number | undefined) => {
    onPreview(
      states.map((state) => ({
        elementId: state.context.element.id,
        patch: propertyPatch(state.path, value),
      })),
    );
  };

  const previewSide = (index: 0 | 1 | 2 | 3, value: number | undefined) => {
    // Untouched sides keep their declared values, including variable refs.
    onPreview(
      states.map((state) => {
        const next: unknown[] = state.entries.map((entry) => entry ?? 0);
        next[index] = value ?? 0;
        return {
          elementId: state.context.element.id,
          patch: propertyPatch(state.path, next),
        };
      }),
    );
  };

  const sideValues = (index: 0 | 1 | 2 | 3): number | undefined => {
    const values = states.map((state) => state.sides[index]);
    const firstValue = values[0];
    return values.every((value) => value === firstValue)
      ? firstValue
      : undefined;
  };

  return (
    <div
      className="col-span-2 flex min-w-0 flex-col gap-1"
      data-testid="property-padding-field"
    >
      <div className="flex items-end gap-2">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <NumberDraftInput
            label={property.label}
            testId="property-padding"
            suffix={unitSuffix(property)}
            value={uniform}
            placeholder={
              uniform === undefined && !internallyMixed ? '混合' : undefined
            }
            min={0}
            disabled={disabledReason !== undefined}
            showDefault={allDefault}
            observedKey={selectionKeyOf(contexts)}
            committedKey={document}
            onPreviewValue={previewUniform}
            onCommit={onCommit}
            onCancel={onCancel}
          />
          {internallyMixed ? (
            <span className="text-[10px] text-[#8A8C93]">各边不一致</span>
          ) : null}
        </div>
        <button
          type="button"
          aria-label="分别设置四边内边距"
          data-testid="property-padding-sides-toggle"
          aria-expanded={expanded}
          disabled={disabledReason !== undefined}
          onClick={() => setExpanded(!expanded)}
          className={SECTION_ACTION_CLASS}
        >
          <Settings size={14} />
        </button>
      </div>
      {expanded && disabledReason === undefined ? (
        <div className="grid grid-cols-2 gap-2">
          {PADDING_SIDES.map(({ index, label, testId }) => (
            <NumberDraftInput
              key={label}
              label={label}
              testId={testId}
              suffix={unitSuffix(property)}
              value={sideValues(index)}
              placeholder={sideValues(index) === undefined ? '混合' : undefined}
              min={0}
              observedKey={selectionKeyOf(contexts)}
              committedKey={document}
              onPreviewValue={(value) => previewSide(index, value)}
              onCommit={onCommit}
              onCancel={onCancel}
            />
          ))}
        </div>
      ) : null}
      <DisabledReason
        testId="property-padding-disabled-reason"
        reason={disabledReason}
      />
    </div>
  );
}

interface EnumSelectControlProps {
  property: PropertyDefinition;
  value: string;
  /** Whether the selected elements hold different values. */
  mixed: boolean;
  isDefault: boolean;
  disabledReason?: string;
  onChange: (value: string) => void;
}

/** Shared enum markup; each control decides how a selection is committed. */
function EnumSelectControl({
  property,
  value,
  mixed,
  isDefault,
  disabledReason,
  onChange,
}: EnumSelectControlProps) {
  const labels = ENUM_LABELS[property.id] ?? {};
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label
        className={`${CONTROL_CLASS} ${disabledReason === undefined ? '' : 'opacity-60'}`}
      >
        <span className="shrink-0">{property.label}</span>
        <select
          aria-label={property.label}
          data-testid={`property-${property.id}`}
          value={value}
          disabled={disabledReason !== undefined}
          onChange={(event) => onChange(event.target.value)}
          className="min-w-0 flex-1 appearance-none bg-transparent text-[11px] text-[#333333] outline-none"
        >
          {mixed ? (
            <option value="">混合</option>
          ) : property.optional ? (
            <option value="">{defaultEnumLabel(property, labels)}</option>
          ) : null}
          {(property.enumValues ?? []).map((enumValue) => (
            <option
              key={enumValue}
              value={enumValue}
              data-testid={`property-${property.id}-${enumValue}`}
            >
              {labels[enumValue] ?? enumValue}
            </option>
          ))}
        </select>
        {isDefault ? (
          <span
            data-testid={`property-${property.id}-default`}
            title="使用默认值"
            className={DEFAULT_BADGE_CLASS}
          >
            默认
          </span>
        ) : null}
      </label>
      <DisabledReason
        testId={`property-${property.id}-disabled-reason`}
        reason={disabledReason}
      />
    </div>
  );
}

/** Selection-driven enum editor; picking a value completes one edit. */
function EnumPropertyControl({
  property,
  contexts,
  onPreview,
  onCommit,
}: PropertyControlProps) {
  const states = resolveStringStates(property, contexts).map((state) => ({
    ...state,
    value: state.value ?? '',
    disabledReason:
      property.id === 'justify' || property.id === 'align'
        ? alignmentDisabledReason(state.context)
        : undefined,
  }));
  const first = states[0];
  if (first === undefined) {
    return null;
  }
  const mixed = states.some((state) => state.value !== first.value);
  const isDefault = states.every((state) => state.raw === undefined);
  const disabledReason = states
    .map((state) => state.disabledReason)
    .find((reason) => reason !== undefined);
  const displayValue = enumDisplayValue(property, first.value, mixed);

  return (
    <EnumSelectControl
      property={property}
      value={displayValue}
      mixed={mixed}
      isDefault={isDefault}
      disabledReason={disabledReason}
      onChange={(next) => {
        onPreview(
          propertyPreviews(property, contexts, next === '' ? undefined : next),
        );
        onCommit();
      }}
    />
  );
}

/**
 * Config-driven color editor. Picking a color previews it immediately and the
 * picker's confirm or close commits the whole edit as one history step.
 */
function ColorPropertyControl({
  property,
  document,
  contexts,
  onPreview,
  onCommit,
  onCancel,
}: PropertyControlProps) {
  const [draft, setDraftState] = useState<string | null>(null);
  const draftRef = useRef<string | null>(null);
  const cancelledRef = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const commitRef = useRef<() => void>(() => {});
  const states = contexts.map((context) => {
    const path = resolvePropertyPath(property, context.element.type);
    const layers = fillLayers(context.element, path);
    return {
      context,
      path,
      layers,
      stored: resolvedColor(layers, context.variables),
    };
  });
  const first = states[0];
  const mixed =
    first !== undefined &&
    states.some((state) => state.stored !== first.stored);
  const stored = mixed ? undefined : first?.stored;
  const value = draft ?? stored ?? DEFAULT_STROKE_COLOR;
  const showDefault =
    draft === null && states.every((state) => state.stored === undefined);

  // Switching tabs, changing the selection or committing an edit starts a
  // fresh color draft.
  useEffect(() => {
    draftRef.current = null;
    cancelledRef.current = false;
    setDraftState(null);
  }, [selectionKeyOf(contexts), document]);

  const setDraft = (next: string | null) => {
    draftRef.current = next;
    setDraftState(next);
  };

  const preview = (color: string) => {
    setDraft(color);
    onPreview(
      states.map((state) => ({
        elementId: state.context.element.id,
        patch: propertyPatch(state.path, withColorLayer(state.layers, color)),
      })),
    );
  };

  const commit = () => {
    if (draftRef.current === null) {
      return;
    }
    onCommit();
    setDraft(null);
  };
  commitRef.current = commit;

  // Input events preview each colour the user picks; the native change event
  // fires when the picker closes and completes the edit.
  useEffect(() => {
    const input = inputRef.current;
    if (input === null) {
      return;
    }
    const handleNativeChange = () => {
      commitRef.current();
    };
    input.addEventListener('change', handleNativeChange);
    return () => {
      input.removeEventListener('change', handleNativeChange);
    };
  }, []);

  const cancel = () => {
    cancelledRef.current = true;
    setDraft(null);
    onCancel();
  };

  const handleInput = (event: FormEvent<HTMLInputElement>) => {
    preview(event.currentTarget.value);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      cancel();
      event.currentTarget.blur();
    }
  };

  const handleBlur = () => {
    if (cancelledRef.current) {
      cancelledRef.current = false;
      return;
    }
    commit();
  };

  if (first === undefined) {
    return null;
  }

  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label className={CONTROL_CLASS} title={property.label}>
        <input
          ref={inputRef}
          type="color"
          aria-label={property.label}
          data-testid={`property-${property.id}`}
          value={normalizeColor(value)}
          onInput={handleInput}
          onKeyDown={handleKeyDown}
          onBlur={handleBlur}
          className={COLOR_SWATCH_CLASS}
        />
        <span className="truncate font-mono text-[12px] text-[#171717]">
          {value}
        </span>
        {showDefault ? (
          <span
            data-testid={`property-${property.id}-default`}
            title="使用默认值"
            className={DEFAULT_BADGE_CLASS}
          >
            默认
          </span>
        ) : null}
      </label>
    </div>
  );
}

/** Boolean switch; toggling completes one edit and an unchecked box clears. */
function BooleanPropertyControl({
  property,
  contexts,
  onPreview,
  onCommit,
}: PropertyControlProps) {
  const states = contexts.map((context) => ({
    context,
    checked:
      resolveVariableValue(
        getPropertyValue(
          context.element,
          resolvePropertyPath(property, context.element.type),
        ),
        context.variables,
      ) === true,
  }));
  const first = states[0];
  if (first === undefined) {
    return null;
  }
  const mixed = states.some((state) => state.checked !== first.checked);
  const checked = states.every((state) => state.checked);

  const toggle = (next: boolean) => {
    onPreview(propertyPreviews(property, contexts, next ? true : undefined));
    onCommit();
  };

  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label className={CHECKBOX_CLASS}>
        <input
          type="checkbox"
          aria-label={property.label}
          data-testid={`property-${property.id}`}
          checked={checked}
          onChange={(event) => toggle(event.target.checked)}
          className="size-3.5 shrink-0 accent-[#0066FF]"
        />
        <span className="truncate">{property.label}</span>
        {mixed ? (
          <span className="shrink-0 text-[10px] text-[#8A8C93]">混合</span>
        ) : null}
      </label>
    </div>
  );
}

/**
 * Multi-layer fill editor for every selected element. Matching layer
 * structures are edited per field against each element's own stack, while
 * mismatched structures offer an explicit source element to copy from.
 */
function FillPropertyGroupControl({
  property,
  contexts,
  onPreview,
  onCommit,
  onCancel,
  imageErrors,
  shaderErrors,
  onRetryImage,
  onRetryShader,
  onChooseImage,
}: PropertyControlProps) {
  const first = contexts[0];
  if (first === undefined) {
    return null;
  }
  return (
    <FillPropertyControl
      path={resolvePropertyPath(property, first.element.type)}
      elements={contexts.map((context) => context.element)}
      variables={first.variables}
      imageErrors={imageErrors}
      shaderErrors={shaderErrors}
      onRetryImage={onRetryImage}
      onRetryShader={onRetryShader}
      onChooseImage={onChooseImage}
      onPreview={onPreview}
      onCommit={onCommit}
      onCancel={onCancel}
    />
  );
}

/** Chooses the control registered for a property's id or value kind. */
function PropertyControl(props: PropertyControlProps) {
  switch (props.property.id) {
    case 'width':
    case 'height':
      return <DimensionPropertyControl {...props} />;
    case 'padding':
      return <PaddingPropertyControl {...props} />;
    case 'textGrowth':
      return <TextGrowthPropertyControl {...props} />;
  }
  switch (props.property.valueKind) {
    case 'fill':
      return <FillPropertyGroupControl {...props} />;
    case 'number':
      return <NumberPropertyControl {...props} />;
    case 'color':
      return <ColorPropertyControl {...props} />;
    case 'enum':
      return <EnumPropertyControl {...props} />;
    case 'boolean':
      return <BooleanPropertyControl {...props} />;
    case 'string':
      return <StringPropertyControl {...props} />;
    default:
      return null;
  }
}

interface PropertyGroupSectionProps extends FillAssetControlProps {
  group: PropertyGroupDefinition;
  document: DesignDocument;
  contexts: readonly PropertyRuleContext[];
  onPreview: (previews: readonly ElementPreview[]) => void;
  onCommit: () => void;
  onCancel: () => void;
}

/** Appearance keeps the id its section used before config. */
function sectionTestId(groupId: PropertyGroupId): string {
  return groupId === 'appearance'
    ? `${groupId}-section`
    : `property-group-${groupId}`;
}

const TRANSFORM_TOOLS = [
  { label: '快捷旋转', icon: RotateCwSquare },
  { label: '水平翻转', icon: FlipHorizontal2 },
  { label: '垂直翻转', icon: FlipVertical2 },
];

function PositionTransformTools() {
  return (
    <div
      role="group"
      aria-label="变换工具"
      className="grid h-[32px] grid-cols-3 gap-[2px] rounded-[8px] bg-[#F1F1F2] p-[3px]"
    >
      {TRANSFORM_TOOLS.map(({ label, icon: Icon }) => (
        <button
          key={label}
          type="button"
          aria-label={label}
          title={`${label}（暂不可用）`}
          disabled
          className="flex min-w-0 items-center justify-center rounded-[6px] text-[#54545A] disabled:cursor-not-allowed"
        >
          <Icon size={14} aria-hidden="true" />
        </button>
      ))}
    </div>
  );
}

function PositionPropertyControl(props: NumberPropertyControlProps) {
  const { property, contexts } = props;
  const reasonId = useId();
  const rule = ruleFor(property);
  const display = resolveDisplay(property, rule, contexts);
  const options = numberPropertyDraftOptions(props, rule, display);
  const { disabled, testId } = options;
  const { invalid, inputProps } = useNumberDraft(options);
  const rotation = property.id === 'rotation';
  const unit = rotation ? '度' : '像素';

  const value =
    inputProps.value === ''
      ? inputProps.placeholder
      : `${inputProps.value}${rotation ? '°' : ''}`;

  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label
        title={rotation ? '旋转（°）' : `${property.label}（px）`}
        data-invalid={invalid || undefined}
        className="flex h-[32px] min-w-0 items-center gap-[6px] rounded-[8px] bg-[#F4F4F5] px-[9px] focus-within:ring-1 focus-within:ring-ring focus-within:ring-inset data-invalid:ring-1 data-invalid:ring-destructive data-invalid:ring-inset"
      >
        <span
          aria-hidden="true"
          className="shrink-0 text-[12px] leading-none text-[#A5A5AB]"
        >
          {rotation ? <RotateCw size={13} /> : property.label}
        </span>
        <span className="relative flex min-w-0 flex-1 items-center text-[12.5px]/[16px] text-[#1C1C1F]">
          <input
            {...inputProps}
            aria-describedby={disabled ? reasonId : undefined}
            aria-description={`单位为${unit}`}
            data-rotation={rotation || undefined}
            className="peer w-full min-w-0 appearance-none bg-transparent p-0 text-transparent outline-none placeholder:text-transparent focus:text-[#1C1C1F] focus:placeholder:text-[#A5A5AB] data-rotation:focus:field-sizing-content data-rotation:focus:w-auto [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
          />
          {rotation && inputProps.value !== '' ? (
            <span
              aria-hidden="true"
              className="hidden shrink-0 peer-focus:block"
            >
              °
            </span>
          ) : null}
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 truncate peer-focus:hidden"
          >
            {value}
          </span>
        </span>
      </label>
      {disabled ? (
        <span
          id={reasonId}
          data-testid={`${testId}-disabled-reason`}
          className="text-[11px]/[14px] text-[#54545A]"
        >
          {display.disabledReason}
        </span>
      ) : null}
      {invalid ? (
        <span
          data-testid={`${testId}-invalid`}
          className="text-[11px]/[14px] text-destructive"
        >
          请输入有效数值
        </span>
      ) : null}
    </div>
  );
}

function PositionSection({
  group,
  ...controlProps
}: Omit<NumberPropertyControlProps, 'property'> & {
  group: PropertyGroupDefinition;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const contentId = useId();
  const { contexts } = controlProps;
  const fields = commonPropertiesForElements(
    contexts.map((context) => context.element.type),
  ).filter((property) => property.group === 'position');
  const coordinates = fields.filter(({ id }) => id === 'x' || id === 'y');
  const rotation = fields.find(({ id }) => id === 'rotation');
  const selectionKey = selectionKeyOf(contexts);

  return (
    <section
      data-testid="position-section"
      data-property-group="position"
      className="position-section flex flex-col gap-[10px] p-[14px]"
    >
      <button
        type="button"
        data-testid="property-group-position-toggle"
        aria-expanded={!collapsed}
        aria-controls={collapsed ? undefined : contentId}
        onClick={() => setCollapsed(!collapsed)}
        className="flex h-[22px] cursor-pointer items-center text-left text-[13px] font-medium text-[#1C1C1F]"
      >
        {group.label}
      </button>
      {collapsed ? null : (
        <div id={contentId} className="flex flex-col gap-[10px]">
          <div className="grid grid-cols-2 gap-[8px]">
            {coordinates.map((property) => (
              <PositionPropertyControl
                key={`${selectionKey}:${property.id}`}
                {...controlProps}
                property={property}
              />
            ))}
          </div>
          {rotation === undefined ? null : (
            <div className="grid grid-cols-2 gap-[8px]">
              <PositionPropertyControl
                key={selectionKey}
                {...controlProps}
                property={rotation}
              />
              <PositionTransformTools />
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function PropertyGroupSection({
  group,
  document,
  contexts,
  onPreview,
  onCommit,
  onCancel,
  imageErrors,
  shaderErrors,
  onRetryImage,
  onRetryShader,
  onChooseImage,
}: PropertyGroupSectionProps) {
  const [collapsed, setCollapsed] = useState(false);
  const contentId = useId();
  const fields = commonPropertiesForElements(
    contexts.map((context) => context.element.type),
  ).filter((property) => property.group === group.id);
  if (fields.length === 0) {
    return null;
  }
  const selectionKey = selectionKeyOf(contexts);
  const removableStroke =
    group.id === 'shape' &&
    contexts.some((context) => context.element.stroke !== undefined);

  return (
    <section
      data-testid={sectionTestId(group.id)}
      data-property-group={group.id}
      className={SECTION_CLASS}
    >
      <button
        type="button"
        data-testid={`property-group-${group.id}-toggle`}
        aria-expanded={!collapsed}
        aria-controls={collapsed ? undefined : contentId}
        onClick={() => setCollapsed(!collapsed)}
        className="flex h-[18px] w-full cursor-pointer items-center justify-between text-left"
      >
        <span className={TITLE_CLASS}>{group.label}</span>
        <ChevronDown
          aria-hidden="true"
          size={14}
          className={
            collapsed
              ? '-rotate-90 text-[#777777] transition-transform'
              : 'text-[#777777] transition-transform'
          }
        />
      </button>
      {collapsed ? null : (
        <div id={contentId} className="grid grid-cols-2 gap-2">
          {fields.map((property) => (
            <PropertyControl
              key={`${selectionKey}:${property.id}`}
              property={property}
              document={document}
              contexts={contexts}
              onPreview={onPreview}
              onCommit={onCommit}
              onCancel={onCancel}
              imageErrors={imageErrors}
              shaderErrors={shaderErrors}
              onRetryImage={onRetryImage}
              onRetryShader={onRetryShader}
              onChooseImage={onChooseImage}
            />
          ))}
          {removableStroke ? (
            <button
              type="button"
              data-testid="stroke-remove"
              onClick={() => {
                onPreview(previewsFor(contexts, () => ({ stroke: undefined })));
                onCommit();
              }}
              className="col-span-2 cursor-pointer self-start rounded px-1 py-0.5 text-[11px] text-[#777777] hover:bg-[#ECECEE]"
            >
              移除描边
            </button>
          ) : null}
        </div>
      )}
    </section>
  );
}

/** One selected element plus the layout facts its controls need. */
export interface PropertyElementContext {
  readonly element: DesignElement;
  /** Direct frame parent, or `null` for a root element. */
  readonly parent: FrameElement | null;
  /** Whether the parent auto layout computes this element's x and y. */
  readonly computed: boolean;
  readonly layoutX: number;
  readonly layoutY: number;
  readonly resolvedWidth: number | undefined;
  readonly resolvedHeight: number | undefined;
}

export interface PropertyFieldsProps extends FillAssetControlProps {
  document: DesignDocument;
  elements: readonly PropertyElementContext[];
  groupId: PropertyGroupId;
  onPreview: (previews: readonly ElementPreview[]) => void;
  onCommit: () => void;
  onCancel: () => void;
}

/** Renders the fields of one group common to every selected element. */
export function PropertyFields({
  document,
  elements,
  groupId,
  onPreview,
  onCommit,
  onCancel,
  imageErrors,
  shaderErrors,
  onRetryImage,
  onRetryShader,
  onChooseImage,
}: PropertyFieldsProps) {
  const group = PROPERTY_GROUPS.find((candidate) => candidate.id === groupId);
  if (group === undefined || elements.length === 0) {
    return null;
  }
  const contexts: PropertyRuleContext[] = elements.map(
    ({
      element,
      parent,
      computed,
      layoutX,
      layoutY,
      resolvedWidth,
      resolvedHeight,
    }) => ({
      element,
      variables: document.variables,
      parent,
      computed,
      layoutX,
      layoutY,
      resolvedWidth,
      resolvedHeight,
    }),
  );
  if (group.id === 'position') {
    return (
      <PositionSection
        group={group}
        document={document}
        contexts={contexts}
        onPreview={onPreview}
        onCommit={onCommit}
        onCancel={onCancel}
      />
    );
  }
  return (
    <PropertyGroupSection
      group={group}
      document={document}
      contexts={contexts}
      onPreview={onPreview}
      onCommit={onCommit}
      onCancel={onCancel}
      imageErrors={imageErrors}
      shaderErrors={shaderErrors}
      onRetryImage={onRetryImage}
      onRetryShader={onRetryShader}
      onChooseImage={onChooseImage}
    />
  );
}
