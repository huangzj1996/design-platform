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
  type ElementPatch,
  type PropertyDefinition,
  type PropertyGroupDefinition,
  type PropertyGroupId,
  type PropertyUnit,
} from '@design-ai/editor-core';
import { ChevronDown } from 'lucide-react';
import { useId, useState } from 'react';
import { FillPropertyControl } from './fill-control';
import {
  CONTROL_CLASS,
  DEFAULT_BADGE_CLASS,
  INPUT_CLASS,
  SECTION_CLASS,
  TITLE_CLASS,
  UNIT_CLASS,
} from './inspector-styles';
import { displayNumber } from './lib/format';
import { useDraftInput, type DraftParseResult } from './use-draft-input';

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
};

function ruleFor(property: PropertyDefinition): PropertyRule {
  return PROPERTY_RULES[property.id] ?? { defaultValue: 0 };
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

/** Parses displayed text back into the stored unit; empty clears the value. */
function parseNumberDraft(
  text: string,
  rule: PropertyRule,
  scale: number,
): DraftParseResult<number | undefined> {
  if (text === '') {
    return { status: 'valid', value: undefined };
  }
  const parsed = Number(text);
  if (
    !Number.isFinite(parsed) ||
    (rule.min !== undefined && parsed < rule.min) ||
    (rule.max !== undefined && parsed > rule.max)
  ) {
    return { status: 'invalid' };
  }
  return { status: 'valid', value: parsed / scale };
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
  const rule = ruleFor(property);
  const display = resolveDisplay(property, rule, context);
  const scale = rule.scale ?? 1;
  const disabled = display.disabledReason !== undefined;
  const prefix = PROPERTY_PREFIXES[property.id];
  const suffix =
    property.unit === undefined ? undefined : UNIT_SUFFIXES[property.unit];

  const { draft, invalid, handleChange, handleKeyDown, handleBlur } =
    useDraftInput({
      resetKey: context.element,
      parse: (text) => parseNumberDraft(text, rule, scale),
      onPreview: (value) => onPreview({ [property.path]: value }),
      onCommit,
      onCancel,
    });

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

interface PropertyControlProps {
  property: PropertyDefinition;
  context: PropertyRuleContext;
  onPreview: (patch: ElementPatch) => void;
  onCommit: () => void;
  onCancel: () => void;
}

/** Dispatches one configured property to its value-kind editor. */
function PropertyControl({
  property,
  context,
  onPreview,
  onCommit,
  onCancel,
}: PropertyControlProps) {
  switch (property.valueKind) {
    case 'fill':
      return (
        <FillPropertyControl
          path={property.path}
          element={context.element}
          variables={context.variables}
          onPreview={onPreview}
          onCommit={onCommit}
          onCancel={onCancel}
        />
      );
    case 'number':
      return (
        <NumberPropertyControl
          property={property}
          context={context}
          onPreview={onPreview}
          onCommit={onCommit}
          onCancel={onCancel}
        />
      );
    default:
      return null;
  }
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
