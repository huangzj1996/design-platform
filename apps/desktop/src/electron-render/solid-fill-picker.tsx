import {
  hexColorAlphaPercent,
  hexColorRgb,
  normalizeHexColor,
  withHexColorAlpha,
  withHexColorRgb,
  type FillLayer,
} from '@design-ai/editor-core';
import { ChevronDown, Droplet, Image, Pipette } from 'lucide-react';
import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type ComponentProps,
  type PointerEvent,
} from 'react';
import { Separator } from '@/components/ui/separator';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { useDraftInput } from './use-draft-input';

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
  colors: readonly string[];
  resetKey: unknown;
  onPreview: (update: ColorUpdate) => void;
  onCommit: () => void;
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
  onPreview,
  onCommit,
  onCancel,
}: {
  label: string;
  value: number;
  max: number;
  background: string;
  alpha?: boolean;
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
  resetKey,
  onPreview,
  onCommit,
  onCancel,
}: ColorEditProps & { index: number }) {
  const values = colors.map((color) => colorChannels(color)[index]);
  const value = values[0];
  const mixed = values.some((current) => current !== value);
  const alpha = index === 3;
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
        onPreview((current) => {
          if (alpha) return withHexColorAlpha(current, next * 100) ?? current;
          const rgb = colorChannels(current).slice(0, 3);
          rgb[index] = next;
          return withHexColorRgb(current, '#' + rgb.map(byteHex).join(''));
        }),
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
      value={draft ?? (mixed ? '' : String(Math.round(value * 1000) / 1000))}
      onChange={handleChange}
      onKeyDown={handleKeyDown}
      onBlur={handleBlur}
      className={FIELD_CLASS}
    />
  );
}

function PickerHexField({
  colors,
  resetKey,
  onPreview,
  onCommit,
  onCancel,
}: ColorEditProps) {
  const color = colors[0];
  const mixed = colors.some((current) => current !== color);
  const { draft, invalid, handleChange, handleKeyDown, handleBlur } =
    useDraftInput<string>({
      resetKey,
      parse: (text) => {
        const hex = normalizeHexColor(text);
        return hex === undefined
          ? { status: 'invalid' }
          : { status: 'valid', value: hex };
      },
      onPreview: (next) =>
        onPreview((current) =>
          next.length === 9 ? next : withHexColorRgb(current, next),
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

function FillTypeIcon({ type }: { type: FillLayer['type'] }) {
  if (type === 'color') {
    return <span className="size-3.5 rounded-[3px] bg-current" />;
  }
  if (type === 'image') return <Image size={15} aria-hidden="true" />;
  return (
    <svg
      aria-hidden="true"
      width="15"
      height="15"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.3"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <rect x="2" y="2" width="12" height="12" rx="2" />
      <path
        d={
          type === 'gradient'
            ? 'M3 13 13 3M3 9l6-6m-2 10 6-6'
            : 'm3.5 11 3-3.5L9 10l3.5-4.5'
        }
      />
    </svg>
  );
}

const FILL_TYPES = [
  ['color', '纯色'],
  ['gradient', '渐变'],
  ['image', '图片'],
  ['shader', '着色器'],
] as const;

interface SolidFillPickerProps extends ColorEditProps {
  number: number;
  onTypeChange: (type: FillLayer['type']) => void;
}

export function SolidFillPicker({
  number,
  colors,
  resetKey,
  onTypeChange,
  onPreview,
  onCommit,
  onCancel,
}: SolidFillPickerProps) {
  const color = colors[0];
  const rgb = hexColorRgb(color);
  const [format, setFormat] = useState<Format>('RGBA');
  const [picked, setPicked] = useState<{ rgb: string; hsv: Hsv }>();
  const hsv = picked?.rgb === rgb ? picked.hsv : colorHsv(rgb);
  const alpha = hexColorAlphaPercent(color);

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

  const fieldProps = { colors, resetKey, onPreview, onCommit, onCancel };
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
    <>
      <div className="flex items-center gap-2.5 px-4 pt-4 pb-2.5">
        <div
          role="group"
          aria-label="填充类型"
          className="flex h-[30px] min-w-0 flex-1 gap-[3px] rounded-lg bg-[#F1F1F2] p-[3px]"
        >
          {FILL_TYPES.map(([type, label]) => {
            const tab = (
              <button
                key={type}
                type="button"
                aria-label={label}
                aria-pressed={type === 'color'}
                onClick={() => {
                  if (type !== 'color') onTypeChange(type);
                }}
                className="flex min-w-0 flex-1 cursor-pointer items-center justify-center rounded-md text-[#75757C] aria-pressed:bg-white aria-pressed:text-[#1C1C1F] aria-pressed:shadow-[inset_0_0_0_1px_#E7E7EA]"
              >
                <FillTypeIcon type={type} />
              </button>
            );
            return type === 'color' ? (
              <Tooltip key={type}>
                <TooltipTrigger asChild>{tab}</TooltipTrigger>
                <TooltipContent
                  side="top"
                  sideOffset={25}
                  className="relative grid h-7 w-[58px] place-items-center overflow-visible bg-[#1C1C1F] p-0 text-[11.5px] text-white after:absolute after:top-full after:left-1/2 after:-translate-x-1/2 after:border-x-4 after:border-x-transparent after:border-t-[6px] after:border-t-[#1C1C1F] data-[side=bottom]:after:top-auto data-[side=bottom]:after:bottom-full data-[side=bottom]:after:rotate-180"
                >
                  颜色
                </TooltipContent>
              </Tooltip>
            ) : (
              tab
            );
          })}
        </div>
        <button
          type="button"
          aria-label="混合模式"
          disabled
          className="shrink-0 text-[#75757C]"
        >
          <Droplet size={16} />
        </button>
      </div>
      <Separator className="bg-[#EFEFF1]" />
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
          label={'第 ' + number + ' 层颜色透明度'}
          value={alpha}
          max={100}
          background="linear-gradient(to right, transparent, white)"
          alpha
          onPreview={(percent) =>
            onPreview(
              (current) => withHexColorAlpha(current, percent) ?? current,
            )
          }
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
              onChange={(event) =>
                setFormat(event.currentTarget.value as Format)
              }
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
    </>
  );
}
