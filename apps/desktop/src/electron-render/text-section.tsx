import {
  resolveVariableValue,
  type DesignDocument,
  type DesignElement,
} from '@design-ai/design-schema';
import type { ElementPreview } from '@design-ai/editor-core';
import {
  ALargeSmall,
  ArrowDownToLine,
  ArrowUpToLine,
  Baseline,
  ChevronDown,
  FoldVertical,
  MoveHorizontal,
  TextAlignCenter,
  TextAlignEnd,
  TextAlignJustify,
  TextAlignStart,
  type LucideIcon,
} from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import { ControlTooltip } from '@/components/control-tooltip';
import { cn } from '@/lib/utils';
import { useNumberDraft, type NumberDraftOptions } from './number-draft';
import {
  previewsFor,
  resolvedNumber,
  roundDimension,
  selectionKeyOf,
  type PropertyRuleContext,
} from './property-context';
import { useDraftInput } from './use-draft-input';

type TextElement = Extract<DesignElement, { type: 'text' }>;
type TextStyle = TextElement['textStyle'];
type TextContext = PropertyRuleContext & { element: TextElement };

const FONT_FAMILIES = ['Inter', 'Arial', 'Georgia', 'monospace'];
const DEFAULT_FONT = 'sans-serif';
const FONT_WEIGHTS = [
  [100, '极细'],
  [200, '特细'],
  [300, '细体'],
  [400, '常规'],
  [500, '中等'],
  [600, '半粗'],
  [700, '粗体'],
  [800, '特粗'],
  [900, '极粗'],
] as const;

const HORIZONTAL_ALIGNMENTS = [
  { value: 'left', label: '左对齐', icon: TextAlignStart },
  { value: 'center', label: '水平居中', icon: TextAlignCenter },
  { value: 'right', label: '右对齐', icon: TextAlignEnd },
  { value: 'justify', label: '两端对齐', icon: TextAlignJustify },
] as const;
const VERTICAL_ALIGNMENTS = [
  { value: 'top', label: '顶部对齐', icon: ArrowUpToLine },
  { value: 'middle', label: '垂直居中', icon: FoldVertical },
  { value: 'bottom', label: '底部对齐', icon: ArrowDownToLine },
] as const;

const FIELD_CLASS =
  'flex h-8 min-w-0 items-center rounded-lg bg-muted text-[12px]/[15px] text-[#1C1C1F] focus-within:ring-1 focus-within:ring-ring focus-within:ring-inset';
const INPUT_CLASS =
  'w-full min-w-0 bg-transparent p-0 outline-none placeholder:text-[#75757C]';
const COLUMN_LABEL_CLASS = 'text-[11px]/[13px] text-[#8C8C91]';

interface TextSectionProps {
  document: DesignDocument;
  contexts: readonly PropertyRuleContext[];
  onPreview: (previews: readonly ElementPreview[]) => void;
  onCommit: () => void;
  onCancel: () => void;
}

function isTextContext(context: PropertyRuleContext): context is TextContext {
  return context.element.type === 'text';
}

function commonValue<T>(values: readonly T[]) {
  const value = values[0];
  return values.every((candidate) => candidate === value) ? value : undefined;
}

function TextSelect({
  label,
  testId,
  value,
  onChange,
  children,
}: {
  label: string;
  testId: string;
  value: string | undefined;
  onChange: (value: string) => void;
  children: ReactNode;
}) {
  return (
    <div className={cn(FIELD_CLASS, 'relative')}>
      <select
        aria-label={label}
        data-testid={testId}
        value={value ?? 'mixed'}
        onChange={(event) => onChange(event.currentTarget.value)}
        className="size-full min-w-0 cursor-pointer appearance-none truncate rounded-lg bg-transparent pr-8 pl-2.5 outline-none"
      >
        {value === undefined ? (
          <option value="mixed" disabled>
            混合
          </option>
        ) : null}
        {children}
      </select>
      <ChevronDown
        aria-hidden="true"
        size={14}
        className="pointer-events-none absolute right-2.5 text-[#9A9AA0]"
      />
    </div>
  );
}

function TextNumberField({
  icon: Icon,
  description,
  onFinish,
  ...options
}: NumberDraftOptions & {
  icon: LucideIcon;
  description?: string;
  onFinish?: () => void;
}) {
  const { invalid, inputProps } = useNumberDraft(options);
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <ControlTooltip content={description ?? options.label}>
        <label
          data-invalid={invalid || undefined}
          className={cn(
            FIELD_CLASS,
            'gap-1.5 px-[9px] data-invalid:ring-1 data-invalid:ring-destructive data-invalid:ring-inset',
          )}
        >
          <Icon
            size={12}
            className="shrink-0 text-[#A5A5AB]"
            aria-hidden="true"
          />
          <input
            {...inputProps}
            aria-description={description}
            autoFocus={onFinish !== undefined}
            onFocus={
              onFinish === undefined
                ? undefined
                : (event) => event.currentTarget.select()
            }
            onBlur={() => {
              inputProps.onBlur();
              onFinish?.();
            }}
            className={cn(
              INPUT_CLASS,
              'appearance-none [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none',
              options.placeholder === 'Auto' && 'placeholder:text-[#1C1C1F]',
            )}
          />
        </label>
      </ControlTooltip>
      {invalid ? (
        <span
          data-testid={`${options.testId}-invalid`}
          className="text-[11px]/[14px] text-destructive"
        >
          请输入有效数值
        </span>
      ) : null}
    </div>
  );
}

/** Drafts for custom font names and multiline text content. */
function TextStringField({
  label,
  testId,
  value,
  committedKey,
  multiline = false,
  onPreview,
  onCommit,
  onCancel,
  onFinish,
}: {
  label: string;
  testId: string;
  value: string | undefined;
  committedKey: DesignDocument;
  multiline?: boolean;
  onPreview: (value: string) => void;
  onCommit: () => void;
  onCancel: () => void;
  onFinish?: () => void;
}) {
  const { draft, handleChange, handleKeyDown, handleBlur } = useDraftInput({
    resetKey: committedKey,
    multiline,
    parse: (value) => ({ status: 'valid', value }),
    onPreview,
    onCommit,
    onCancel,
  });
  const props = {
    'aria-label': label,
    'data-testid': testId,
    value: draft ?? value ?? '',
    placeholder: value === undefined ? '混合' : undefined,
    onChange: handleChange,
    onKeyDown: handleKeyDown,
    onBlur: () => {
      handleBlur();
      onFinish?.();
    },
  };

  if (multiline) {
    return (
      <textarea
        {...props}
        rows={3}
        className={cn(
          FIELD_CLASS,
          INPUT_CLASS,
          'h-auto resize-none px-[9px] py-2',
        )}
      />
    );
  }
  return (
    <input
      {...props}
      autoFocus
      onFocus={(event) => event.currentTarget.select()}
      className={cn(FIELD_CLASS, INPUT_CLASS, 'px-2.5')}
    />
  );
}

function AlignmentButtons<Value extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly { value: Value; label: string; icon: LucideIcon }[];
  value: Value | undefined;
  onChange?: (value: Value) => void;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div className={cn(COLUMN_LABEL_CLASS, 'flex justify-between gap-1')}>
        <span>{label}</span>
        {value === undefined ? <span>混合</span> : null}
      </div>
      <div
        role="group"
        aria-label={`${label}对齐`}
        aria-description={value === undefined ? '混合' : undefined}
        className="flex h-8 gap-[3px] rounded-lg bg-[#F1F1F2] p-[3px]"
      >
        {options.map(({ value: choice, label: name, icon: Icon }) => (
          <ControlTooltip
            key={choice}
            content={onChange ? name : `${name}（暂不可编辑）`}
            disabledClassName="flex flex-1"
          >
            <button
              type="button"
              aria-label={name}
              aria-pressed={value === choice}
              disabled={onChange === undefined}
              onClick={() => onChange?.(choice)}
              className="flex min-w-0 flex-1 items-center justify-center rounded-md text-[#75757C] enabled:cursor-pointer enabled:hover:bg-white/70 aria-pressed:bg-white aria-pressed:text-[#1C1C1F] aria-pressed:shadow-[0_1px_2px_#00000016,inset_0_0_0_1px_#E7E7EA]"
            >
              <Icon size={14} aria-hidden="true" />
            </button>
          </ControlTooltip>
        ))}
      </div>
    </div>
  );
}

/** Fixed axes start at the current rendered size, including bound dimensions. */
function textGrowthPatch(
  context: TextContext,
  growth: TextStyle['textGrowth'],
) {
  if (growth === undefined || growth === 'auto') {
    return { textGrowth: growth, width: undefined, height: undefined };
  }
  const { width, height } = context.element.textStyle;
  const fixedWidth =
    resolvedNumber(width, context.variables) === undefined
      ? roundDimension(context.resolvedWidth)
      : width;
  if (growth === 'fixed-width') {
    return { textGrowth: growth, width: fixedWidth, height: undefined };
  }
  return {
    textGrowth: growth,
    width: fixedWidth,
    height:
      resolvedNumber(height, context.variables) === undefined
        ? roundDimension(context.resolvedHeight)
        : height,
  };
}

function TextFields({
  document,
  contexts,
  onPreview,
  onCommit,
  onCancel,
}: Omit<TextSectionProps, 'contexts'> & { contexts: readonly TextContext[] }) {
  const [customField, setCustomField] = useState<'font' | 'weight' | null>(
    null,
  );
  const styles = contexts.map(({ element }) => element.textStyle);
  const strings = (key: 'fontFamily' | 'content') =>
    contexts.map(({ element, variables }) =>
      resolveVariableValue(element.textStyle[key], variables),
    );
  const numbers = (key: 'fontSize' | 'fontWeight' | 'lineHeight') =>
    contexts.map(({ element, variables }) =>
      resolvedNumber(element.textStyle[key], variables),
    );
  const font = commonValue(
    strings('fontFamily').map((value) =>
      typeof value === 'string' ? value : DEFAULT_FONT,
    ),
  );
  const weight = commonValue(
    numbers('fontWeight').map((value) => value ?? 400),
  );
  const defaultWeight = styles.every(
    ({ fontWeight }) => fontWeight === undefined,
  );
  const size = commonValue(numbers('fontSize').map((value) => value ?? 16));
  const lineHeights = numbers('lineHeight');
  const lineHeight = commonValue(lineHeights.map((value) => value ?? 1.2));
  const alignment = commonValue(
    styles.map((style) => style.textAlign ?? 'left'),
  );
  const growth = commonValue(styles.map((style) => style.textGrowth ?? ''));
  const content = commonValue(strings('content'));
  const preview = (patch: Partial<TextStyle>) => {
    onPreview(previewsFor(contexts, () => ({ textStyle: patch })));
  };
  const commit = (patch: Partial<TextStyle>) => {
    preview(patch);
    onCommit();
  };
  const draftProps = {
    committedKey: document,
    onCommit,
    onCancel,
  };
  const numberDraftProps = {
    ...draftProps,
    observedKey: selectionKeyOf(contexts),
  };
  // A custom name can contain any characters, including the menu's action value.
  const customFontChoice = font === 'custom' ? 'custom-font' : 'custom';

  return (
    <>
      {customField === 'font' ? (
        <TextStringField
          {...draftProps}
          label="自定义字体"
          testId="property-fontFamily-custom"
          value={font}
          onPreview={(value) => preview({ fontFamily: value || undefined })}
          onFinish={() => setCustomField(null)}
        />
      ) : (
        <TextSelect
          label="字体"
          testId="property-fontFamily"
          value={font === DEFAULT_FONT ? '' : font}
          onChange={(value) => {
            if (value === customFontChoice) setCustomField('font');
            else commit({ fontFamily: value || undefined });
          }}
        >
          <option value="">{DEFAULT_FONT}</option>
          {font !== undefined &&
          font !== DEFAULT_FONT &&
          !FONT_FAMILIES.includes(font) ? (
            <option value={font}>{font}</option>
          ) : null}
          {FONT_FAMILIES.map((family) => (
            <option key={family} value={family}>
              {family}
            </option>
          ))}
          <option value={customFontChoice}>自定义…</option>
        </TextSelect>
      )}

      <div className="grid grid-cols-2 gap-2">
        {customField === 'weight' ? (
          <TextNumberField
            {...numberDraftProps}
            icon={ALargeSmall}
            label="自定义字重"
            testId="property-fontWeight-custom"
            value={weight}
            placeholder={weight === undefined ? '混合' : undefined}
            min={1}
            max={1000}
            step={1}
            integer
            onPreviewValue={(value) => preview({ fontWeight: value })}
            onFinish={() => setCustomField(null)}
          />
        ) : (
          <TextSelect
            label="字重"
            testId="property-fontWeight"
            value={defaultWeight ? 'default' : weight?.toString()}
            onChange={(value) => {
              if (value === 'custom') setCustomField('weight');
              else
                commit({
                  fontWeight: value === 'default' ? undefined : Number(value),
                });
            }}
          >
            {weight !== undefined &&
            !FONT_WEIGHTS.some(([value]) => value === weight) ? (
              <option value={weight}>{weight}</option>
            ) : null}
            {FONT_WEIGHTS.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
            <option value="default">
              {defaultWeight ? '常规' : '默认（常规）'}
            </option>
            <option value="custom">自定义…</option>
          </TextSelect>
        )}
        <TextNumberField
          {...numberDraftProps}
          icon={ALargeSmall}
          label="字号"
          description="字号（px）"
          testId="property-fontSize"
          value={size}
          placeholder={size === undefined ? '混合' : undefined}
          min={1}
          onPreviewValue={(value) => preview({ fontSize: value })}
        />
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div className="flex min-w-0 flex-col gap-1.5">
          <span className={COLUMN_LABEL_CLASS}>行高</span>
          <TextNumberField
            {...numberDraftProps}
            icon={Baseline}
            label="行高"
            description="行高（字号倍数）"
            testId="property-lineHeight"
            value={
              lineHeights.every((value) => value === undefined)
                ? undefined
                : lineHeight
            }
            placeholder={lineHeight === undefined ? '混合' : 'Auto'}
            min={0.01}
            step="any"
            onPreviewValue={(value) => preview({ lineHeight: value })}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-1.5">
          <span className={COLUMN_LABEL_CLASS}>字间距</span>
          <ControlTooltip content="字间距暂不可编辑">
            <label
              className={cn(FIELD_CLASS, 'cursor-not-allowed gap-1.5 px-[9px]')}
            >
              <MoveHorizontal
                size={12}
                className="shrink-0 text-[#A5A5AB]"
                aria-hidden="true"
              />
              <input
                aria-label="字间距"
                aria-description="暂不可编辑"
                value="0"
                disabled
                className={cn(INPUT_CLASS, 'cursor-not-allowed')}
              />
            </label>
          </ControlTooltip>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <AlignmentButtons
          label="水平"
          value={alignment}
          options={HORIZONTAL_ALIGNMENTS}
          onChange={(value) => {
            if (alignment !== value) {
              commit({ textAlign: value === 'left' ? undefined : value });
            }
          }}
        />
        <AlignmentButtons
          label="垂直"
          value="top"
          options={VERTICAL_ALIGNMENTS}
        />
      </div>

      <div className="flex flex-col gap-1.5">
        <span className={COLUMN_LABEL_CLASS}>文案</span>
        <TextStringField
          {...draftProps}
          label="文案"
          testId="property-content"
          value={typeof content === 'string' ? content : undefined}
          multiline
          onPreview={(value) => preview({ content: value })}
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <span className={COLUMN_LABEL_CLASS}>文本自适应</span>
        <TextSelect
          label="文本自适应"
          testId="property-textGrowth"
          value={growth}
          onChange={(value) => {
            const next =
              value === '' ? undefined : (value as TextStyle['textGrowth']);
            onPreview(
              previewsFor(contexts, (context) => ({
                textStyle: textGrowthPatch(context, next),
              })),
            );
            onCommit();
          }}
        >
          <option value="">默认（自适应）</option>
          <option value="auto">自适应</option>
          <option value="fixed-width">固定宽度</option>
          <option value="fixed-width-height">固定宽高</option>
        </TextSelect>
      </div>
    </>
  );
}

export function TextSection({ contexts, ...props }: TextSectionProps) {
  const [collapsed, setCollapsed] = useState(false);
  const contentId = useId();
  if (contexts.length === 0 || !contexts.every(isTextContext)) return null;

  return (
    <section
      data-testid="property-group-text"
      data-property-group="text"
      className="text-section flex shrink-0 flex-col gap-2.5 border-b border-[#E9E9E9] p-3.5"
    >
      <button
        type="button"
        data-testid="property-group-text-toggle"
        aria-expanded={!collapsed}
        aria-controls={collapsed ? undefined : contentId}
        onClick={() => setCollapsed((value) => !value)}
        className="flex h-[18px] cursor-pointer items-center text-left text-[13px]/[16px] font-medium text-[#1C1C1F]"
      >
        文字
      </button>
      {collapsed ? null : (
        <div id={contentId} className="flex flex-col gap-2.5">
          <TextFields
            key={selectionKeyOf(contexts)}
            {...props}
            contexts={contexts}
          />
        </div>
      )}
    </section>
  );
}
