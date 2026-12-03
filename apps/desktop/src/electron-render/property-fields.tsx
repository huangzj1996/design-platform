import {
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
  type ElementTransform,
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
} from 'lucide-react';
import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import { ControlTooltip } from '@/components/control-tooltip';
import { AppearanceSection } from './appearance-section';
import {
  COLOR_SWATCH_CLASS,
  CONTROL_CLASS,
  DEFAULT_BADGE_CLASS,
  INPUT_CLASS,
  INVALID_REASON_CLASS,
  SECTION_CLASS,
  TITLE_CLASS,
  UNIT_CLASS,
} from './inspector-styles';
import {
  FillPropertyControl,
  type FillAssetControlProps,
} from './fill-control';
import { LayoutSection } from './layout-section';
import { useNumberDraft, type NumberDraftOptions } from './number-draft';
import {
  previewsFor,
  resolvedNumber,
  selectionKeyOf,
  type PropertyElementContext,
  type PropertyRuleContext,
} from './property-context';
import { TextSection } from './text-section';

/** Unit glyphs appended to the input; storage stays in document units. */
const UNIT_SUFFIXES: Readonly<Record<PropertyUnit, string>> = {
  px: 'px',
  deg: '°',
  '%': '%',
  x: '×',
};

const ENUM_LABELS: Readonly<Record<string, Readonly<Record<string, string>>>> =
  {
    strokeAlignment: { inner: '内侧', center: '居中', outer: '外侧' },
    strokeStyle: { solid: '实线', dashed: '虚线', dotted: '点线' },
  };

const ENUM_DEFAULT_VALUES: Readonly<Record<string, string>> = {
  strokeAlignment: 'center',
  strokeStyle: 'solid',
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

/** Defaults and ranges for numeric properties. */
interface PropertyRule {
  readonly defaultValue: number;
  readonly min?: number;
  readonly max?: number;
  readonly step?: number | 'any';
}

const PROPERTY_RULES: Readonly<Record<string, PropertyRule>> = {
  rotation: { defaultValue: 0 },
  strokeWidth: { defaultValue: 1, min: 0 },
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

interface ResolvedDisplay {
  readonly value: number;
  readonly isDefault: boolean;
  /** Selected elements currently hold different values for this property. */
  readonly mixed: boolean;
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
  return {
    value: stored ?? rule.defaultValue,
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
  return {
    value: first?.value ?? rule.defaultValue,
    isDefault: values.every((value) => value.isDefault),
    mixed: values.some((value) => value.value !== first?.value),
  };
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

interface NumberDraftInputProps extends NumberDraftOptions {
  suffix?: string;
  showDefault?: boolean;
}

function NumberDraftInput({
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
        <input {...inputProps} className={INPUT_CLASS} />
        {showDefault ? (
          <ControlTooltip content="使用默认值">
            <span
              data-testid={`${options.testId}-default`}
              className={DEFAULT_BADGE_CLASS}
            >
              默认
            </span>
          </ControlTooltip>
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

function numberPropertyPatch(
  property: PropertyDefinition,
  context: PropertyRuleContext,
  value: number | undefined,
): ElementPatch {
  const { id } = property;
  if (!context.computed || (id !== 'x' && id !== 'y')) {
    return propertyPatch(
      resolvePropertyPath(property, context.element.type),
      value,
    );
  }

  const path = `layoutOffset.${id}`;
  const position = id === 'x' ? context.layoutX : context.layoutY;
  const offset = context.element.layoutOffset?.[id];
  if (value === position) {
    return propertyPatch(path, offset);
  }
  const next =
    value === undefined ? undefined : value - position + (offset ?? 0);
  return propertyPatch(path, next === 0 ? undefined : next);
}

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
  return {
    label: property.label,
    testId: `property-${property.id}`,
    value: display.mixed ? undefined : display.value,
    placeholder: display.mixed ? '混合' : undefined,
    min: rule.min,
    max: rule.max,
    step: rule.step,
    observedKey: selectionKeyOf(contexts),
    committedKey: document,
    onPreviewValue: (value) => {
      onPreview(
        previewsFor(contexts, (context) =>
          numberPropertyPatch(property, context, value),
        ),
      );
    },
    onCommit,
    onCancel,
  };
}

function unitSuffix(property: PropertyDefinition): string | undefined {
  return property.unit === undefined ? undefined : UNIT_SUFFIXES[property.unit];
}

/** Config-driven numeric editor for plain number properties. */
function NumberPropertyControl(props: PropertyControlProps) {
  const { property, contexts } = props;
  const rule = ruleFor(property);
  const display = resolveDisplay(property, rule, contexts);
  const options = numberPropertyDraftOptions(props, rule, display);

  return (
    <NumberDraftInput
      {...options}
      suffix={unitSuffix(property)}
      showDefault={display.isDefault && !display.mixed}
    />
  );
}

interface ResolvedStringState {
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
      raw,
      value: typeof resolved === 'string' ? resolved : undefined,
    };
  });
}

interface EnumSelectControlProps {
  property: PropertyDefinition;
  value: string;
  /** Whether the selected elements hold different values. */
  mixed: boolean;
  isDefault: boolean;
  onChange: (value: string) => void;
}

/** Shared enum markup; each control decides how a selection is committed. */
function EnumSelectControl({
  property,
  value,
  mixed,
  isDefault,
  onChange,
}: EnumSelectControlProps) {
  const labels = ENUM_LABELS[property.id] ?? {};
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label className={CONTROL_CLASS}>
        <span className="shrink-0">{property.label}</span>
        <select
          aria-label={property.label}
          data-testid={`property-${property.id}`}
          value={value}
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
          <ControlTooltip content="使用默认值">
            <span
              data-testid={`property-${property.id}-default`}
              className={DEFAULT_BADGE_CLASS}
            >
              默认
            </span>
          </ControlTooltip>
        ) : null}
      </label>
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
  const states = resolveStringStates(property, contexts);
  const first = states[0];
  if (first === undefined) {
    return null;
  }
  const mixed = states.some((state) => state.value !== first.value);
  const isDefault = states.every((state) => state.raw === undefined);
  const displayValue = enumDisplayValue(property, first.value, mixed);

  return (
    <EnumSelectControl
      property={property}
      value={displayValue}
      mixed={mixed}
      isDefault={isDefault}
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
      <label className={CONTROL_CLASS}>
        <ControlTooltip content={property.label}>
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
        </ControlTooltip>
        <span className="truncate font-mono text-[12px] text-[#171717]">
          {value}
        </span>
        {showDefault ? (
          <ControlTooltip content="使用默认值">
            <span
              data-testid={`property-${property.id}-default`}
              className={DEFAULT_BADGE_CLASS}
            >
              默认
            </span>
          </ControlTooltip>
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
  switch (props.property.valueKind) {
    case 'fill':
      return <FillPropertyGroupControl {...props} />;
    case 'number':
      return <NumberPropertyControl {...props} />;
    case 'color':
      return <ColorPropertyControl {...props} />;
    case 'enum':
      return <EnumPropertyControl {...props} />;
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

const TRANSFORM_TOOLS = [
  { operation: 'rotate-right', label: '向右旋转 90°', icon: RotateCwSquare },
  { operation: 'flip-horizontal', label: '水平翻转', icon: FlipHorizontal2 },
  { operation: 'flip-vertical', label: '垂直翻转', icon: FlipVertical2 },
] as const;

function PositionTransformTools({
  onTransform,
}: {
  onTransform: (operation: ElementTransform) => void;
}) {
  return (
    <div
      role="group"
      aria-label="变换工具"
      className="grid h-[32px] grid-cols-3 gap-[2px] rounded-[8px] bg-[#F1F1F2] p-[3px]"
    >
      {TRANSFORM_TOOLS.map(({ operation, label, icon: Icon }) => (
        <ControlTooltip content={label} key={operation}>
          <button
            type="button"
            aria-label={label}
            onClick={() => onTransform(operation)}
            className="flex min-w-0 cursor-pointer items-center justify-center rounded-[6px] text-[#54545A] hover:bg-white"
          >
            <Icon size={14} aria-hidden="true" />
          </button>
        </ControlTooltip>
      ))}
    </div>
  );
}

function PositionPropertyControl(props: NumberPropertyControlProps) {
  const { property, contexts } = props;
  const rule = ruleFor(property);
  const display = resolveDisplay(property, rule, contexts);
  const options = numberPropertyDraftOptions(props, rule, display);
  const { testId } = options;
  const { invalid, inputProps } = useNumberDraft(options);
  const rotation = property.id === 'rotation';
  const unit = rotation ? '度' : '像素';

  const value =
    inputProps.value === ''
      ? inputProps.placeholder
      : `${inputProps.value}${rotation ? '°' : ''}`;

  return (
    <div className="flex min-w-0 flex-col gap-1">
      <ControlTooltip
        content={rotation ? '旋转（°）' : `${property.label}（px）`}
      >
        <label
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
      </ControlTooltip>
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
  onTransform,
  ...controlProps
}: Omit<NumberPropertyControlProps, 'property'> & {
  group: PropertyGroupDefinition;
  onTransform: (operation: ElementTransform) => void;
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
      className="position-section flex flex-col gap-[10px] border-b border-[#E9E9E9] p-[14px]"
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
              <PositionTransformTools onTransform={onTransform} />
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
  const fill = fields.find((property) => property.id === 'fill');
  const controlProps = {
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
  };
  const removableStroke =
    group.id === 'shape' &&
    contexts.some((context) => context.element.stroke !== undefined);

  return (
    <>
      {fill === undefined ? null : (
        <PropertyControl key={selectionKey} property={fill} {...controlProps} />
      )}
      <section
        data-testid={`property-group-${group.id}`}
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
            {fields
              .filter((property) => property !== fill)
              .map((property) => (
                <PropertyControl
                  key={`${selectionKey}:${property.id}`}
                  property={property}
                  {...controlProps}
                />
              ))}
            {removableStroke ? (
              <button
                type="button"
                data-testid="stroke-remove"
                onClick={() => {
                  onPreview(
                    previewsFor(contexts, () => ({ stroke: undefined })),
                  );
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
    </>
  );
}

export interface PropertyFieldsProps extends FillAssetControlProps {
  document: DesignDocument;
  elements: readonly PropertyElementContext[];
  groupId: PropertyGroupId;
  onPreview: (previews: readonly ElementPreview[]) => void;
  onCommit: () => void;
  onCancel: () => void;
  onTransform: (operation: ElementTransform) => void;
}

/** Renders the fields of one group common to every selected element. */
export function PropertyFields({
  document,
  elements,
  groupId,
  onPreview,
  onCommit,
  onCancel,
  onTransform,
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
  if (group.id === 'layout') {
    return (
      <LayoutSection
        document={document}
        contexts={contexts}
        onPreview={onPreview}
        onCommit={onCommit}
        onCancel={onCancel}
      />
    );
  }
  if (group.id === 'position') {
    return (
      <PositionSection
        group={group}
        document={document}
        contexts={contexts}
        onPreview={onPreview}
        onCommit={onCommit}
        onCancel={onCancel}
        onTransform={onTransform}
      />
    );
  }
  if (group.id === 'text') {
    return (
      <TextSection
        document={document}
        contexts={contexts}
        onPreview={onPreview}
        onCommit={onCommit}
        onCancel={onCancel}
      />
    );
  }
  if (group.id === 'appearance') {
    return (
      <AppearanceSection
        key={selectionKeyOf(contexts)}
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
