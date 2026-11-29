import {
  resolveVariableValue,
  type DesignDocument,
  type DesignElement,
  type DesignVariables,
} from '@design-ai/design-schema';
import {
  DEFAULT_STROKE_COLOR,
  getPropertyValue,
  PROPERTY_GROUPS,
  propertiesForElement,
  propertyPatch,
  type ElementPatch,
  type PropertyDefinition,
  type PropertyGroupDefinition,
  type PropertyGroupId,
  type PropertyUnit,
} from '@design-ai/editor-core';
import { ChevronDown } from 'lucide-react';
import {
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
} from 'react';
import {
  CONTROL_CLASS,
  INPUT_CLASS,
  SECTION_CLASS,
  TITLE_CLASS,
} from './inspector-styles';

const DEFAULT_BADGE_CLASS =
  'shrink-0 rounded bg-[#EDEDED] px-1 text-[10px] text-[#777777]';
const UNIT_CLASS = 'shrink-0 font-mono text-[11px] text-[#777777]';
const DISABLED_REASON_CLASS = 'text-[10px] text-[#8A8C93]';

/** Display prefixes registered for special property ids. */
const PROPERTY_PREFIXES: Readonly<Record<string, string>> = {
  x: 'X',
  y: 'Y',
  rotation: 'R',
};

/** Unit glyphs appended to the input; storage stays in document units. */
const UNIT_SUFFIXES: Readonly<Record<PropertyUnit, string>> = {
  px: 'px',
  deg: '°',
  '%': '%',
};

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
  /** Whether the parent auto layout computes this element's x and y. */
  readonly computed: boolean;
  readonly layoutX: number;
  readonly layoutY: number;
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
  strokeWidth: { defaultValue: 1, min: 0 },
};

/** Defaults shown for optional shape fields; reading never writes them. */
const ENUM_DEFAULTS: Readonly<Record<string, string>> = {
  strokeAlignment: 'center',
  strokeStyle: 'solid',
};

/** Display names for raw enum values, registered by property id. */
const ENUM_LABELS: Readonly<Record<string, Readonly<Record<string, string>>>> =
  {
    strokeAlignment: { inner: '内侧', center: '居中', outer: '外侧' },
    strokeStyle: { solid: '实线', dashed: '虚线', dotted: '点线' },
  };

type FillLayer = NonNullable<DesignElement['fill']>[number];
type ColorFillLayer = Extract<FillLayer, { type: 'color' }>;

const COLOR_SWATCH_CLASS =
  'size-3.5 shrink-0 cursor-pointer rounded border border-[#D5D9E0] p-0 [&::-webkit-color-swatch]:rounded-sm [&::-webkit-color-swatch]:border-0 [&::-webkit-color-swatch-wrapper]:p-0';

function ruleFor(property: PropertyDefinition): PropertyRule {
  return PROPERTY_RULES[property.id] ?? { defaultValue: 0 };
}

function normalizeColor(value: string | undefined): string {
  return value !== undefined && /^#[0-9a-f]{6}(?:[0-9a-f]{2})?$/i.test(value)
    ? value.slice(0, 7)
    : DEFAULT_STROKE_COLOR;
}

function colorFill(
  layers: readonly FillLayer[] | undefined,
): ColorFillLayer | undefined {
  return layers?.find(
    (layer): layer is ColorFillLayer => layer.type === 'color',
  );
}

/** Resolved color of the stroke's first color layer, if one is declared. */
function strokeColor(
  element: DesignElement,
  variables: Readonly<DesignVariables>,
): string | undefined {
  const layer = colorFill(element.stroke?.fill);
  if (layer === undefined) {
    return undefined;
  }
  const resolved = resolveVariableValue(layer.color, variables);
  return typeof resolved === 'string' ? resolved : undefined;
}

/** Replaces the stroke's first color layer while preserving other layers. */
function withStrokeColor(element: DesignElement, color: string): FillLayer[] {
  const layers = [...(element.stroke?.fill ?? [])];
  const index = layers.findIndex((layer) => layer.type === 'color');
  if (index < 0) {
    layers.push({ type: 'color', color });
    return layers;
  }
  const current = layers[index];
  layers[index] =
    current?.type === 'color' && current.opacity !== undefined
      ? { type: 'color', color, opacity: current.opacity }
      : { type: 'color', color };
  return layers;
}

/** Rounds floating-point display artifacts such as 0.8 * 100. */
function displayNumber(value: number): string {
  return String(Number(value.toFixed(10)));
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

  const raw = getPropertyValue(context.element, property.path);
  const resolved = resolveVariableValue(raw, context.variables);
  const stored = typeof resolved === 'number' ? resolved : undefined;
  const scale = rule.scale ?? 1;
  return {
    value: (stored ?? rule.defaultValue) * scale,
    isDefault: raw === undefined,
    disabledReason,
  };
}

interface NumberPropertyControlProps {
  property: PropertyDefinition;
  context: PropertyRuleContext;
  onPreview: (patch: ElementPatch) => void;
  onCommit: () => void;
  onCancel: () => void;
}

/**
 * Config-driven numeric editor. Valid keystrokes preview immediately, Enter or
 * blur commits exactly one edit, and Escape restores the committed value.
 */
function NumberPropertyControl({
  property,
  context,
  onPreview,
  onCommit,
  onCancel,
}: NumberPropertyControlProps) {
  const [draft, setDraftState] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);
  const draftRef = useRef<string | null>(null);
  const invalidRef = useRef(false);
  const cancelledRef = useRef(false);

  const rule = ruleFor(property);
  const display = resolveDisplay(property, rule, context);
  const element = context.element;

  // Switching tabs or selecting an element with the same id must not carry
  // the previous element's draft into the new inspector.
  useEffect(() => {
    draftRef.current = null;
    invalidRef.current = false;
    cancelledRef.current = false;
    setDraftState(null);
    setInvalid(false);
  }, [element]);

  const scale = rule.scale ?? 1;
  const disabled = display.disabledReason !== undefined;
  const prefix = PROPERTY_PREFIXES[property.id];
  const suffix =
    property.unit === undefined ? undefined : UNIT_SUFFIXES[property.unit];

  const setDraft = (next: string | null) => {
    draftRef.current = next;
    setDraftState(next);
  };

  const setInvalidValue = (next: boolean) => {
    invalidRef.current = next;
    setInvalid(next);
  };

  const preview = (text: string) => {
    if (text === '') {
      setInvalidValue(false);
      onPreview(propertyPatch(property.path, undefined));
      return true;
    }
    const parsed = Number(text);
    if (
      !Number.isFinite(parsed) ||
      (rule.min !== undefined && parsed < rule.min) ||
      (rule.max !== undefined && parsed > rule.max)
    ) {
      setInvalidValue(true);
      // An invalid value restores the committed preview immediately; a later
      // valid keystroke starts a fresh preview.
      onCancel();
      return false;
    }
    setInvalidValue(false);
    onPreview(propertyPatch(property.path, parsed / scale));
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
      cancel();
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
      if (!invalidRef.current) {
        commit();
        event.currentTarget.blur();
      }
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

  const value = draft ?? displayNumber(display.value);
  const showDefault = display.isDefault && draft === null && !disabled;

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
          aria-label={property.label}
          aria-invalid={invalid || undefined}
          data-testid={`property-${property.id}`}
          data-property-id={property.id}
          min={rule.min}
          max={rule.max}
          step={rule.step}
          disabled={disabled}
          value={value}
          onChange={handleChange}
          onKeyDown={handleKeyDown}
          onBlur={handleBlur}
          className={INPUT_CLASS}
        />
        {showDefault ? (
          <span
            data-testid={`property-${property.id}-default`}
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
      {display.disabledReason === undefined ? null : (
        <span
          data-testid={`property-${property.id}-disabled-reason`}
          className={DISABLED_REASON_CLASS}
        >
          {display.disabledReason}
        </span>
      )}
    </div>
  );
}

interface ColorPropertyControlProps {
  property: PropertyDefinition;
  context: PropertyRuleContext;
  onPreview: (patch: ElementPatch) => void;
  onCommit: () => void;
  onCancel: () => void;
}

/**
 * Config-driven color editor. Picking a color previews it immediately and the
 * picker's confirm or close commits the whole edit as one history step.
 */
function ColorPropertyControl({
  property,
  context,
  onPreview,
  onCommit,
  onCancel,
}: ColorPropertyControlProps) {
  const [draft, setDraftState] = useState<string | null>(null);
  const draftRef = useRef<string | null>(null);
  const cancelledRef = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const commitRef = useRef<() => void>(() => {});
  const element = context.element;

  useEffect(() => {
    draftRef.current = null;
    cancelledRef.current = false;
    setDraftState(null);
  }, [element]);

  const stored = strokeColor(element, context.variables);
  const value = draft ?? stored ?? DEFAULT_STROKE_COLOR;
  const showDefault = draft === null && stored === undefined;

  const setDraft = (next: string | null) => {
    draftRef.current = next;
    setDraftState(next);
  };

  const preview = (color: string) => {
    setDraft(color);
    onPreview(propertyPatch('stroke.fill', withStrokeColor(element, color)));
  };

  const commit = () => {
    if (draftRef.current === null) {
      return;
    }
    onCommit();
    setDraft(null);
  };
  commitRef.current = commit;

  // React reports colour input and change through the same handler, so the
  // picker's closing change is listened for natively.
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

  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    // The closing change is handled by the native listener above.
    if (event.nativeEvent.type !== 'change') {
      preview(event.target.value);
    }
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

  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label className={CONTROL_CLASS} title={property.label}>
        <input
          ref={inputRef}
          type="color"
          aria-label={property.label}
          data-testid={`property-${property.id}`}
          value={normalizeColor(value)}
          onChange={handleChange}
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

interface EnumPropertyControlProps {
  property: PropertyDefinition;
  context: PropertyRuleContext;
  onPreview: (patch: ElementPatch) => void;
  onCommit: () => void;
}

/** Config-driven enum editor; choosing an option completes the edit. */
function EnumPropertyControl({
  property,
  context,
  onPreview,
  onCommit,
}: EnumPropertyControlProps) {
  const raw = getPropertyValue(context.element, property.path);
  const resolved = resolveVariableValue(raw, context.variables);
  const stored = typeof resolved === 'string' ? resolved : undefined;
  const fallback = ENUM_DEFAULTS[property.id] ?? property.enumValues?.[0] ?? '';
  const labels = ENUM_LABELS[property.id] ?? {};
  const options = (property.enumValues ?? []).map((value) => ({
    value,
    label: labels[value] ?? value,
  }));

  const handleChange = (event: ChangeEvent<HTMLSelectElement>) => {
    const value = event.target.value;
    onPreview(propertyPatch(property.path, value === '' ? undefined : value));
    onCommit();
  };

  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label className={CONTROL_CLASS} title={property.label}>
        <select
          aria-label={property.label}
          data-testid={`property-${property.id}`}
          value={stored ?? (property.optional ? '' : fallback)}
          onChange={handleChange}
          className="min-w-0 flex-1 cursor-pointer bg-transparent text-[12px] text-[#171717] outline-none"
        >
          {property.optional ? (
            <option value="">默认（{labels[fallback] ?? fallback}）</option>
          ) : null}
          {options.map(({ value, label }) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        {raw === undefined ? (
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

interface PropertyGroupSectionProps {
  group: PropertyGroupDefinition;
  context: PropertyRuleContext;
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
  const strokePresent = group.id === 'shape' && element.stroke !== undefined;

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
          {fields.map((property) => {
            const key = `${element.id}:${property.id}`;
            switch (property.valueKind) {
              case 'color':
                return (
                  <ColorPropertyControl
                    key={key}
                    property={property}
                    context={context}
                    onPreview={onPreview}
                    onCommit={onCommit}
                    onCancel={onCancel}
                  />
                );
              case 'enum':
                return (
                  <EnumPropertyControl
                    key={key}
                    property={property}
                    context={context}
                    onPreview={onPreview}
                    onCommit={onCommit}
                  />
                );
              default:
                return (
                  <NumberPropertyControl
                    key={key}
                    property={property}
                    context={context}
                    onPreview={onPreview}
                    onCommit={onCommit}
                    onCancel={onCancel}
                  />
                );
            }
          })}
          {strokePresent ? (
            <button
              type="button"
              data-testid="stroke-remove"
              onClick={() => {
                onPreview(propertyPatch('stroke', undefined));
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

export interface PropertyFieldsProps {
  document: DesignDocument;
  element: DesignElement;
  groupId: PropertyGroupId;
  computed: boolean;
  layoutX: number;
  layoutY: number;
  onPreview: (patch: ElementPatch) => void;
  onCommit: () => void;
  onCancel: () => void;
}

/** Renders one configured property group, hiding it when nothing applies. */
export function PropertyFields({
  document,
  element,
  groupId,
  computed,
  layoutX,
  layoutY,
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
        computed,
        layoutX,
        layoutY,
      }}
      onPreview={onPreview}
      onCommit={onCommit}
      onCancel={onCancel}
    />
  );
}
