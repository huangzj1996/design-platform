import {
  resolveVariableValue,
  type DesignDocument,
  type DesignElement,
  type DesignVariables,
} from '@design-ai/design-schema';
import {
  getPropertyValue,
  PROPERTY_GROUPS,
  propertiesForElement,
  propertyPatch,
  resolvePropertyPath,
  type ElementPatch,
  type PropertyDefinition,
  type PropertyGroupDefinition,
  type PropertyGroupId,
  type PropertyUnit,
} from '@design-ai/editor-core';
import { ChevronDown, Settings } from 'lucide-react';
import {
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import {
  CONTROL_CLASS,
  INPUT_CLASS,
  SECTION_ACTION_CLASS,
  SECTION_CLASS,
  TITLE_CLASS,
} from './inspector-styles';
import { PropertyDraftContext } from './property-drafts';

type FrameElement = Extract<DesignElement, { type: 'frame' }>;
type DimensionAxis = 'width' | 'height';
type DimensionModeName = 'fixed' | 'fit_content' | 'fill_container';

const DEFAULT_BADGE_CLASS =
  'shrink-0 rounded bg-[#EDEDED] px-1 text-[10px] text-[#777777]';
const UNIT_CLASS = 'shrink-0 font-mono text-[11px] text-[#777777]';
const DISABLED_REASON_CLASS = 'text-[10px] text-[#8A8C93]';
const INVALID_REASON_CLASS = 'text-[10px] text-destructive';
const CHECKBOX_CLASS =
  'flex h-8 min-w-0 cursor-pointer items-center gap-2 rounded-lg border border-[#E4E4E4] bg-[#F7F7F7] px-2 text-[11px] text-[#555555]';

/** Display prefixes registered for special property ids. */
const PROPERTY_PREFIXES: Readonly<Record<string, string>> = {
  x: 'X',
  y: 'Y',
  rotation: 'R',
  width: 'W',
  height: 'H',
};

/** Unit glyphs appended to the input; storage stays in document units. */
const UNIT_SUFFIXES: Readonly<Record<PropertyUnit, string>> = {
  px: 'px',
  deg: '°',
  '%': '%',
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
  };

const ENUM_DEFAULT_VALUES: Readonly<Record<string, string>> = {
  layout: 'horizontal',
  justify: 'start',
  align: 'start',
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

/** Rules registered by property id: defaults, ranges and disable reasons. */
interface PropertyRule {
  readonly defaultValue: number;
  /** Display multiplier; opacity stores 0–1 but shows 0–100. */
  readonly scale?: number;
  readonly min?: number;
  readonly max?: number;
  readonly step?: number | 'any';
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
  gap: { defaultValue: 0, min: 0, disabledReason: gapDisabledReason },
};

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
  readonly disabledReason: string | undefined;
}

function resolveDisplay(
  property: PropertyDefinition,
  rule: PropertyRule,
  context: PropertyRuleContext,
  path: string,
): ResolvedDisplay {
  const disabledReason = rule.disabledReason?.(context);
  if (context.computed) {
    switch (property.id) {
      case 'x':
        return { value: context.layoutX, isDefault: false, disabledReason };
      case 'y':
        return { value: context.layoutY, isDefault: false, disabledReason };
    }
  }

  const raw = getPropertyValue(context.element, path);
  const stored = resolvedNumber(raw, context.variables);
  const scale = rule.scale ?? 1;
  return {
    value: (stored ?? rule.defaultValue) * scale,
    isDefault: raw === undefined,
    disabledReason,
  };
}

interface NumberDraftInputProps {
  label: string;
  testId: string;
  /** `undefined` displays an empty input, used for mixed values. */
  value: number | undefined;
  prefix?: ReactNode;
  suffix?: string;
  min?: number;
  max?: number;
  step?: number | 'any';
  disabled?: boolean;
  showDefault?: boolean;
  /** Resets the local draft whenever this identity changes. */
  observedKey: unknown;
  onPreviewValue: (value: number | undefined) => void;
  onCommit: () => void;
  onCancel: () => void;
}

/**
 * Numeric editor shared by the config-driven controls. Valid keystrokes
 * preview immediately, Enter or blur commits exactly one edit, and Escape
 * restores the committed value.
 */
function NumberDraftInput({
  label,
  testId,
  value,
  prefix,
  suffix,
  min,
  max,
  step,
  disabled = false,
  showDefault = false,
  observedKey,
  onPreviewValue,
  onCommit,
  onCancel,
}: NumberDraftInputProps) {
  const [draft, setDraftState] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);
  const draftRef = useRef<string | null>(null);
  const invalidRef = useRef(false);
  const cancelledRef = useRef(false);
  const draftRegistry = useContext(PropertyDraftContext);

  // Switching tabs or selecting an element with the same id must not carry
  // the previous element's draft into the new inspector. Cleanup also stops an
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
  }, [draftRegistry, observedKey, testId]);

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

  const displayValue =
    draft ?? (value === undefined ? '' : displayNumber(value));

  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label
        className={`${CONTROL_CLASS} ${disabled ? 'opacity-60' : ''} ${
          invalid ? 'border-destructive' : ''
        }`}
      >
        {prefix === undefined ? null : (
          <span aria-hidden="true" className="shrink-0">
            {prefix}
          </span>
        )}
        <input
          type="number"
          aria-label={label}
          aria-invalid={invalid || undefined}
          data-testid={testId}
          min={min}
          max={max}
          step={step}
          disabled={disabled}
          value={displayValue}
          onChange={handleChange}
          onKeyDown={handleKeyDown}
          onBlur={handleBlur}
          className={INPUT_CLASS}
        />
        {showDefault ? (
          <span
            data-testid={`${testId}-default`}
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
          data-testid={`${testId}-invalid`}
          className={INVALID_REASON_CLASS}
        >
          请输入有效数值
        </span>
      ) : null}
    </div>
  );
}

interface PropertyControlProps {
  property: PropertyDefinition;
  context: PropertyRuleContext;
  onUpdate: (patch: ElementPatch) => void;
  onPreview: (patch: ElementPatch) => void;
  onCommit: () => void;
  onCancel: () => void;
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
function NumberPropertyControl({
  property,
  context,
  onPreview,
  onCommit,
  onCancel,
}: PropertyControlProps) {
  const rule = ruleFor(property);
  const path = resolvePropertyPath(property, context.element.type);
  const display = resolveDisplay(property, rule, context, path);
  const scale = rule.scale ?? 1;

  return (
    <div className="flex min-w-0 flex-col gap-1">
      <NumberDraftInput
        label={property.label}
        testId={`property-${property.id}`}
        prefix={PROPERTY_PREFIXES[property.id]}
        suffix={unitSuffix(property)}
        value={display.value}
        min={rule.min}
        max={rule.max}
        step={rule.step}
        disabled={display.disabledReason !== undefined}
        showDefault={display.isDefault}
        observedKey={context.element}
        onPreviewValue={(value) =>
          onPreview(
            propertyPatch(
              path,
              value === undefined ? undefined : value / scale,
            ),
          )
        }
        onCommit={onCommit}
        onCancel={onCancel}
      />
      <DisabledReason
        testId={`property-${property.id}-disabled-reason`}
        reason={display.disabledReason}
      />
    </div>
  );
}

/**
 * Fixed / fit-content / fill-parent size editor. The mode selector completes
 * immediately; the fixed value previews while typing and commits on Enter or
 * blur.
 */
function DimensionPropertyControl({
  property,
  context,
  onUpdate,
  onPreview,
  onCommit,
  onCancel,
}: PropertyControlProps) {
  const axis: DimensionAxis = property.id === 'height' ? 'height' : 'width';
  const path = resolvePropertyPath(property, context.element.type);
  const stored = getPropertyValue(context.element, path);
  const declared = resolvedNumber(stored, context.variables);
  const mode = dimensionMode(context, axis, stored, declared);
  const contentDriven = dimensionContentDriven(context.element, axis);
  const disabledReason = dimensionDisabledReason(context, axis, mode);
  // A mode without a fixed value shows the size the layout resolved.
  const value =
    declared ??
    (axis === 'width' ? context.resolvedWidth : context.resolvedHeight) ??
    0;

  const changeMode = (next: DimensionModeName) => {
    onUpdate(propertyPatch(path, next === 'fixed' ? value : next));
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
          value={mode}
          disabled={contentDriven}
          onChange={(event) =>
            changeMode(event.target.value as DimensionModeName)
          }
          className="min-w-0 flex-1 appearance-none bg-transparent text-[11px] text-[#333333] outline-none"
        >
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
        value={value}
        min={0}
        disabled={disabledReason !== undefined || mode !== 'fixed'}
        showDefault={stored === undefined && mode === 'fixed'}
        observedKey={context.element}
        onPreviewValue={(next) => onPreview(propertyPatch(path, next))}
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

/**
 * Uniform padding plus optional top, right, bottom and left editors. Editing
 * one side keeps the other declared sides, and each completed input is one
 * undo step.
 */
function PaddingPropertyControl({
  property,
  context,
  onPreview,
  onCommit,
  onCancel,
}: PropertyControlProps) {
  const [expanded, setExpanded] = useState(false);
  const element = context.element;
  const path = resolvePropertyPath(property, element.type);
  const reason = paddingDisabledReason(element);
  const raw = getPropertyValue(element, path);
  const entries = paddingEntries(raw);
  const sides = entries.map(
    (entry) => resolvedNumber(entry, context.variables) ?? 0,
  );
  const uniform = sides.every((side) => side === sides[0])
    ? sides[0]
    : undefined;

  const previewUniform = (value: number | undefined) => {
    onPreview(propertyPatch(path, value));
  };

  const previewSide = (index: 0 | 1 | 2 | 3, value: number | undefined) => {
    // Untouched sides keep their declared values, including variable refs.
    const next: unknown[] = entries.map((entry) => entry ?? 0);
    next[index] = value ?? 0;
    onPreview(propertyPatch(path, next));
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
            min={0}
            disabled={reason !== undefined}
            showDefault={raw === undefined}
            observedKey={element}
            onPreviewValue={previewUniform}
            onCommit={onCommit}
            onCancel={onCancel}
          />
          {uniform === undefined && reason === undefined ? (
            <span className="text-[10px] text-[#8A8C93]">各边不一致</span>
          ) : null}
        </div>
        <button
          type="button"
          aria-label="分别设置四边内边距"
          data-testid="property-padding-sides-toggle"
          aria-expanded={expanded}
          disabled={reason !== undefined}
          onClick={() => setExpanded(!expanded)}
          className={SECTION_ACTION_CLASS}
        >
          <Settings size={14} />
        </button>
      </div>
      {expanded && reason === undefined ? (
        <div className="grid grid-cols-2 gap-2">
          {PADDING_SIDES.map(({ index, label, testId }) => (
            <NumberDraftInput
              key={label}
              label={label}
              testId={testId}
              suffix={unitSuffix(property)}
              value={sides[index]}
              min={0}
              observedKey={element}
              onPreviewValue={(value) => previewSide(index, value)}
              onCommit={onCommit}
              onCancel={onCancel}
            />
          ))}
        </div>
      ) : null}
      <DisabledReason
        testId="property-padding-disabled-reason"
        reason={reason}
      />
    </div>
  );
}

/** Selection-driven enum editor; picking a value completes one edit. */
function EnumPropertyControl({
  property,
  context,
  onUpdate,
}: PropertyControlProps) {
  const path = resolvePropertyPath(property, context.element.type);
  const raw = getPropertyValue(context.element, path);
  const disabledReason =
    property.id === 'justify' || property.id === 'align'
      ? alignmentDisabledReason(context)
      : undefined;
  const value = typeof raw === 'string' ? raw : '';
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
          onChange={(event) =>
            onUpdate(
              propertyPatch(
                path,
                event.target.value === '' ? undefined : event.target.value,
              ),
            )
          }
          className="min-w-0 flex-1 appearance-none bg-transparent text-[11px] text-[#333333] outline-none"
        >
          {property.optional ? (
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
      </label>
      <DisabledReason
        testId={`property-${property.id}-disabled-reason`}
        reason={disabledReason}
      />
    </div>
  );
}

/** Boolean switch; toggling completes one edit and an unchecked box clears. */
function BooleanPropertyControl({
  property,
  context,
  onUpdate,
}: PropertyControlProps) {
  const path = resolvePropertyPath(property, context.element.type);
  const raw = getPropertyValue(context.element, path);
  const checked = resolveVariableValue(raw, context.variables) === true;

  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label className={CHECKBOX_CLASS}>
        <input
          type="checkbox"
          aria-label={property.label}
          data-testid={`property-${property.id}`}
          checked={checked}
          onChange={(event) =>
            onUpdate(
              propertyPatch(path, event.target.checked ? true : undefined),
            )
          }
          className="size-3.5 shrink-0 accent-[#0066FF]"
        />
        <span className="truncate">{property.label}</span>
      </label>
    </div>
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
  }
  switch (props.property.valueKind) {
    case 'number':
      return <NumberPropertyControl {...props} />;
    case 'enum':
      return <EnumPropertyControl {...props} />;
    case 'boolean':
      return <BooleanPropertyControl {...props} />;
    default:
      return null;
  }
}

interface PropertyGroupSectionProps {
  group: PropertyGroupDefinition;
  context: PropertyRuleContext;
  onUpdate: (patch: ElementPatch) => void;
  onPreview: (patch: ElementPatch) => void;
  onCommit: () => void;
  onCancel: () => void;
}

/** Position and appearance keep the ids their sections used before config. */
function sectionTestId(groupId: PropertyGroupId): string {
  return groupId === 'position' || groupId === 'appearance'
    ? `${groupId}-section`
    : `property-group-${groupId}`;
}

function PropertyGroupSection({
  group,
  context,
  onUpdate,
  onPreview,
  onCommit,
  onCancel,
}: PropertyGroupSectionProps) {
  const [collapsed, setCollapsed] = useState(false);
  const contentId = useId();
  const element = context.element;
  const fields = propertiesForElement(element.type).filter(
    (property) => property.group === group.id,
  );
  if (fields.length === 0) {
    return null;
  }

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
              key={`${element.id}:${property.id}`}
              property={property}
              context={context}
              onUpdate={onUpdate}
              onPreview={onPreview}
              onCommit={onCommit}
              onCancel={onCancel}
            />
          ))}
        </div>
      )}
    </section>
  );
}

export interface PropertyFieldsProps {
  document: DesignDocument;
  element: DesignElement;
  parent: FrameElement | null;
  groupId: PropertyGroupId;
  computed: boolean;
  layoutX: number;
  layoutY: number;
  resolvedWidth: number | undefined;
  resolvedHeight: number | undefined;
  onUpdate: (patch: ElementPatch) => void;
  onPreview: (patch: ElementPatch) => void;
  onCommit: () => void;
  onCancel: () => void;
}

/** Renders one configured property group, hiding it when nothing applies. */
export function PropertyFields({
  document,
  element,
  parent,
  groupId,
  computed,
  layoutX,
  layoutY,
  resolvedWidth,
  resolvedHeight,
  onUpdate,
  onPreview,
  onCommit,
  onCancel,
}: PropertyFieldsProps) {
  const group = PROPERTY_GROUPS.find((candidate) => candidate.id === groupId);
  if (group === undefined) {
    return null;
  }
  return (
    <PropertyGroupSection
      group={group}
      context={{
        element,
        variables: document.variables,
        parent,
        computed,
        layoutX,
        layoutY,
        resolvedWidth,
        resolvedHeight,
      }}
      onUpdate={onUpdate}
      onPreview={onPreview}
      onCommit={onCommit}
      onCancel={onCancel}
    />
  );
}
