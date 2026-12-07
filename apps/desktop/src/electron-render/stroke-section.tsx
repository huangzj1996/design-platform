import {
  resolveVariableValue,
  type DesignDocument,
  type StrokeV2,
} from '@design-ai/design-schema';
import {
  DEFAULT_CUSTOM_DASH_PATTERN,
  DEFAULT_DASH_PATTERN,
  normalizeHexColor,
  strokeCap,
  strokeDashPattern,
  withHexColorRgb,
  type ElementPreview,
} from '@design-ai/editor-core';
import { Eye, EyeOff, Minus, Plus } from 'lucide-react';
import { useRef, useState } from 'react';
import { ColorPicker } from '@/components/color-picker';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { cn } from '@/lib/utils';
import { useNumberDraft } from './number-draft';
import {
  previewsFor,
  resolvedNumber,
  selectionKeyOf,
  type PropertyRuleContext,
} from './property-context';
import { useDraftInput, type DraftParseResult } from './use-draft-input';

const NEW_STROKE_COLOR = '#e6e6e6';
const NEW_STROKE: StrokeV2 = {
  fill: [{ type: 'color', color: NEW_STROKE_COLOR }],
  alignment: 'inner',
  width: 1,
  style: 'solid',
  cap: 'round',
};

const POSITIONS = [
  { value: 'center', label: '居中' },
  { value: 'inner', label: '内部' },
  { value: 'outer', label: '外部' },
] as const;

const STYLES = [
  { value: 'solid', label: '实线' },
  { value: 'dashed', label: '虚线' },
  { value: 'custom', label: '自定义' },
] as const;

const JOINS = [
  { value: 'miter', label: '直角', path: 'M2 14V2h12M6 14V6h8m-4 8v-4h4' },
  {
    value: 'round',
    label: '圆角',
    path: 'M2 14V8a6 6 0 0 1 6-6h6M6 14V9a3 3 0 0 1 3-3h5m-4 8v-2a2 2 0 0 1 2-2h2',
  },
  {
    value: 'bevel',
    label: '斜角',
    path: 'M2 14V7l5-5h7M6 14V9l3-3h5m-4 8v-3l1-1h3',
  },
] as const;

const CAPS = [
  { value: 'none', label: '平头', path: 'M15 8H7M7 4v8' },
  {
    value: 'round',
    label: '圆头',
    path: 'M15 8H8m0 0a3 3 0 1 0-6 0 3 3 0 1 0 6 0',
  },
  { value: 'square', label: '方头', path: 'M15 8H8M2 5h6v6H2z' },
] as const;

const FIELD =
  'flex h-8 min-w-0 items-center gap-1.5 rounded-lg bg-[#F4F4F5] px-2.5 text-[12px]/[15px] text-[#1C1C1F] focus-within:ring-1 focus-within:ring-inset focus-within:ring-ring has-aria-invalid:ring-1 has-aria-invalid:ring-inset has-aria-invalid:ring-destructive';
const INPUT =
  'w-full min-w-0 appearance-none bg-transparent outline-none placeholder:text-[#8C8C91] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none';
const CAPTION = 'text-[11px]/[13px] text-[#8C8C91]';
const TWO_COLUMNS = 'grid grid-cols-2 gap-x-2 gap-y-[10px]';
const ACTION =
  'flex shrink-0 items-center justify-center rounded-sm outline-none enabled:cursor-pointer focus-visible:ring-1 focus-visible:ring-ring';

interface StrokeSectionProps {
  document: DesignDocument;
  contexts: readonly PropertyRuleContext[];
  onPreview: (previews: readonly ElementPreview[]) => void;
  onCommit: () => void;
  onCancel: () => void;
}

interface StrokeTarget {
  stroke: StrokeV2;
  context: PropertyRuleContext;
}

type StrokeEdit = (target: StrokeTarget) => Partial<StrokeV2>;

function commonValue<T>(values: readonly T[]): T | undefined {
  return values.every((value) => value === values[0]) ? values[0] : undefined;
}

function readColor({ stroke, context }: StrokeTarget): string | undefined {
  const layer = stroke.fill.find((layer) => layer.type === 'color');
  const value = resolveVariableValue(layer?.color, context.variables);
  return typeof value === 'string' ? normalizeHexColor(value) : undefined;
}

function changeColor(target: StrokeTarget, color: string): Partial<StrokeV2> {
  const fill = [...target.stroke.fill];
  const index = fill.findIndex((layer) => layer.type === 'color');
  const previous = fill[index];
  if (previous?.type === 'color') {
    fill[index] = { ...previous, color };
  } else {
    fill.push({ type: 'color', color });
  }
  return { fill };
}

function parseRgb(text: string): DraftParseResult<string> {
  const hex = normalizeHexColor(text.trim());
  return hex?.length === 7
    ? { status: 'valid', value: hex }
    : { status: 'invalid' };
}

function parsePattern(text: string): DraftParseResult<number[]> {
  const parts = text.split(/[,，]/).map((part) => part.trim());
  const values = parts.map(Number);
  if (
    values.length < 2 ||
    parts.some((part) => !/^(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(part)) ||
    values.some((value) => !Number.isFinite(value))
  ) {
    return { status: 'invalid' };
  }
  return { status: 'valid', value: values };
}

interface StrokeOption<Value extends string> {
  value: Value;
  label: string;
  path?: string;
}

function StrokeGlyph({ path }: { path: string }) {
  return (
    <svg
      aria-hidden="true"
      className="size-[15px] text-[#54545A]"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.3"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={path} />
    </svg>
  );
}

function StrokeSelect<Value extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: Value | undefined;
  options: readonly StrokeOption<Value>[];
  onChange: (value: Value) => void;
}) {
  const selected = options.find((option) => option.value === value);
  return (
    <Select
      value={value ?? ''}
      onValueChange={(value) => {
        const option = options.find((option) => option.value === value);
        if (option !== undefined) onChange(option.value);
      }}
    >
      <SelectTrigger
        aria-label={label}
        aria-description={
          selected?.path === undefined ? undefined : selected.label
        }
        variant="inspector"
        className="w-full gap-1.5 bg-[#F4F4F5] outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring [&>svg:last-child]:size-[13px] [&>svg:last-child]:text-[#75757C]"
      >
        <SelectValue placeholder="混合">
          {selected?.path === undefined ? (
            selected?.label
          ) : (
            <StrokeGlyph path={selected.path} />
          )}
        </SelectValue>
      </SelectTrigger>
      <SelectContent
        position="popper"
        align="start"
        sideOffset={4}
        className="w-(--radix-select-trigger-width) min-w-0 rounded-[10px] border border-[#ECECEE] bg-white shadow-[0_8px_24px_#0000001A] data-[side=bottom]:translate-y-0 [&>[data-radix-select-viewport]]:flex [&>[data-radix-select-viewport]]:flex-col [&>[data-radix-select-viewport]]:gap-0.5 [&>[data-radix-select-viewport]]:p-[5px]"
      >
        {options.map((option) => (
          <SelectItem
            key={option.value}
            value={option.value}
            className="h-8 rounded-[6px] py-0 pr-6 pl-2 text-[11.5px]/[14px] text-[#1C1C1F] focus:bg-[#F1F1F2] data-[state=checked]:bg-[#F1F1F2] [&_[data-slot=select-item-indicator]_svg]:size-3"
          >
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

interface StrokeFieldState {
  document: DesignDocument;
  selectionKey: string;
  value: <Value>(read: (target: StrokeTarget) => Value) => Value | undefined;
  preview: (edit: StrokeEdit) => void;
  commit: () => void;
  cancel: () => void;
}

function StrokeNumber({
  field,
  label,
  prefix,
  suffix,
  previewedValue,
  read,
  write,
  onPreviewValue,
}: {
  field: StrokeFieldState;
  label: string;
  prefix?: string;
  suffix?: '%';
  previewedValue?: number;
  read: (target: StrokeTarget) => number;
  write: (target: StrokeTarget, value: number | undefined) => Partial<StrokeV2>;
  onPreviewValue?: (value: number | undefined) => void;
}) {
  const percent = suffix === '%';
  const value = previewedValue ?? field.value(read);
  const { inputProps } = useNumberDraft({
    label,
    testId: `stroke-${label}`,
    value,
    placeholder: value === undefined ? '混合' : undefined,
    min: 0,
    max: percent ? 100 : undefined,
    step: 'any',
    observedKey: field.selectionKey,
    committedKey: field.document,
    onPreviewValue: (next) => {
      onPreviewValue?.(next);
      field.preview((target) => write(target, next));
    },
    onCommit: field.commit,
    onCancel: field.cancel,
  });
  return (
    <label
      className={cn(
        FIELD,
        percent &&
          'h-[30px] w-[54px] gap-0.5 rounded-[6px] px-1.5 text-[11.5px]/[14px]',
      )}
    >
      {prefix === undefined ? null : (
        <span aria-hidden="true" className="text-[#A5A5AB]">
          {prefix}
        </span>
      )}
      <input
        {...inputProps}
        className={cn(INPUT, percent && 'w-auto field-sizing-content')}
      />
      {suffix === undefined ? null : (
        <span
          aria-hidden="true"
          className="shrink-0 text-[10px]/[12px] text-[#9A9AA0]"
        >
          {suffix}
        </span>
      )}
    </label>
  );
}

function StrokeText<Value>({
  field,
  label,
  value,
  parse,
  write,
}: {
  field: StrokeFieldState;
  label: string;
  value: string | undefined;
  parse: (text: string) => DraftParseResult<Value>;
  write: (target: StrokeTarget, value: Value) => Partial<StrokeV2>;
}) {
  const draft = useDraftInput({
    resetKey: field.document,
    parse,
    onPreview: (value) => field.preview((target) => write(target, value)),
    onCommit: field.commit,
    onCancel: field.cancel,
  });
  return (
    <label className={FIELD}>
      <input
        type="text"
        aria-label={label}
        aria-invalid={draft.invalid || undefined}
        value={draft.draft ?? value ?? ''}
        placeholder={value === undefined ? '混合' : undefined}
        spellCheck={false}
        onChange={draft.handleChange}
        onKeyDown={draft.handleKeyDown}
        onBlur={draft.handleBlur}
        className={INPUT}
      />
    </label>
  );
}

interface StrokeColorDraft {
  document: DesignDocument;
  colors: ReadonlyMap<string, string | undefined>;
  opacity?: number;
}

function legacyStrokeColor(stroke: StrokeV2): string | undefined {
  const [layer] = stroke.fill;
  if (stroke.fill.length !== 1 || layer?.type !== 'color') return undefined;
  const color = normalizeHexColor(layer.color);
  return color?.length === 9 ? color : undefined;
}

function getStrokeOpacity({ stroke, context }: StrokeTarget): number {
  const opacity = resolvedNumber(stroke.opacity, context.variables) ?? 1;
  const legacyColor = legacyStrokeColor(stroke);
  return legacyColor === undefined
    ? opacity
    : (opacity * Number.parseInt(legacyColor.slice(7), 16)) / 255;
}

function changeStrokeOpacity(
  target: StrokeTarget,
  opacity: number | undefined,
  color?: string,
): Partial<StrokeV2> {
  const legacyColor = legacyStrokeColor(target.stroke);
  // Move a single solid stroke's old alpha byte into the linked opacity
  // on the first opacity edit, preserving untouched paints and bindings.
  return legacyColor === undefined
    ? { opacity }
    : { ...changeColor(target, (color ?? legacyColor).slice(0, 7)), opacity };
}

function StrokePaintFields({
  field,
  contexts,
}: {
  field: StrokeFieldState;
  contexts: readonly PropertyRuleContext[];
}) {
  const pending = useRef<StrokeColorDraft | null>(null);
  const content = useRef<HTMLDivElement>(null);
  const [pickerDraft, setPickerDraft] = useState<StrokeColorDraft | null>(null);
  const [rowDraft, setRowDraft] = useState<{
    document: DesignDocument;
    opacity: number;
  } | null>(null);
  const activePickerDraft =
    pickerDraft?.document === field.document ? pickerDraft : null;
  const activeRowOpacity =
    rowDraft?.document === field.document ? rowDraft.opacity : undefined;
  const finishPickerEdit = (complete: () => void) => {
    if (pending.current?.document !== field.document) return;
    pending.current = null;
    setPickerDraft(null);
    complete();
  };
  const commitPicker = () => finishPickerEdit(field.commit);
  const cancelPicker = () => finishPickerEdit(field.cancel);
  const draft = useDraftInput({
    resetKey: field.document,
    parse: parseRgb,
    onPreview: (rgb) =>
      field.preview((target) =>
        changeColor(target, withHexColorRgb(readColor(target) ?? rgb, rgb)),
      ),
    onCommit: field.commit,
    onCancel: field.cancel,
  });
  const colors = contexts.map((context) => {
    const color = activePickerDraft?.colors.get(context.element.id);
    const stroke = context.element.stroke;
    return (
      color ??
      (stroke === undefined ? undefined : readColor({ stroke, context }))
    );
  });
  const [first, ...rest] = colors.map((color) => color ?? NEW_STROKE_COLOR);
  const opacities = contexts.map(
    (context) =>
      activePickerDraft?.opacity ??
      activeRowOpacity ??
      getStrokeOpacity({
        stroke: context.element.stroke ?? NEW_STROKE,
        context,
      }),
  );
  const value = commonValue(
    colors.map((color) => color?.slice(1, 7).toUpperCase()),
  );
  const swatch =
    normalizeHexColor(draft.draft ?? '') ??
    commonValue(colors) ??
    normalizeHexColor(value ?? '');

  const previewPicker = (
    update: (color: string) => string,
    opacity?: number,
  ) => {
    const current =
      pending.current?.document === field.document ? pending.current : null;
    const nextColors = new Map(
      contexts.map((context) => {
        const id = context.element.id;
        const original = readColor({
          context,
          stroke: context.element.stroke ?? NEW_STROKE,
        });
        const base = original ?? NEW_STROKE_COLOR;
        const color = withHexColorRgb(
          base,
          update(current?.colors.get(id) ?? base),
        );
        return [id, color === base ? original : color];
      }),
    );
    const next = {
      document: field.document,
      colors: nextColors,
      opacity: opacity ?? current?.opacity,
    };
    pending.current = next;
    setPickerDraft(next);
    field.preview((target) => {
      const original = readColor(target);
      const color = nextColors.get(target.context.element.id);
      return {
        ...(color === undefined || color === original
          ? { fill: target.stroke.fill }
          : changeColor(target, color)),
        ...(next.opacity === undefined
          ? {}
          : changeStrokeOpacity(target, next.opacity, color)),
      };
    });
  };

  return (
    <>
      <div
        className={cn(
          FIELD,
          'h-[30px] flex-1 gap-[7px] rounded-[6px] px-1.5 text-[11.5px]/[14px]',
        )}
      >
        <Popover
          onOpenChange={(open) => {
            if (!open) cancelPicker();
          }}
        >
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label="选择描边颜色"
              className="size-[18px] shrink-0 cursor-pointer rounded-[5px] border border-black/[0.08] outline-none focus-visible:ring-1 focus-visible:ring-ring"
              style={{ backgroundColor: swatch }}
            />
          </PopoverTrigger>
          <PopoverContent
            ref={content}
            aria-label="描边颜色选择器"
            side="left"
            align="start"
            sideOffset={12}
            collisionPadding={8}
            className="w-[272px] max-h-[var(--radix-popover-content-available-height)] max-w-[var(--radix-popover-content-available-width)] overflow-auto rounded-[14px] p-0"
            onInteractOutside={() => {
              const focused = document.activeElement;
              if (
                focused instanceof HTMLInputElement &&
                content.current?.contains(focused)
              ) {
                focused.blur();
              }
            }}
          >
            <ColorPicker
              colors={[first ?? NEW_STROKE_COLOR, ...rest]}
              opacities={opacities}
              alphaLabel="描边颜色透明度滑块"
              resetKey={field.document}
              onPreview={previewPicker}
              onCommit={commitPicker}
              onCancel={cancelPicker}
            />
          </PopoverContent>
        </Popover>
        <input
          aria-label="描边颜色"
          aria-invalid={draft.invalid || undefined}
          value={draft.draft ?? value ?? ''}
          placeholder={value === undefined ? '混合' : undefined}
          spellCheck={false}
          onChange={draft.handleChange}
          onKeyDown={draft.handleKeyDown}
          onBlur={draft.handleBlur}
          className={INPUT}
        />
      </div>
      <StrokeNumber
        field={{
          ...field,
          cancel: () => {
            setRowDraft(null);
            field.cancel();
          },
        }}
        label="描边不透明度"
        suffix="%"
        previewedValue={
          activePickerDraft?.opacity === undefined
            ? undefined
            : activePickerDraft.opacity * 100
        }
        read={(target) => getStrokeOpacity(target) * 100}
        write={(target, value) =>
          changeStrokeOpacity(
            target,
            value === undefined ? undefined : value / 100,
          )
        }
        onPreviewValue={(value) =>
          setRowDraft({
            document: field.document,
            opacity: (value ?? 100) / 100,
          })
        }
      />
    </>
  );
}

function displayedStyle(stroke: StrokeV2) {
  if (stroke.style === 'dotted') return 'custom';
  return stroke.style ?? 'solid';
}

function dashValues(stroke: StrokeV2): [number, number] {
  const [segment = 4, gap = 4] = strokeDashPattern(stroke) ?? [];
  return [segment, gap];
}

function getWidth({ stroke, context }: StrokeTarget): number {
  return resolvedNumber(stroke.width, context.variables) ?? 1;
}

function StrokePreview({ target }: { target: StrokeTarget | undefined }) {
  const stroke = target?.stroke;
  const width = target === undefined ? 1 : Math.min(getWidth(target), 4);
  const position = stroke?.alignment ?? 'inner';
  const outline = width * 1.3;
  const inset =
    position === 'inner'
      ? outline / 2
      : position === 'outer'
        ? -outline / 2
        : 0;
  const dashes = stroke === undefined ? undefined : strokeDashPattern(stroke);
  const cap = stroke === undefined ? 'none' : strokeCap(stroke);
  return (
    <svg aria-hidden="true" className="size-[30px]" viewBox="0 0 30 30">
      {stroke?.enabled === false || width === 0 ? null : (
        <rect
          x={7 + inset}
          y={7 + inset}
          width={16 - 2 * inset}
          height={16 - 2 * inset}
          rx={5}
          fill="none"
          stroke="#B9B9C0"
          strokeWidth={outline}
          strokeDasharray={dashes?.join(' ')}
          strokeLinecap={cap === 'none' ? 'butt' : cap}
          strokeLinejoin={stroke?.join}
        />
      )}
    </svg>
  );
}

export function StrokeSection({
  document,
  contexts,
  onPreview,
  onCommit,
  onCancel,
}: StrokeSectionProps) {
  const targets = contexts.flatMap((context) =>
    context.element.stroke === undefined
      ? []
      : [{ context, stroke: context.element.stroke }],
  );
  const missing = contexts.filter(
    ({ element }) => element.stroke === undefined,
  );
  const value = <Value,>(read: (target: StrokeTarget) => Value) =>
    missing.length === 0 ? commonValue(targets.map(read)) : undefined;
  const preview = (edit: StrokeEdit) => {
    onPreview(
      previewsFor(contexts, (context) => {
        const stroke = context.element.stroke;
        const change = edit({ context, stroke: stroke ?? NEW_STROKE });
        return {
          stroke: stroke === undefined ? { ...NEW_STROKE, ...change } : change,
        };
      }),
    );
  };
  const apply = (edit: StrokeEdit) => {
    preview(edit);
    onCommit();
  };
  const field = {
    document,
    value,
    selectionKey: selectionKeyOf(contexts),
    preview,
    commit: onCommit,
    cancel: onCancel,
  };
  const add = () => {
    onPreview(previewsFor(missing, () => ({ stroke: NEW_STROKE })));
    onCommit();
  };
  const remove = () => {
    onPreview(
      previewsFor(
        targets.map(({ context }) => context),
        () => ({ stroke: undefined }),
      ),
    );
    onCommit();
  };
  const allHidden = targets.every(({ stroke }) => stroke.enabled === false);
  const VisibilityIcon = allHidden ? EyeOff : Eye;
  const style = value(({ stroke }) => displayedStyle(stroke));
  const toggleVisibility = () => {
    onPreview(
      previewsFor(
        targets.map(({ context }) => context),
        () => ({ stroke: { enabled: allHidden ? undefined : false } }),
      ),
    );
    onCommit();
  };

  return (
    <section
      data-testid="stroke-section"
      aria-label="描边"
      className="flex flex-col gap-[10px] border-b border-[#E9E9E9] p-3.5"
    >
      <div className="flex h-[22px] items-center justify-between">
        <h2 className="text-[13px]/[16px] font-medium text-[#1C1C1F]">描边</h2>
        <button
          type="button"
          aria-label="添加描边"
          disabled={missing.length === 0}
          onClick={add}
          className={cn(ACTION, 'size-[15px] text-[#54545A]')}
        >
          <Plus size={15} aria-hidden="true" />
        </button>
      </div>
      {targets.length === 0 ? null : (
        <>
          <div className="flex h-[34px] min-w-0 items-center gap-1">
            <StrokePaintFields field={field} contexts={contexts} />
            <button
              type="button"
              aria-label={allHidden ? '显示描边' : '隐藏描边'}
              onClick={toggleVisibility}
              className={cn(ACTION, 'size-[15px] text-[#9A9AA0]')}
            >
              <VisibilityIcon size={15} aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-label="移除描边"
              onClick={remove}
              className={cn(ACTION, 'size-3.5 text-[#9A9AA0]')}
            >
              <Minus size={14} aria-hidden="true" />
            </button>
          </div>
          <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_30px] items-center gap-x-2 gap-y-[10px]">
            <span className={CAPTION}>位置</span>
            <span className={CAPTION}>粗细</span>
            <span />
            <StrokeSelect
              label="描边位置"
              options={POSITIONS}
              value={value(({ stroke }) => stroke.alignment ?? 'center')}
              onChange={(alignment) => apply(() => ({ alignment }))}
            />
            <StrokeNumber
              field={field}
              label="描边粗细"
              prefix="W"
              read={getWidth}
              write={(_, width) => ({ width })}
            />
            <StrokePreview
              target={contexts.length === 1 ? targets[0] : undefined}
            />
          </div>
          <div className={TWO_COLUMNS}>
            <span className={CAPTION}>连接</span>
            <span className={CAPTION}>端点</span>
            <StrokeSelect
              label="描边连接"
              options={JOINS}
              value={value(({ stroke }) => stroke.join ?? 'miter')}
              onChange={(join) => apply(() => ({ join }))}
            />
            <StrokeSelect
              label="描边端点"
              options={CAPS}
              value={value(({ stroke }) => strokeCap(stroke))}
              onChange={(cap) => apply(() => ({ cap }))}
            />
          </div>
          <span className={CAPTION}>样式</span>
          <StrokeSelect
            label="描边样式"
            options={STYLES}
            value={style}
            onChange={(style) =>
              apply(
                ({ stroke }): Partial<StrokeV2> => ({
                  style,
                  ...(style === 'dashed' &&
                  stroke.style !== 'dashed' &&
                  stroke.dash === undefined
                    ? { dash: [...DEFAULT_DASH_PATTERN] }
                    : {}),
                }),
              )
            }
          />
          {style === 'dashed' ? (
            <div className={TWO_COLUMNS}>
              <span className={CAPTION}>线段</span>
              <span className={CAPTION}>间隔</span>
              <StrokeNumber
                field={field}
                label="描边线段"
                prefix="D"
                read={({ stroke }) => dashValues(stroke)[0]}
                write={({ stroke }, value) => ({
                  dash: [
                    value ?? DEFAULT_DASH_PATTERN[0],
                    dashValues(stroke)[1],
                  ],
                })}
              />
              <StrokeNumber
                field={field}
                label="描边间隔"
                prefix="G"
                read={({ stroke }) => dashValues(stroke)[1]}
                write={({ stroke }, value) => ({
                  dash: [
                    dashValues(stroke)[0],
                    value ?? DEFAULT_DASH_PATTERN[1],
                  ],
                })}
              />
            </div>
          ) : null}
          {style === 'custom' ? (
            <>
              <span className={CAPTION}>线段和间隔</span>
              <StrokeText
                field={field}
                label="线段和间隔"
                value={value(({ stroke }) =>
                  (
                    strokeDashPattern(stroke) ?? DEFAULT_CUSTOM_DASH_PATTERN
                  ).join(', '),
                )}
                parse={parsePattern}
                write={({ stroke }, dashPattern) =>
                  stroke.style === 'dotted'
                    ? { style: 'custom', cap: strokeCap(stroke), dashPattern }
                    : { dashPattern }
                }
              />
            </>
          ) : null}
        </>
      )}
    </section>
  );
}
