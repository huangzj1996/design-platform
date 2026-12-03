import {
  MAX_POLYGON_SIDES,
  MIN_POLYGON_SIDES,
  resolveVariableValue,
} from '@design-ai/design-schema';
import {
  Check,
  CircleDashed,
  Contrast,
  Eye,
  EyeOff,
  Minus,
  Pentagon,
  RotateCcw,
  RotateCw,
  Scan,
  type LucideIcon,
} from 'lucide-react';
import { useId, useState } from 'react';
import { ControlTooltip } from '@/components/control-tooltip';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { useNumberDraft, type NumberDraftOptions } from './number-draft';
import {
  previewsFor,
  resolvedNumber,
  selectionKeyOf,
  type PropertyRuleContext,
} from './property-context';
import type { DesignDocument } from '@design-ai/design-schema';
import {
  commonPropertiesForElements,
  propertyDefinitionById,
  type ElementPatch,
  type ElementPreview,
} from '@design-ai/editor-core';

interface AppearanceSectionProps {
  document: DesignDocument;
  contexts: readonly PropertyRuleContext[];
  onPreview: (previews: readonly ElementPreview[]) => void;
  onCommit: () => void;
  onCancel: () => void;
}

// Match the document's clockwise corner order while displaying the lower row left to right.
const CORNERS = [
  { id: 'topLeft', index: 0, label: '左上圆角', rotation: '' },
  { id: 'topRight', index: 1, label: '右上圆角', rotation: 'rotate-90' },
  { id: 'bottomLeft', index: 3, label: '左下圆角', rotation: '-rotate-90' },
  { id: 'bottomRight', index: 2, label: '右下圆角', rotation: 'rotate-180' },
] as const;

interface AppearanceNumber {
  id: string;
  icon?: LucideIcon;
  corner?: (typeof CORNERS)[number];
  read: (context: PropertyRuleContext) => readonly number[];
  patch: (
    context: PropertyRuleContext,
    value: number | undefined,
  ) => ElementPatch;
  min?: number;
  max?: number;
  integer?: boolean;
  suffix?: '°' | '%';
  unit?: string;
}

function authoredCorners({ element }: PropertyRuleContext) {
  const radius = element.cornerRadius ?? 0;
  return Array.isArray(radius) ? [...radius] : [radius, radius, radius, radius];
}

const OPACITY: AppearanceNumber = {
  id: 'opacity',
  icon: Contrast,
  read: ({ element, variables }) => [
    (resolvedNumber(element.opacity, variables) ?? 1) * 100,
  ],
  patch: (_, value) => ({
    opacity: value === undefined ? undefined : value / 100,
  }),
  min: 0,
  max: 100,
  unit: '百分比',
};

const RADIUS: AppearanceNumber = {
  id: 'cornerRadius',
  icon: Scan,
  read: (context) =>
    authoredCorners(context).map(
      (radius) => resolvedNumber(radius, context.variables) ?? 0,
    ),
  patch: (_, value) => ({ cornerRadius: value }),
  min: 0,
  unit: '像素',
};

const CORNER_FIELDS = CORNERS.map<AppearanceNumber>((corner) => ({
  id: `cornerRadius-${corner.id}`,
  corner,
  read: (context) => {
    const radius = authoredCorners(context)[corner.index];
    return [resolvedNumber(radius, context.variables) ?? 0];
  },
  patch: (context, value) => {
    const corners = authoredCorners(context);
    corners[corner.index] = value ?? 0;
    return { cornerRadius: corners };
  },
  min: 0,
  unit: '像素',
}));

function AppearanceNumberField({
  field,
  section,
}: {
  field: AppearanceNumber;
  section: AppearanceSectionProps;
}) {
  const { document, contexts, onPreview, onCommit, onCancel } = section;
  const { id, icon: Icon, corner, suffix, unit, min, max, integer } = field;
  const label = corner?.label ?? propertyDefinitionById(id)?.label ?? id;
  const values = contexts.flatMap(field.read);
  const first = values[0];
  const mixed = values.some((value) => value !== first);
  const options: NumberDraftOptions = {
    label,
    testId: `property-${id}`,
    value: mixed ? undefined : first,
    placeholder: mixed ? '混合' : undefined,
    min,
    max,
    step: integer ? 1 : 'any',
    integer,
    observedKey: selectionKeyOf(contexts),
    committedKey: document,
    onPreviewValue: (value) =>
      onPreview(
        previewsFor(contexts, (context) => field.patch(context, value)),
      ),
    onCommit,
    onCancel,
  };
  const { invalid, inputProps } = useNumberDraft(options);

  return (
    <div className="min-w-0">
      <ControlTooltip
        content={suffix === undefined ? label : `${label}（${suffix}）`}
      >
        <label
          data-invalid={invalid || undefined}
          className="flex h-8 min-w-0 items-center gap-1.5 rounded-lg bg-[#F4F4F5] px-[9px] focus-within:ring-1 focus-within:ring-ring focus-within:ring-inset data-invalid:ring-1 data-invalid:ring-destructive data-invalid:ring-inset"
        >
          {Icon === undefined ? (
            <span
              aria-hidden="true"
              className={cn(
                'ml-px size-[11px] shrink-0 rounded-tl-[6px] border-t border-l border-[#A5A5AB]',
                corner?.rotation,
              )}
            />
          ) : (
            <Icon
              size={12}
              aria-hidden="true"
              className="shrink-0 text-[#A5A5AB]"
            />
          )}
          <span className="flex min-w-0 flex-1 items-center text-[12px]/[15px] text-[#1C1C1F]">
            <input
              {...inputProps}
              aria-description={
                unit === undefined ? undefined : `单位为${unit}`
              }
              data-suffix={suffix !== undefined || undefined}
              className="w-full min-w-0 appearance-none bg-transparent p-0 outline-none placeholder:text-[#54545A] data-suffix:w-auto data-suffix:field-sizing-content [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
            />
            {suffix !== undefined && inputProps.value !== '' ? (
              <span aria-hidden="true" className="shrink-0">
                {suffix}
              </span>
            ) : null}
          </span>
        </label>
      </ControlTooltip>
      {invalid ? (
        <span
          data-testid={`${options.testId}-invalid`}
          className="mt-1 block text-[11px]/[14px] text-destructive"
        >
          请输入有效数值
        </span>
      ) : null}
    </div>
  );
}

function VisibilityToggle({
  contexts,
  onPreview,
  onCommit,
}: AppearanceSectionProps) {
  const hidden = contexts.filter(({ element }) => element.enabled === false);
  const visible = hidden.length === 0;
  const mixed = !visible && hidden.length !== contexts.length;
  const label = visible ? '隐藏元素' : '显示元素';
  const Icon = visible ? Eye : EyeOff;

  return (
    <ControlTooltip content={label}>
      <button
        type="button"
        aria-label={label}
        aria-pressed={mixed ? 'mixed' : visible}
        data-testid="property-enabled"
        onClick={() => {
          onPreview(
            previewsFor(visible ? contexts : hidden, () => ({
              enabled: visible ? false : undefined,
            })),
          );
          onCommit();
        }}
        className="flex h-full shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-sm text-[#9A9AA0] hover:text-[#54545A] focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
      >
        {mixed ? <span className="text-[11px]">混合</span> : null}
        <Icon size={15} aria-hidden="true" />
      </button>
    </ControlTooltip>
  );
}

function ClipContent({
  contexts,
  onPreview,
  onCommit,
}: AppearanceSectionProps) {
  const checkedCount = contexts.filter(
    ({ element, variables }) =>
      resolveVariableValue(element.clip, variables) === true,
  ).length;
  const checked = checkedCount === contexts.length;
  const mixed = checkedCount > 0 && !checked;

  return (
    <label className="flex h-[18px] w-fit cursor-pointer items-center gap-1.5 text-[11px]/[13px] text-[#5C5C63]">
      <span className="relative size-3.5 shrink-0">
        <input
          type="checkbox"
          data-testid="property-clip"
          aria-label="裁剪内容"
          checked={checked}
          ref={(input) => {
            if (input !== null) input.indeterminate = mixed;
          }}
          onChange={(event) => {
            const clip = event.target.checked ? true : undefined;
            onPreview(previewsFor(contexts, () => ({ clip })));
            onCommit();
          }}
          className="block size-full cursor-pointer appearance-none rounded-[4px] border border-[#C9C9CE] checked:border-[#1C1C1F] checked:bg-[#1C1C1F] indeterminate:border-[#1C1C1F] indeterminate:bg-[#1C1C1F] focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:outline-none"
        />
        {checked ? (
          <Check
            size={9}
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 m-auto text-white"
          />
        ) : mixed ? (
          <Minus
            size={9}
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 m-auto text-white"
          />
        ) : null}
      </span>
      裁剪内容
      {mixed ? <span className="text-[#8C8C91]">混合</span> : null}
    </label>
  );
}

function CornerToggle({
  expanded,
  controls,
  onToggle,
}: {
  expanded: boolean;
  controls: string;
  onToggle: () => void;
}) {
  const label = expanded ? '收起四角编辑' : '单独编辑各角';
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={label}
          aria-expanded={expanded}
          aria-controls={expanded ? controls : undefined}
          onClick={onToggle}
          data-testid="property-cornerRadius-toggle"
          className="flex size-[30px] cursor-pointer items-center justify-center rounded-lg text-[#9A9AA0] hover:bg-[#F4F4F5] focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none aria-expanded:bg-[#EAF1FE] aria-expanded:text-[#3B82F6] aria-expanded:ring-1 aria-expanded:ring-[#BFD6FB] aria-expanded:ring-inset"
        >
          <Scan size={15} aria-hidden="true" />
        </button>
      </TooltipTrigger>
      <TooltipContent
        align="end"
        className="flex h-[26px] min-w-[96px] items-center justify-center overflow-visible bg-[#1C1C1F] p-0 text-[11.5px]/[14px] after:absolute after:right-[11px] after:size-2 after:rotate-45 after:bg-inherit data-[side=bottom]:after:-top-1 data-[side=top]:after:-bottom-1"
      >
        {label}
      </TooltipContent>
    </Tooltip>
  );
}

const SIDES: AppearanceNumber = {
  id: 'sides',
  icon: Pentagon,
  read: ({ element }) => [
    element.type === 'polygon'
      ? (element.sides ?? MIN_POLYGON_SIDES)
      : MIN_POLYGON_SIDES,
  ],
  patch: (_, sides) => ({ sides }),
  min: MIN_POLYGON_SIDES,
  max: MAX_POLYGON_SIDES,
  integer: true,
};

const ARC_FIELDS = (
  [
    {
      id: 'startAngle',
      icon: RotateCcw,
      defaultValue: 0,
      suffix: '°',
      unit: '度',
      max: 360,
    },
    {
      id: 'endAngle',
      icon: RotateCw,
      defaultValue: 360,
      suffix: '°',
      unit: '度',
      max: 360,
    },
    {
      id: 'innerRadius',
      icon: CircleDashed,
      defaultValue: 0,
      suffix: '%',
      unit: '百分比',
      max: 100,
    },
  ] as const
).map(({ id, defaultValue, max, ...field }): AppearanceNumber => {
  const scale = id === 'innerRadius' ? 100 : 1;
  return {
    ...field,
    id,
    read: ({ element, variables }) => [
      element.type === 'ellipse'
        ? (resolvedNumber(element[id], variables) ?? defaultValue / scale) *
          scale
        : defaultValue,
    ],
    patch: (_, value) => ({
      [id]: value === undefined ? undefined : value / scale,
    }),
    min: 0,
    max,
  };
});

export function AppearanceSection(section: AppearanceSectionProps) {
  const { contexts } = section;
  const [perCorner, setPerCorner] = useState(false);
  const cornersId = useId();
  const canEditCorners = contexts.every(
    ({ element }) => element.type === 'frame' || element.type === 'rectangle',
  );
  const fields = commonPropertiesForElements(
    contexts.map(({ element }) => element.type),
  );
  const canEdit = (id: string) => fields.some((field) => field.id === id);
  const arcFields = ARC_FIELDS.filter(({ id }) => canEdit(id));

  return (
    <section
      data-testid="appearance-section"
      data-property-group="appearance"
      className="appearance-section flex flex-col gap-2 border-b border-[#E9E9E9] p-3.5"
    >
      <div className="flex h-[22px] items-center justify-between">
        <h3 className="text-[13px]/[16px] font-medium text-[#1C1C1F]">外观</h3>
        <VisibilityToggle {...section} />
      </div>
      <div
        className={cn(
          'grid grid-cols-2 items-start gap-2',
          canEditCorners && 'grid-cols-[minmax(0,1fr)_minmax(0,1fr)_30px]',
        )}
      >
        <AppearanceNumberField field={OPACITY} section={section} />
        {canEdit('cornerRadius') ? (
          <AppearanceNumberField field={RADIUS} section={section} />
        ) : null}
        {canEditCorners ? (
          <div className="mt-px">
            <CornerToggle
              expanded={perCorner}
              controls={cornersId}
              onToggle={() => setPerCorner((value) => !value)}
            />
          </div>
        ) : null}
      </div>
      {perCorner ? (
        <div id={cornersId} className="grid grid-cols-2 gap-2">
          {CORNER_FIELDS.map((field) => (
            <AppearanceNumberField
              key={field.id}
              field={field}
              section={section}
            />
          ))}
        </div>
      ) : null}
      {canEdit('clip') ? <ClipContent {...section} /> : null}
      {arcFields.length > 0 ? (
        <>
          <h4 className="text-[11px]/[13px] text-[#8C8C91]">圆弧</h4>
          <div className="grid grid-cols-2 gap-2">
            {arcFields.map((field) => (
              <AppearanceNumberField
                key={field.id}
                field={field}
                section={section}
              />
            ))}
          </div>
        </>
      ) : null}
      {canEdit('sides') ? (
        <>
          <h4 className="text-[11px]/[13px] text-[#8C8C91]">多边形</h4>
          <div className="grid grid-cols-2 gap-2">
            <AppearanceNumberField field={SIDES} section={section} />
          </div>
        </>
      ) : null}
    </section>
  );
}
