import {
  hexColorAlphaPercent,
  hexColorRgb,
  normalizeHexColor,
  withHexColorAlpha,
  withHexColorRgb,
} from '@design-ai/editor-core';
import { ChevronDown, Pipette } from 'lucide-react';
import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type ComponentProps,
  type PointerEvent,
} from 'react';
import { applyPickerHex, parseHexDraft } from '@/lib/color-draft-values';
import { cn } from '@/lib/utils';
import { useDraftInput } from '@/use-draft-input';

const CHANNEL_LABELS = [
  '红色通道',
  '绿色通道',
  '蓝色通道',
  '颜色透明度',
] as const;
const FIELD_CLASS =
  'h-8 min-w-0 rounded-lg bg-[#F4F4F5] px-[9px] text-[12px] text-[#1C1C1F] outline-none focus-visible:ring-1 focus-visible:ring-ring aria-invalid:ring-1 aria-invalid:ring-destructive';
const HUE_GRADIENT =
  'linear-gradient(to right, #f00, #f0f, #00f, #0ff, #0f0, #ff0, #f00)';

type ColorUpdate = (color: string) => string;
interface ColorEditProps {
  /** One HEX color per target. Use a single entry when editing one color. */
  colors: readonly [string, ...string[]];
  /** An optional separate opacity value per target, in the range 0–1. */
  opacities?: readonly number[];
  /** A stable identity that changes when the committed edit or target changes. */
  resetKey: unknown;
  /** Applies a color update and supplies the opacity when the edit sets it. */
  onPreview: (update: ColorUpdate, opacity?: number) => void;
  /** Commits the pending preview, if any. */
  onCommit: () => void;
  /** Discards the pending preview and restores the previous colors. */
  onCancel: () => void;
}
type Format = 'RGBA' | 'HEX';
type Hsv = { hue: number; saturation: number; value: number };

function colorChannels(color: string) {
  const hex = normalizeHexColor(color) ?? '#000000';
  return [
    Number.parseInt(hex.slice(1, 3), 16),
    Number.parseInt(hex.slice(3, 5), 16),
    Number.parseInt(hex.slice(5, 7), 16),
    hex.length === 9 ? Number.parseInt(hex.slice(7, 9), 16) / 255 : 1,
  ] as const;
}

function byteHex(value: number): string {
  return Math.round(value).toString(16).padStart(2, '0');
}

function colorHsv(color: string): Hsv {
  const [red, green, blue] = colorChannels(color);
  const max = Math.max(red, green, blue);
  const delta = max - Math.min(red, green, blue);
  const saturation = max === 0 ? 0 : delta / max;
  const value = max / 255;
  if (delta === 0) return { hue: 360, saturation, value };

  let sector: number;
  if (max === red) sector = (green - blue) / delta;
  else if (max === green) sector = 2 + (blue - red) / delta;
  else sector = 4 + (red - green) / delta;
  return { hue: (sector * 60 + 360) % 360 || 360, saturation, value };
}

function hsvRgb({ hue, saturation, value }: Hsv): string {
  const channel = (offset: number) => {
    const sector = (offset + hue / 60) % 6;
    const amount = Math.max(0, Math.min(sector, 4 - sector, 1));
    return byteHex(255 * value * (1 - saturation * amount));
  };
  return '#' + channel(5) + channel(3) + channel(1);
}

function unitInterval(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function PickerRange({
  label,
  value,
  max,
  background,
  alpha,
  step,
  onPreview,
  onCommit,
  onCancel,
}: {
  label: string;
  value: number;
  max: number;
  background: string;
  alpha?: boolean;
  step?: 'any';
  onPreview: (value: number) => void;
  onCommit: () => void;
  onCancel: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const commit = useEffectEvent(onCommit);
  useEffect(() => {
    const node = input.current;
    if (node === null) return;
    const handleChange = () => commit();
    node.addEventListener('change', handleChange);
    return () => node.removeEventListener('change', handleChange);
  }, []);

  return (
    <div
      className={cn(
        'relative h-4 rounded-lg',
        alpha &&
          'bg-white bg-[conic-gradient(#E4E4E7_25%,white_0_50%,#E4E4E7_0_75%,white_0)] bg-size-[16px_16px]',
      )}
    >
      <input
        ref={input}
        type="range"
        aria-label={label}
        min={0}
        max={max}
        step={step}
        value={value}
        onInput={(event) => onPreview(event.currentTarget.valueAsNumber)}
        onPointerCancel={onCancel}
        style={{ background }}
        className={cn(
          'block h-full w-full cursor-pointer appearance-none rounded-lg',
          '[&::-webkit-slider-thumb]:size-3.5 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full',
          alpha
            ? '[&::-webkit-slider-thumb]:bg-white [&::-webkit-slider-thumb]:shadow-[0_1px_4px_#00000045]'
            : '[&::-webkit-slider-thumb]:border-[2.5px] [&::-webkit-slider-thumb]:border-white [&::-webkit-slider-thumb]:bg-[#1C1C1F] [&::-webkit-slider-thumb]:shadow-[0_1px_4px_#00000059]',
        )}
      />
    </div>
  );
}

function ColorChannelField({
  index,
  colors,
  opacities,
  resetKey,
  onPreview,
  onCommit,
  onCancel,
}: ColorEditProps & { index: number }) {
  const alpha = index === 3;
  const values =
    alpha && opacities !== undefined
      ? opacities
      : colors.map((color) => colorChannels(color)[index]);
  const value = values[0];
  const mixed = values.some((current) => current !== value);
  const display =
    alpha && opacities !== undefined
      ? Number(value.toFixed(12))
      : Math.round(value * 1000) / 1000;
  const { draft, invalid, handleChange, handleKeyDown, handleBlur } =
    useDraftInput<number>({
      resetKey,
      parse: (text) => {
        const next = Number(text);
        return text.trim() !== '' &&
          Number.isFinite(next) &&
          next >= 0 &&
          (alpha ? next <= 1 : next <= 255 && Number.isInteger(next))
          ? { status: 'valid', value: next }
          : { status: 'invalid' };
      },
      onPreview: (next) =>
        onPreview(
          (current) => {
            if (alpha) return withHexColorAlpha(current, next * 100) ?? current;
            const rgb = colorChannels(current).slice(0, 3);
            rgb[index] = next;
            return withHexColorRgb(current, '#' + rgb.map(byteHex).join(''));
          },
          alpha ? next : undefined,
        ),
      onCommit,
      onCancel,
    });

  return (
    <input
      type="text"
      inputMode={alpha ? 'decimal' : 'numeric'}
      aria-label={CHANNEL_LABELS[index]}
      aria-invalid={invalid || undefined}
      placeholder={mixed ? '混合' : undefined}
      value={draft ?? (mixed ? '' : String(display))}
      onChange={handleChange}
      onKeyDown={handleKeyDown}
      onBlur={handleBlur}
      className={FIELD_CLASS}
    />
  );
}

function PickerHexField({
  colors,
  opacities,
  resetKey,
  onPreview,
  onCommit,
  onCancel,
}: ColorEditProps) {
  const values = colors.map((color, index) => {
    const opacity = opacities?.[index];
    return opacity === undefined
      ? color
      : (withHexColorAlpha(color, opacity * 100) ?? color);
  });
  const color = values[0];
  const mixed = values.some((current) => current !== color);
  const { draft, invalid, handleChange, handleKeyDown, handleBlur } =
    useDraftInput<string>({
      resetKey,
      parse: parseHexDraft,
      onPreview: (next) =>
        onPreview(
          (current) => applyPickerHex(current, next),
          next.length === 9 ? colorChannels(next)[3] : undefined,
        ),
      onCommit,
      onCancel,
    });

  return (
    <input
      aria-label="HEX 颜色"
      aria-invalid={invalid || undefined}
      placeholder={mixed ? '混合' : undefined}
      value={draft ?? (mixed ? '' : color)}
      spellCheck={false}
      onChange={handleChange}
      onKeyDown={handleKeyDown}
      onBlur={handleBlur}
      className={cn(FIELD_CLASS, 'w-full uppercase')}
    />
  );
}

export interface ColorPickerProps extends ColorEditProps {
  /** Accessible label for the alpha slider. */
  alphaLabel?: string;
}

export function ColorPicker({
  alphaLabel = '颜色透明度滑块',
  colors,
  opacities,
  resetKey,
  onPreview,
  onCommit,
  onCancel,
}: ColorPickerProps) {
  const color = colors[0];
  const rgb = hexColorRgb(color);
  const [format, setFormat] = useState<Format>('RGBA');
  const [picked, setPicked] = useState<{ rgb: string; hsv: Hsv }>();
  const hsv = picked?.rgb === rgb ? picked.hsv : colorHsv(rgb);
  const opacity = opacities?.[0];
  const alpha =
    opacity === undefined
      ? hexColorAlphaPercent(color)
      : Number((opacity * 100).toFixed(10));

  const previewHsv = (update: (current: Hsv) => Hsv) => {
    const next = update(hsv);
    const nextRgb = hsvRgb(next);
    setPicked({ rgb: nextRgb, hsv: next });
    onPreview((current) => {
      const currentRgb = hexColorRgb(current);
      return withHexColorRgb(
        current,
        currentRgb === rgb ? nextRgb : hsvRgb(update(colorHsv(currentRgb))),
      );
    });
  };

  const pickFromPlane = (event: PointerEvent<HTMLDivElement>) => {
    const { left, top, width, height } =
      event.currentTarget.getBoundingClientRect();
    if (width === 0 || height === 0) return;
    const saturation = unitInterval((event.clientX - left) / width);
    const value = 1 - unitInterval((event.clientY - top) / height);
    previewHsv((current) => ({ ...current, saturation, value }));
  };

  const fieldProps = {
    colors,
    opacities,
    resetKey,
    onPreview,
    onCommit,
    onCancel,
  };
  const planeProps: ComponentProps<'div'> = {
    tabIndex: 0,
    onPointerDown: (event) => {
      if (event.button !== 0 || !event.isPrimary) return;
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    onPointerMove: (event) => {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        pickFromPlane(event);
      }
    },
    onPointerUp: (event) => {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        pickFromPlane(event);
        onCommit();
      }
    },
    onPointerCancel: onCancel,
    onKeyDown: (event) => {
      const step = event.shiftKey ? 0.1 : 0.01;
      const saturation =
        event.key === 'ArrowRight'
          ? step
          : event.key === 'ArrowLeft'
            ? -step
            : 0;
      const value =
        event.key === 'ArrowUp' ? step : event.key === 'ArrowDown' ? -step : 0;
      if (saturation === 0 && value === 0) return;
      event.preventDefault();
      previewHsv((current) => ({
        ...current,
        saturation: unitInterval(current.saturation + saturation),
        value: unitInterval(current.value + value),
      }));
    },
    onKeyUp: (event) => {
      if (
        ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)
      )
        onCommit();
    },
    onBlur: onCommit,
  };

  return (
    <div className="flex flex-col gap-3 px-4 pt-3.5 pb-4">
      <div
        {...planeProps}
        role="slider"
        aria-label="色板"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(hsv.saturation * 100)}
        aria-valuetext={
          '饱和度 ' +
          Math.round(hsv.saturation * 100) +
          '%，明度 ' +
          Math.round(hsv.value * 100) +
          '%'
        }
        className="relative h-[196px] touch-none cursor-crosshair rounded-[10px]"
        style={{
          background:
            'linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, transparent), hsl(' +
            hsv.hue +
            ' 100% 50%)',
        }}
      >
        <span
          aria-hidden="true"
          className="pointer-events-none absolute size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-[2.5px] border-white shadow-[0_1px_4px_#00000059]"
          style={{
            left: hsv.saturation * 100 + '%',
            top: (1 - hsv.value) * 100 + '%',
          }}
        />
      </div>
      <PickerRange
        label="色相"
        value={Math.round(360 - hsv.hue)}
        max={360}
        background={HUE_GRADIENT}
        onPreview={(track) =>
          previewHsv((current) => ({ ...current, hue: 360 - track }))
        }
        onCommit={onCommit}
        onCancel={onCancel}
      />
      <PickerRange
        label={alphaLabel}
        value={alpha}
        max={100}
        background="linear-gradient(to right, transparent, white)"
        alpha
        step={opacity === undefined ? undefined : 'any'}
        onPreview={(percent) => {
          const value = Math.round(percent);
          onPreview(
            (current) => withHexColorAlpha(current, value) ?? current,
            value / 100,
          );
        }}
        onCommit={onCommit}
        onCancel={onCancel}
      />
      <div className="flex items-center gap-2">
        <button
          type="button"
          aria-label="吸管"
          disabled
          className="flex size-8 items-center justify-center rounded-lg bg-[#F4F4F5] text-[#54545A]"
        >
          <Pipette size={15} />
        </button>
        <label className="relative h-8 w-[68px]">
          <select
            aria-label="颜色格式"
            value={format}
            onChange={(event) => setFormat(event.currentTarget.value as Format)}
            className="h-full w-full cursor-pointer appearance-none rounded-lg bg-[#F4F4F5] pl-2.5 text-[12px] text-[#1C1C1F]"
          >
            <option value="RGBA">RGBA</option>
            <option value="HEX">HEX</option>
          </select>
          <ChevronDown
            aria-hidden="true"
            size={13}
            className="pointer-events-none absolute top-[9.5px] right-2.5 text-[#75757C]"
          />
        </label>
      </div>
      {format === 'RGBA' ? (
        <div className="grid grid-cols-4 gap-2">
          {CHANNEL_LABELS.map((label, index) => (
            <ColorChannelField key={label} index={index} {...fieldProps} />
          ))}
        </div>
      ) : (
        <PickerHexField {...fieldProps} />
      )}
    </div>
  );
}
