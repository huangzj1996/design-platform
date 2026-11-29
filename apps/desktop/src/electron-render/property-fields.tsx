import {
  resolveVariableValue,
  type DesignDocument,
  type DesignElement,
  type DesignVariables,
  type ElementType,
} from '@design-ai/design-schema';
import {
  PROPERTY_CONFIG,
  PROPERTY_GROUPS,
  getPropertyValue,
  type ElementPatch,
  type PropertyDefinition,
  type PropertyGroupDefinition,
  type PropertyGroupId,
  type PropertyUnit,
  type PropertyValueKind,
} from '@design-ai/editor-core';
import { ChevronDown } from 'lucide-react';
import {
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react';

const SECTION_CLASS =
  'flex shrink-0 flex-col gap-1.5 border-b border-[#E9E9E9] px-3.5 py-2.5';
const TITLE_CLASS = 'text-[12px] font-medium text-[#171717]';
const CONTROL_CLASS =
  'flex h-8 min-w-0 flex-1 items-center gap-1.5 rounded-lg border border-[#E4E4E4] bg-[#F7F7F7] px-2 text-[11px] text-[#777777] focus-within:border-ring';
const INPUT_CLASS =
  'min-w-0 flex-1 appearance-none bg-transparent font-mono text-[12px] text-[#171717] outline-none [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none';
const UNIT_CLASS = 'shrink-0 font-mono text-[11px] text-[#777777]';
const DEFAULT_BADGE_CLASS =
  'shrink-0 rounded bg-[#EDEDED] px-1 text-[10px] text-[#777777]';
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

export interface PropertyRuleContext {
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
};

const propertyLabels: Readonly<Record<string, string>> = Object.fromEntries(
  PROPERTY_CONFIG.map((property) => [property.id, property.label]),
);

/** Special controls registered by id take precedence over value kinds. */
const PROPERTY_CONTROLS_BY_ID: Readonly<Record<string, 'number'>> = {
  opacity: 'number',
};

/** Default control family registered for each value kind. */
const CONTROLS_BY_VALUE_KIND: Readonly<Record<PropertyValueKind, 'number'>> = {
  string: 'number',
  number: 'number',
  boolean: 'number',
  enum: 'number',
  color: 'number',
  fill: 'number',
};

function controlKind(property: PropertyDefinition): 'number' {
  return (
    PROPERTY_CONTROLS_BY_ID[property.id] ??
    CONTROLS_BY_VALUE_KIND[property.valueKind]
  );
}

function ruleFor(property: PropertyDefinition): PropertyRule {
  return PROPERTY_RULES[property.id] ?? { defaultValue: 0 };
}

function labelFor(property: PropertyDefinition): string {
  return propertyLabels[property.id] ?? property.label;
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
  if (property.id === 'x' && context.computed) {
    return {
      value: context.layoutX,
      isDefault: false,
      disabledReason,
    };
  }
  if (property.id === 'y' && context.computed) {
    return {
      value: context.layoutY,
      isDefault: false,
      disabledReason,
    };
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
  rule: PropertyRule;
  display: ResolvedDisplay;
  /** Committed element identity; a new element drops any local draft. */
  element: DesignElement;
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
  rule,
  display,
  element,
  onPreview,
  onCommit,
  onCancel,
}: NumberPropertyControlProps) {
  const [draft, setDraftState] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);
  const draftRef = useRef<string | null>(null);
  const invalidRef = useRef(false);
  const cancelledRef = useRef(false);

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
      onPreview({ [property.path]: undefined });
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
    onPreview({ [property.path]: parsed / scale });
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
          aria-label={labelFor(property)}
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

interface PropertyControlProps {
  property: PropertyDefinition;
  context: PropertyRuleContext;
  onPreview: (patch: ElementPatch) => void;
  onCommit: () => void;
  onCancel: () => void;
}

/**
 * The registered default controls. Number is the only value kind shipped by
 * this configuration slice; other kinds reuse the same transaction wrapper.
 */
const DEFAULT_CONTROLS: Readonly<
  Record<PropertyValueKind, (props: PropertyControlProps) => ReactNode>
> = {
  string: (props) => renderNumberControl(props),
  number: (props) => renderNumberControl(props),
  boolean: (props) => renderNumberControl(props),
  enum: (props) => renderNumberControl(props),
  color: (props) => renderNumberControl(props),
  fill: (props) => renderNumberControl(props),
};

function renderNumberControl({
  property,
  context,
  onPreview,
  onCommit,
  onCancel,
}: PropertyControlProps): ReactNode {
  const rule = ruleFor(property);
  const display = resolveDisplay(property, rule, context);
  return (
    <NumberPropertyControl
      key={`${context.element.id}:${property.id}`}
      property={property}
      rule={rule}
      display={display}
      element={context.element}
      onPreview={onPreview}
      onCommit={onCommit}
      onCancel={onCancel}
    />
  );
}

function PropertyControl(props: PropertyControlProps) {
  const kind = controlKind(props.property);
  switch (kind) {
    case 'number':
      return DEFAULT_CONTROLS.number(props);
  }
}

interface PropertyGroupSectionProps {
  group: PropertyGroupDefinition;
  element: DesignElement;
  context: PropertyRuleContext;
  onPreview: (patch: ElementPatch) => void;
  onCommit: () => void;
  onCancel: () => void;
}

function sectionTestId(groupId: PropertyGroupId): string {
  return groupId === 'position' || groupId === 'appearance'
    ? `${groupId}-section`
    : `property-group-${groupId}`;
}

function PropertyGroupSection({
  group,
  element,
  context,
  onPreview,
  onCommit,
  onCancel,
}: PropertyGroupSectionProps) {
  const [collapsed, setCollapsed] = useState(false);
  const contentId = useId();
  const fields = PROPERTY_CONFIG.filter(
    (property) =>
      property.group === group.id &&
      property.nodeType.includes(element.type as ElementType),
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
              key={property.id}
              property={property}
              context={context}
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
      element={element}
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
