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
import {
  ChevronDown,
  CircleDashed,
  Droplet,
  type LucideIcon,
} from 'lucide-react';
import { useRef, type ReactNode } from 'react';
import { PopoverContent } from '@/components/ui/popover';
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

interface ShadowSettingsProps {
  document: DesignDocument;
  shadow: ShadowEffect;
  label: string;
  icon: LucideIcon;
  restoreFocus: boolean;
  onClose: () => void;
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

export function ShadowSettings({
  document: design,
  shadow,
  label,
  icon: Icon,
  restoreFocus,
  onClose,
  onPreview,
  onCommit,
  onCancel,
}: ShadowSettingsProps) {
  const content = useRef<HTMLDivElement>(null);
  const color = String(resolveVariableValue(shadow.color, design.variables));
  const rgb = hexColorRgb(color);
  const colorDraft = useDraftInput<string>({
    resetKey: design,
    parse: (text) => {
      const value = normalizeHexColor(text);
      return value?.length === 7
        ? { status: 'valid', value }
        : { status: 'invalid' };
    },
    onPreview: (value) => onPreview({ color: withHexColorRgb(color, value) }),
    onCommit,
    onCancel,
  });
  const numberOptions = {
    observedKey: shadow,
    committedKey: design,
    step: 'any',
    onCommit,
    onCancel,
  } as const;

  return (
    <PopoverContent
      ref={content}
      data-testid="shadow-settings"
      aria-label={`${label}设置`}
      side="left"
      align="start"
      sideOffset={30}
      collisionPadding={8}
      onCloseAutoFocus={(event) => {
        if (!restoreFocus) event.preventDefault();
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
      <div className={ROW}>
        <button
          type="button"
          aria-label={`收起${label}设置`}
          onClick={onClose}
          className={`${FIELD} flex-1 cursor-pointer px-[9px] text-left text-[12px] text-[#1C1C1F]`}
        >
          <Icon
            size={13}
            className="shrink-0 text-[#54545A]"
            aria-hidden="true"
          />
          <span className="flex-1">{label}</span>
          <ChevronDown
            size={13}
            className="text-[#9A9AA0]"
            aria-hidden="true"
          />
        </button>
        <label className="relative flex size-[30px] shrink-0 items-center justify-center text-[#9A9AA0] focus-within:outline-1 focus-within:outline-ring">
          <Droplet size={15} aria-hidden="true" />
          <input
            type="color"
            aria-label="选择阴影颜色"
            ref={(input) => {
              if (input === null) return;
              input.value = rgb;
              // The picker emits input events while adjusting the color.
              // Commit once when the native change event confirms the choice.
              const choose = () => {
                onPreview({ color: withHexColorRgb(color, input.value) });
                onCommit();
              };
              input.addEventListener('change', choose);
              return () => input.removeEventListener('change', choose);
            }}
            className="absolute inset-0 size-full cursor-pointer opacity-0"
          />
        </label>
      </div>

      <Separator className="bg-[#EFEFF1]" />

      <div className={ROW}>
        <span className={LABEL}>颜色</span>
        <label className={`${FIELD} flex-1 px-1.5`}>
          <span
            aria-hidden="true"
            className="size-[18px] shrink-0 rounded-full"
            style={{ backgroundColor: rgb }}
          />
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
        </label>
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
              value === undefined ? undefined : withHexColorAlpha(rgb, value);
            if (nextColor !== undefined) onPreview({ color: nextColor });
            else onCancel();
          }}
        />
      </div>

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
    </PopoverContent>
  );
}
