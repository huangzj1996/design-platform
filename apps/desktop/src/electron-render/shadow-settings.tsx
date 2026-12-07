import {
  resolveVariableValue,
  type DesignDocument,
  type EffectV2,
} from '@design-ai/design-schema';
import {
  hexColorAlphaPercent,
  hexColorRgb,
  normalizeHexColor,
  withHexColorAlpha,
  withHexColorRgb,
} from '@design-ai/editor-core';
import { PopoverAnchor } from '@radix-ui/react-popover';
import { CircleDashed, Droplet } from 'lucide-react';
import { useRef, useState, type ReactNode, type RefObject } from 'react';
import { ColorPicker } from '@/components/color-picker';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import { Separator } from '@/components/ui/separator';
import { useNumberDraft, type NumberDraftOptions } from './number-draft';
import { resolvedNumber } from './property-context';
import { useDraftInput } from './use-draft-input';

export type ShadowEffect = Extract<
  EffectV2,
  { type: 'drop_shadow' | 'inner_shadow' }
>;

const ROW = 'flex h-[30px] shrink-0 items-center gap-1.5';
const LABEL = 'shrink-0 text-[11.5px] text-[#8C8C91]';
const FIELD =
  'flex h-full min-w-0 items-center gap-1.5 rounded-lg bg-[#F4F4F5]';
const INPUT =
  'w-full min-w-0 appearance-none bg-transparent text-[11.5px] text-[#1C1C1F] outline-offset-2 focus-visible:outline-1 focus-visible:outline-ring [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none';
const PREFIX = 'shrink-0 text-[11px] text-[#9A9AA0]';
const COLOR_SWATCH = 'size-[18px] shrink-0 rounded-full';
const COLOR_ACTION =
  'relative flex size-[30px] shrink-0 items-center justify-center text-[#9A9AA0] focus-within:outline-1 focus-within:outline-ring';

interface ShadowSettingsProps {
  document: DesignDocument;
  shadow: ShadowEffect;
  label: string;
  restoreFocus: boolean;
  typePicker: ReactNode;
  onPreview: (changes: Partial<ShadowEffect>) => void;
  onCommit: () => void;
  onCancel: () => void;
}

function ShadowNumberField({
  className,
  prefix,
  suffix,
  ...options
}: NumberDraftOptions & {
  className: string;
  prefix?: ReactNode;
  suffix?: ReactNode;
}) {
  const { inputProps } = useNumberDraft(options);
  return (
    <label className={`${FIELD} ${className} px-2`}>
      {prefix}
      <input {...inputProps} className={INPUT} />
      {suffix}
    </label>
  );
}

export function ShadowSettings(props: ShadowSettingsProps) {
  const content = useRef<HTMLDivElement>(null);

  return (
    <PopoverContent
      ref={content}
      data-testid="shadow-settings"
      aria-label={`${props.label}设置`}
      side="left"
      align="start"
      sideOffset={30}
      collisionPadding={8}
      onCloseAutoFocus={(event) => {
        if (!props.restoreFocus) event.preventDefault();
      }}
      onEscapeKeyDown={(event) => {
        if (
          event.target instanceof HTMLInputElement &&
          (event.target.type === 'number' || event.target.type === 'text') &&
          content.current?.contains(event.target)
        ) {
          event.preventDefault();
        }
      }}
      onInteractOutside={() => {
        const focused = document.activeElement;
        if (
          focused instanceof HTMLInputElement &&
          content.current?.contains(focused)
        ) {
          focused.blur();
        }
      }}
      className="flex w-[259px] max-h-[var(--radix-popover-content-available-height)] max-w-[var(--radix-popover-content-available-width)] flex-col gap-2.5 overflow-auto rounded-[14px] border-0 bg-white p-3.5 shadow-[0_6px_22px_#00000014] inset-ring inset-ring-[#ECECEE]"
    >
      <ShadowSettingsFields {...props} settingsContent={content} />
    </PopoverContent>
  );
}

interface ShadowColorPreview {
  document: DesignDocument;
  color: string;
  source: 'field' | 'picker';
}

function ShadowSettingsFields({
  document: design,
  shadow,
  typePicker,
  onPreview,
  onCommit,
  onCancel,
  settingsContent,
}: Omit<ShadowSettingsProps, 'label' | 'restoreFocus'> & {
  settingsContent: RefObject<HTMLDivElement | null>;
}) {
  const pickerContent = useRef<HTMLDivElement>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const pending = useRef<ShadowColorPreview>(null);
  const [preview, setPreview] = useState<ShadowColorPreview | null>(null);
  const committedColor =
    normalizeHexColor(
      String(resolveVariableValue(shadow.color, design.variables)),
    ) ?? '#000000';
  const color = preview?.document === design ? preview.color : committedColor;
  const rgb = hexColorRgb(color);
  const hasColorPicker = shadow.type === 'drop_shadow';

  const previewColor = (
    nextColor: string,
    source: ShadowColorPreview['source'],
  ) => {
    const next = { document: design, color: nextColor, source };
    pending.current = next;
    setPreview(next);
    onPreview({ color: nextColor });
  };
  const finishColor = (
    source: ShadowColorPreview['source'],
    finish: () => void,
  ) => {
    const current = pending.current;
    if (current?.document !== design || current.source !== source) return;
    pending.current = null;
    setPreview(null);
    finish();
  };
  const cancelField = () => finishColor('field', onCancel);
  const commitField = () => finishColor('field', onCommit);
  const cancelPicker = () => finishColor('picker', onCancel);
  const changePickerOpen = (open: boolean) => {
    setPickerOpen(open);
    if (!open) cancelPicker();
  };
  const colorDraft = useDraftInput<string>({
    resetKey: design,
    parse: (text) => {
      const value = normalizeHexColor(text);
      return value?.length === 7
        ? { status: 'valid', value }
        : { status: 'invalid' };
    },
    onPreview: (value) =>
      previewColor(withHexColorRgb(committedColor, value), 'field'),
    onCommit: commitField,
    onCancel: cancelField,
  });
  const numberOptions = {
    observedKey: shadow,
    committedKey: design,
    step: 'any',
    onCommit,
    onCancel,
  } as const;

  return (
    <Popover open={pickerOpen} onOpenChange={changePickerOpen}>
      <div className={ROW}>
        {typePicker}
        {hasColorPicker ? (
          <button
            type="button"
            aria-label="打开外阴影颜色选择器"
            aria-haspopup="dialog"
            aria-expanded={pickerOpen}
            onClick={() => changePickerOpen(!pickerOpen)}
            className={`${COLOR_ACTION} cursor-pointer`}
          >
            <Droplet size={15} aria-hidden="true" />
          </button>
        ) : (
          <label className={COLOR_ACTION}>
            <Droplet size={15} aria-hidden="true" />
            <input
              type="color"
              aria-label="选择阴影颜色"
              ref={(input) => {
                if (input === null) return;
                input.value = rgb;
                // Commit once when the native picker confirms the choice.
                const choose = () => {
                  onPreview({
                    color: withHexColorRgb(committedColor, input.value),
                  });
                  onCommit();
                };
                input.addEventListener('change', choose);
                return () => input.removeEventListener('change', choose);
              }}
              className="absolute inset-0 size-full cursor-pointer opacity-0"
            />
          </label>
        )}
      </div>

      <Separator className="bg-[#EFEFF1]" />

      <PopoverAnchor asChild>
        <div className={ROW}>
          <span className={LABEL}>颜色</span>
          <div className={`${FIELD} flex-1 px-1.5`}>
            {hasColorPicker ? (
              <PopoverTrigger asChild>
                <button
                  type="button"
                  aria-label="选择外阴影颜色"
                  className={`${COLOR_SWATCH} cursor-pointer focus-visible:outline-1 focus-visible:outline-ring`}
                  style={{ backgroundColor: rgb }}
                />
              </PopoverTrigger>
            ) : (
              <span
                aria-hidden="true"
                className={COLOR_SWATCH}
                style={{ backgroundColor: rgb }}
              />
            )}
            <input
              type="text"
              aria-label="阴影颜色"
              aria-invalid={colorDraft.invalid || undefined}
              value={colorDraft.draft ?? rgb.slice(1).toUpperCase()}
              onChange={colorDraft.handleChange}
              onKeyDown={colorDraft.handleKeyDown}
              onBlur={colorDraft.handleBlur}
              className={INPUT}
            />
          </div>
          <ShadowNumberField
            {...numberOptions}
            label="阴影不透明度"
            testId="shadow-opacity"
            value={hexColorAlphaPercent(color)}
            min={0}
            max={100}
            step={1}
            integer
            className="w-[54px] shrink-0"
            suffix={
              <span className="shrink-0 text-[10px] text-[#9A9AA0]">%</span>
            }
            onPreviewValue={(value) => {
              const nextColor =
                value === undefined
                  ? undefined
                  : withHexColorAlpha(committedColor, value);
              if (nextColor !== undefined) previewColor(nextColor, 'field');
              else cancelField();
            }}
            onCommit={commitField}
            onCancel={cancelField}
          />
        </div>
      </PopoverAnchor>

      {hasColorPicker ? (
        <PopoverContent
          ref={pickerContent}
          aria-label="外阴影颜色选择器"
          side="left"
          align="start"
          sideOffset={22}
          collisionPadding={8}
          className="w-[272px] max-h-[var(--radix-popover-content-available-height)] max-w-[var(--radix-popover-content-available-width)] overflow-auto rounded-[14px] p-0"
          onEscapeKeyDown={(event) => {
            if (
              event.target instanceof HTMLInputElement &&
              (event.target.type === 'text' ||
                event.target.type === 'number') &&
              (pickerContent.current?.contains(event.target) ||
                settingsContent.current?.contains(event.target))
            ) {
              event.preventDefault();
            }
          }}
          onInteractOutside={(event) => {
            const focused = document.activeElement;
            if (
              focused instanceof HTMLInputElement &&
              pickerContent.current?.contains(focused)
            ) {
              focused.blur();
            }
            if (
              event.target instanceof Node &&
              settingsContent.current?.contains(event.target)
            ) {
              event.preventDefault();
            }
          }}
        >
          <ColorPicker
            colors={[color]}
            resetKey={design}
            alphaLabel="阴影颜色透明度滑块"
            onPreview={(update) => {
              const current = pending.current;
              const base =
                current?.document === design && current.source === 'picker'
                  ? current.color
                  : committedColor;
              previewColor(update(base), 'picker');
            }}
            onCommit={() => finishColor('picker', onCommit)}
            onCancel={cancelPicker}
          />
        </PopoverContent>
      ) : null}

      <div className={ROW}>
        <span className={LABEL}>偏移</span>
        <ShadowNumberField
          {...numberOptions}
          label="阴影 X 偏移"
          testId="shadow-offset-x"
          value={resolvedNumber(shadow.offsetX, design.variables)}
          className="flex-1"
          prefix={<span className={PREFIX}>X</span>}
          onPreviewValue={(offsetX) => {
            if (offsetX === undefined) onCancel();
            else onPreview({ offsetX });
          }}
        />
        <ShadowNumberField
          {...numberOptions}
          label="阴影 Y 偏移"
          testId="shadow-offset-y"
          value={resolvedNumber(shadow.offsetY, design.variables)}
          className="flex-1"
          prefix={<span className={PREFIX}>Y</span>}
          onPreviewValue={(offsetY) => {
            if (offsetY === undefined) onCancel();
            else onPreview({ offsetY });
          }}
        />
      </div>

      <div className={ROW}>
        <span className={LABEL}>模糊</span>
        <ShadowNumberField
          {...numberOptions}
          label="阴影模糊"
          testId="shadow-blur"
          value={resolvedNumber(shadow.blurRadius, design.variables)}
          min={0}
          className="flex-1"
          prefix={
            <CircleDashed
              size={12}
              className="shrink-0 text-[#A5A5AB]"
              aria-hidden="true"
            />
          }
          onPreviewValue={(blurRadius) => {
            if (blurRadius === undefined) onCancel();
            else onPreview({ blurRadius });
          }}
        />
      </div>
    </Popover>
  );
}
