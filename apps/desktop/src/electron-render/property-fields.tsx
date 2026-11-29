import {
  resolveVariableValue,
  type DesignDocument,
  type DesignElement,
  type DesignVariables,
} from '@design-ai/design-schema';
import {
  commonPropertiesForElements,
  createPropertyPatch,
  getPropertyValue,
  PROPERTY_GROUPS,
  type ElementPreview,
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

/** Identity of the current selection, used to reset per-selection drafts. */
function selectionKeyOf(contexts: readonly PropertyRuleContext[]): string {
  return contexts.map((context) => context.element.id).join('\n');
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

function ruleFor(property: PropertyDefinition): PropertyRule {
  return PROPERTY_RULES[property.id] ?? { defaultValue: 0 };
}

/** Rounds floating-point display artifacts such as 0.8 * 100. */
function displayNumber(value: number): string {
  return String(Number(value.toFixed(10)));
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

  const raw = getPropertyValue(context.element, property.path);
  const resolved = resolveVariableValue(raw, context.variables);
  const stored = typeof resolved === 'number' ? resolved : undefined;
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

interface NumberPropertyControlProps {
  property: PropertyDefinition;
  contexts: readonly PropertyRuleContext[];
  onPreview: (previews: readonly ElementPreview[]) => void;
  onCommit: () => void;
  onCancel: () => void;
}

/**
 * Config-driven numeric editor for every selected element. Valid keystrokes
 * preview immediately, Enter or blur commits exactly one edit for the whole
 * selection, and Escape restores the committed values.
 */
function NumberPropertyControl({
  property,
  contexts,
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
  const display = resolveDisplay(property, rule, contexts);

  // Switching tabs or changing the selected elements must not carry the
  // previous selection's draft into the new inspector.
  const selectionKey = selectionKeyOf(contexts);
  useEffect(() => {
    draftRef.current = null;
    invalidRef.current = false;
    cancelledRef.current = false;
    setDraftState(null);
    setInvalid(false);
  }, [selectionKey]);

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

  const emitPreview = (value: unknown) => {
    onPreview(
      contexts.map((context) => ({
        elementId: context.element.id,
        patch: createPropertyPatch(property.path, value),
      })),
    );
  };

  const preview = (text: string) => {
    if (text === '') {
      setInvalidValue(false);
      emitPreview(undefined);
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
    emitPreview(parsed / scale);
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

  const value = draft ?? (display.mixed ? '' : displayNumber(display.value));
  const showDefault =
    display.isDefault && !display.mixed && draft === null && !disabled;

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
          placeholder={display.mixed ? '混合' : undefined}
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

interface PropertyGroupSectionProps {
  group: PropertyGroupDefinition;
  contexts: readonly PropertyRuleContext[];
  onPreview: (previews: readonly ElementPreview[]) => void;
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
  contexts,
  onPreview,
  onCommit,
  onCancel,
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
            <NumberPropertyControl
              key={`${selectionKey}:${property.id}`}
              property={property}
              contexts={contexts}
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

/** One selected element plus the layout facts its controls need. */
export interface PropertyElementContext {
  readonly element: DesignElement;
  /** Whether the parent auto layout computes this element's x and y. */
  readonly computed: boolean;
  readonly layoutX: number;
  readonly layoutY: number;
}

export interface PropertyFieldsProps {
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
}: PropertyFieldsProps) {
  const group = PROPERTY_GROUPS.find((candidate) => candidate.id === groupId);
  if (group === undefined || elements.length === 0) {
    return null;
  }
  const contexts: PropertyRuleContext[] = elements.map(
    ({ element, computed, layoutX, layoutY }) => ({
      element,
      variables: document.variables,
      computed,
      layoutX,
      layoutY,
    }),
  );
  return (
    <PropertyGroupSection
      group={group}
      contexts={contexts}
      onPreview={onPreview}
      onCommit={onCommit}
      onCancel={onCancel}
    />
  );
}
