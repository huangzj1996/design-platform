import type { DesignDocument } from '@design-ai/design-schema';
import {
  commonPropertiesForElements,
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
} from '@design-ai/editor-core';
import {
  FlipHorizontal2,
  FlipVertical2,
  RotateCw,
  RotateCwSquare,
} from 'lucide-react';
import { useId, useState } from 'react';
import { ControlTooltip } from '@/components/control-tooltip';
import { AppearanceSection } from './appearance-section';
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
import { StrokeSection } from './stroke-section';
import { TextSection } from './text-section';

function positionValue(
  property: PropertyDefinition,
  context: PropertyRuleContext,
): number {
  if (context.computed) {
    switch (property.id) {
      case 'x':
        return context.layoutX;
      case 'y':
        return context.layoutY;
    }
  }

  const path = resolvePropertyPath(property, context.element.type);
  return (
    resolvedNumber(
      getPropertyValue(context.element, path),
      context.variables,
    ) ?? 0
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

function numberPropertyDraftOptions({
  property,
  document,
  contexts,
  onPreview,
  onCommit,
  onCancel,
}: NumberPropertyControlProps): NumberDraftOptions {
  const values = contexts.map((context) => positionValue(property, context));
  const value = values[0];
  const mixed = values.some((candidate) => candidate !== value);
  return {
    label: property.label,
    testId: `property-${property.id}`,
    value: mixed ? undefined : value,
    placeholder: mixed ? '混合' : undefined,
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
  const { property } = props;
  const options = numberPropertyDraftOptions(props);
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
  const fields = commonPropertiesForElements(
    contexts.map(({ element }) => element.type),
  );
  const fill = fields.find(({ id }) => id === 'fill');
  const supportsStroke = fields.some(({ id }) => id === 'strokeColor');
  if (fill === undefined && !supportsStroke) {
    return null;
  }
  const selectionKey = selectionKeyOf(contexts);
  return (
    <div data-testid="property-group-shape" data-property-group="shape">
      {fill === undefined ? null : (
        <FillPropertyGroupControl
          key={`fill:${selectionKey}`}
          property={fill}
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
      )}
      {supportsStroke ? (
        <StrokeSection
          key={`stroke:${selectionKey}`}
          document={document}
          contexts={contexts}
          onPreview={onPreview}
          onCommit={onCommit}
          onCancel={onCancel}
        />
      ) : null}
    </div>
  );
}
