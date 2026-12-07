import {
  resolveVariableValue,
  type DesignVariables,
} from '@design-ai/design-schema';
import {
  hexColorAlphaPercent,
  hexColorRgb,
  addGradientStop,
  normalizeHexColor,
  removeGradientStop,
  setGradientStop,
  setMeshPoint,
  withHexColorAlpha,
  type FillLayer,
  type GradientFillLayer,
  type GradientType,
  type MeshGradientFillLayer,
} from '@design-ai/editor-core';
import { meshGradientImageUrl } from '@design-ai/editor-core/leafer';
import { Minus, Plus } from 'lucide-react';
import { useMemo, useRef, useState, type ReactNode } from 'react';
import { ColorPicker } from '@/components/color-picker';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { applyPickerHex, parseHexDraft } from '@/lib/color-draft-values';
import { cn } from '@/lib/utils';
import { displayNumber } from './lib/format';
import { resolvedNumber } from './property-context';
import { useDraftInput, type DraftParseResult } from './use-draft-input';

export const GRADIENT_TYPE_LABELS: Readonly<Record<GradientType, string>> = {
  linear: '线性',
  radial: '径向',
  angular: '角度',
  mesh: '网格',
};
const CHECKER_CLASS =
  'bg-white bg-[conic-gradient(#E4E4E7_25%,white_0_50%,#E4E4E7_0_75%,white_0)] bg-size-[12px_12px]';
const FIELD_CLASS =
  'flex h-7 min-w-0 items-center rounded-md bg-[#F4F4F5] text-[11px]/[13px] text-[#1C1C1F]';

type FillTransform = (layers: FillLayer[]) => FillLayer[];
type ColorUpdate = (color: string) => string;
type GeometricGradient = Exclude<GradientFillLayer, MeshGradientFillLayer>;
type ResolvedStop = { offset: number; color: string };

interface PickerEdits {
  resetKey: unknown;
  onCommit: () => void;
  onCancel: () => void;
}

function resolvedColor(value: unknown, variables: Readonly<DesignVariables>) {
  const result = resolveVariableValue(value, variables);
  return typeof result === 'string'
    ? (normalizeHexColor(result) ?? '#000000')
    : '#000000';
}

function resolvedStops(
  layer: GeometricGradient,
  variables: Readonly<DesignVariables>,
): ResolvedStop[] {
  return layer.stops.map((stop) => ({
    offset: resolvedNumber(stop.offset, variables) ?? 0,
    color: resolvedColor(stop.color, variables),
  }));
}

function gradientPreviewBackground(
  layer: GradientFillLayer,
  variables: Readonly<DesignVariables>,
): string | undefined {
  if (layer.gradientType === 'mesh') {
    const image = meshGradientImageUrl(layer, variables);
    return image === undefined ? undefined : `url("${image}")`;
  }
  const stops = resolvedStops(layer, variables);
  return `linear-gradient(90deg, ${stops.map(({ offset, color }) => `${color} ${offset * 100}%`).join(', ')})`;
}

export function GradientPreviewPaint({
  layer,
  variables,
  className,
}: {
  layer: GradientFillLayer;
  variables: Readonly<DesignVariables>;
  className: string;
}) {
  const backgroundImage = useMemo(
    () => gradientPreviewBackground(layer, variables),
    [layer, variables],
  );
  return (
    <span
      aria-hidden="true"
      className={cn('block bg-size-[100%_100%]', className)}
      style={{ backgroundImage }}
    />
  );
}

function GradientPreview({
  layer,
  variables,
  children,
}: {
  layer: GradientFillLayer;
  variables: Readonly<DesignVariables>;
  children?: ReactNode;
}) {
  return (
    <div className="relative h-10">
      <div
        aria-hidden="true"
        className={cn(
          CHECKER_CLASS,
          'absolute inset-x-0 top-[7px] h-[26px] overflow-hidden rounded-md',
        )}
      >
        <GradientPreviewPaint
          layer={layer}
          variables={variables}
          className="size-full"
        />
      </div>
      {children}
    </div>
  );
}

function percentDraft(
  text: string,
  min: number,
  max: number,
): DraftParseResult<number> {
  const numberText = text.trim().replace(/%$/, '');
  const parsed = Number(numberText);
  if (
    numberText.trim() === '' ||
    !Number.isFinite(parsed) ||
    parsed < min * 100 ||
    parsed > max * 100
  ) {
    return { status: 'invalid' };
  }
  return { status: 'valid', value: parsed / 100 };
}

function GradientField<T>({
  label,
  value,
  parse,
  onPreview,
  resetKey,
  onCommit,
  onCancel,
  className,
  inputMode,
  unit,
  swatch,
}: PickerEdits & {
  label: string;
  value: string | undefined;
  parse: (text: string) => DraftParseResult<T>;
  onPreview: (value: T) => void;
  className?: string;
  inputMode?: 'decimal';
  unit?: '%';
  swatch?: ReactNode;
}) {
  const { draft, invalid, handleChange, handleKeyDown, handleBlur } =
    useDraftInput({ resetKey, parse, onPreview, onCommit, onCancel });

  return (
    <div className={cn(FIELD_CLASS, className)}>
      {swatch}
      <input
        aria-label={label}
        aria-invalid={invalid || undefined}
        inputMode={inputMode}
        placeholder={value === undefined ? '混合' : undefined}
        spellCheck={false}
        value={draft ?? value ?? ''}
        onChange={handleChange}
        onKeyDown={handleKeyDown}
        onBlur={handleBlur}
        className={cn(
          'min-w-0 bg-transparent outline-none focus-visible:ring-1 focus-visible:ring-ring aria-invalid:ring-1 aria-invalid:ring-destructive',
          unit === undefined
            ? 'w-full uppercase'
            : 'max-w-full field-sizing-content',
        )}
      />
      {unit === undefined || (draft ?? '').trim().endsWith('%') ? null : (
        <span aria-hidden="true" className="shrink-0">
          {unit}
        </span>
      )}
    </div>
  );
}

function commonValue<T>(values: readonly (T | undefined)[]): T | undefined {
  return values.every((value) => value === values[0]) ? values[0] : undefined;
}

function GradientPercentField({
  values,
  min = 0,
  max = 1,
  ...props
}: PickerEdits & {
  label: string;
  values: readonly (number | undefined)[];
  onPreview: (value: number) => void;
  min?: number;
  max?: number;
  className?: string;
}) {
  const value = commonValue(values);
  return (
    <GradientField
      {...props}
      value={value === undefined ? undefined : displayNumber(value * 100)}
      parse={(text) => percentDraft(text, min, max)}
      inputMode="decimal"
      unit="%"
    />
  );
}

function GradientColorSwatch({
  label,
  colors,
  resetKey,
  onPreview,
  onCommit,
  onCancel,
}: PickerEdits & {
  label: string;
  colors: readonly (string | undefined)[];
  onPreview: (update: ColorUpdate) => void;
}) {
  const content = useRef<HTMLDivElement>(null);
  const [color = '#000000', ...otherColors] = colors;

  return (
    <Popover
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={label}
          className="size-3.5 shrink-0 cursor-pointer rounded-[3px] shadow-[inset_0_0_0_1px_#00000025] focus-within:ring-1 focus-within:ring-ring"
          style={{ backgroundColor: color }}
        />
      </PopoverTrigger>
      <PopoverContent
        ref={content}
        aria-label={label}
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
          colors={[
            color,
            ...otherColors.filter((value) => value !== undefined),
          ]}
          resetKey={resetKey}
          onPreview={onPreview}
          onCommit={onCommit}
          onCancel={onCancel}
        />
      </PopoverContent>
    </Popover>
  );
}

function GradientColorFields({
  label,
  colors,
  onPreviewColor,
  onPreviewPickerColor,
  ...edits
}: PickerEdits & {
  label: string;
  colors: readonly (string | undefined)[];
  onPreviewColor: (update: ColorUpdate) => void;
  onPreviewPickerColor: (update: ColorUpdate) => void;
}) {
  const hex = commonValue(
    colors.map((color) =>
      color === undefined ? undefined : hexColorRgb(color).slice(1),
    ),
  );
  const alpha = commonValue(
    colors.map((color) =>
      color === undefined ? undefined : hexColorAlphaPercent(color),
    ),
  );
  return (
    <>
      <GradientField<string>
        {...edits}
        label={`${label} HEX`}
        value={hex}
        parse={parseHexDraft}
        onPreview={(hex) =>
          onPreviewColor((color) => applyPickerHex(color, hex))
        }
        className="gap-1.5 px-1.5"
        swatch={
          <GradientColorSwatch
            {...edits}
            label={`${label} 颜色`}
            colors={colors}
            onPreview={onPreviewPickerColor}
          />
        }
      />
      <GradientField
        {...edits}
        label={`${label} 透明度`}
        value={alpha === undefined ? undefined : String(alpha)}
        parse={(text) => percentDraft(text, 0, 1)}
        onPreview={(value) =>
          onPreviewColor(
            (color) => withHexColorAlpha(color, value * 100) ?? color,
          )
        }
        inputMode="decimal"
        unit="%"
        className="gap-0.5 px-1.5 [&>span]:text-[9.5px] [&>span]:text-[#9A9AA0]"
      />
    </>
  );
}

function GradientStopHandle({
  label,
  stop,
  min,
  max,
  active,
  onActivate,
  onPreview,
  onCommit,
  onCancel,
}: {
  label: string;
  stop: ResolvedStop;
  min: number;
  max: number;
  active: boolean;
  onActivate: () => void;
  onPreview: (offset: number) => void;
  onCommit: () => void;
  onCancel: () => void;
}) {
  const drag = useRef<{ x: number; offset: number; width: number } | null>(
    null,
  );
  const clamp = (offset: number) => Math.max(min, Math.min(max, offset));

  return (
    <button
      type="button"
      role="slider"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(stop.offset * 100)}
      aria-valuetext={`${displayNumber(stop.offset * 100)}%`}
      aria-disabled={min > max}
      onPointerDown={(event) => {
        if (event.button !== 0 || !event.isPrimary || min > max) return;
        const width = event.currentTarget.parentElement?.clientWidth ?? 0;
        if (width === 0) return;
        drag.current = { x: event.clientX, offset: stop.offset, width };
        onActivate();
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        const start = drag.current;
        if (!start || !event.currentTarget.hasPointerCapture(event.pointerId))
          return;
        const next = clamp(
          Math.round(
            (start.offset + (event.clientX - start.x) / start.width) * 1000,
          ) / 1000,
        );
        if (event.clientX === start.x) onCancel();
        else onPreview(next);
      }}
      onPointerUp={() => {
        if (drag.current === null) return;
        drag.current = null;
        onCommit();
      }}
      onLostPointerCapture={() => {
        if (drag.current === null) return;
        drag.current = null;
        onCancel();
      }}
      onFocus={onActivate}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          if (!drag.current) return;
          event.preventDefault();
          event.stopPropagation();
          drag.current = null;
          onCancel();
          return;
        }
        const step = event.shiftKey ? 0.1 : 0.01;
        const next = {
          ArrowLeft: stop.offset - step,
          ArrowDown: stop.offset - step,
          ArrowRight: stop.offset + step,
          ArrowUp: stop.offset + step,
          Home: min,
          End: max,
        }[event.key];
        if (typeof next !== 'number' || min > max) return;
        event.preventDefault();
        event.stopPropagation();
        const offset = clamp(Math.round(next * 1000) / 1000);
        onPreview(offset);
      }}
      onKeyUp={(event) => {
        if (
          [
            'ArrowLeft',
            'ArrowRight',
            'ArrowUp',
            'ArrowDown',
            'Home',
            'End',
          ].includes(event.key)
        ) {
          event.stopPropagation();
          onCommit();
        }
      }}
      onBlur={onCommit}
      className={cn(
        'absolute top-0 size-4 -translate-x-1/2 touch-none rounded-sm border-solid aria-disabled:cursor-default',
        active
          ? 'z-10 cursor-ew-resize border-[2.5px] border-white shadow-[0_1px_4px_#00000045]'
          : 'cursor-ew-resize border-[1.5px] border-[#E1E1E5] shadow-[0_1px_4px_#00000028]',
      )}
      style={{ left: `${stop.offset * 100}%`, backgroundColor: stop.color }}
    />
  );
}

interface GradientFillPickerProps extends PickerEdits {
  layer: GradientFillLayer;
  layers: readonly GradientFillLayer[];
  number: number;
  storageIndex: number;
  variables: Readonly<DesignVariables>;
  onTypeChange: (type: GradientType) => void;
  onPreviewEdit: (transform: FillTransform) => void;
  onPreviewColorPickerEdit: (transform: FillTransform) => void;
  onCommitEdit: (transform: FillTransform) => void;
}

function GradientStops({
  layer,
  layers,
  number,
  storageIndex,
  variables,
  onPreviewEdit,
  onPreviewColorPickerEdit,
  onCommitEdit,
  ...edits
}: Omit<GradientFillPickerProps, 'layer' | 'layers' | 'onTypeChange'> & {
  layer: GeometricGradient;
  layers: readonly GeometricGradient[];
}) {
  const [active, setActive] = useState(0);
  const stopsByLayer = layers.map((current) =>
    resolvedStops(current, variables),
  );
  const stops = stopsByLayer[0];
  const addAllowed = stopsByLayer.every(
    (current) => current.length === stops.length,
  );
  const removeAllowed = stopsByLayer.every((current) => current.length > 2);

  const addStop = () => {
    const offsets = [0, ...stops.map((stop) => stop.offset), 1];
    let stopIndex = 0;
    for (let index = 1; index < offsets.length - 1; index++) {
      if (
        offsets[index + 1] - offsets[index] >
        offsets[stopIndex + 1] - offsets[stopIndex]
      ) {
        stopIndex = index;
      }
    }
    onCommitEdit((stack) =>
      addGradientStop(stack, storageIndex, stopIndex, variables),
    );
  };
  const stopEdits = stops.map((stop, index) => {
    const lower = Math.max(
      ...stopsByLayer.map((current) => current[index - 1]?.offset ?? 0),
    );
    const upper = Math.min(
      ...stopsByLayer.map((current) => current[index + 1]?.offset ?? 1),
    );
    const offsets = stopsByLayer.map((current) => current.at(index)?.offset);
    return {
      stop,
      lower,
      upper,
      label: `第 ${number} 层色标 ${index + 1}`,
      offsets,
      colors: stopsByLayer.map((current) => current.at(index)?.color),
      move: (offset: number) => {
        if (offsets.every((value) => value === undefined || value === offset))
          return;
        onPreviewEdit((stack) =>
          setGradientStop(stack, storageIndex, index, { offset }),
        );
      },
      changeColor(update: ColorUpdate): FillTransform {
        return (stack) => {
          const current = stack[storageIndex];
          if (current?.type !== 'gradient' || current.gradientType === 'mesh')
            return stack;
          const stop = current.stops[index];
          if (stop === undefined) return stack;
          const color = resolvedColor(stop.color, variables);
          return setGradientStop(stack, storageIndex, index, {
            color: update(color),
          });
        };
      },
    };
  });

  return (
    <>
      <GradientPreview layer={layer} variables={variables}>
        <div className="absolute inset-x-2 top-0">
          {stopEdits.map(({ stop, lower, upper, label, move }, index) => (
            <GradientStopHandle
              key={index}
              label={`${label} 滑块`}
              stop={stop}
              min={lower}
              max={upper}
              active={Math.min(active, stops.length - 1) === index}
              onActivate={() => setActive(index)}
              onPreview={move}
              onCommit={edits.onCommit}
              onCancel={edits.onCancel}
            />
          ))}
        </div>
      </GradientPreview>
      <div className="flex h-5 items-center justify-between text-[11px]/[13px] text-[#8C8C91]">
        <span>色标</span>
        <button
          type="button"
          aria-label="添加色标"
          disabled={!addAllowed}
          className="text-[#75757C] enabled:cursor-pointer"
          onClick={addStop}
        >
          <Plus size={14} />
        </button>
      </div>
      <div className="flex flex-col gap-1.5">
        {stopEdits.map(
          (
            { label, lower, upper, offsets, colors, move, changeColor },
            index,
          ) => (
            <div
              key={index}
              className="grid grid-cols-[52px_minmax(0,1fr)_44px_13px] items-center gap-1.5"
            >
              <GradientPercentField
                {...edits}
                label={`${label} 位置`}
                values={offsets}
                min={lower}
                max={upper}
                onPreview={move}
                className="px-2"
              />
              <GradientColorFields
                {...edits}
                label={label}
                colors={colors}
                onPreviewColor={(update) => onPreviewEdit(changeColor(update))}
                onPreviewPickerColor={(update) =>
                  onPreviewColorPickerEdit(changeColor(update))
                }
              />
              <button
                type="button"
                aria-label={`删除${label}`}
                disabled={!removeAllowed || offsets.includes(undefined)}
                className="text-[#75757C] enabled:cursor-pointer"
                onClick={() =>
                  onCommitEdit((stack) =>
                    removeGradientStop(stack, storageIndex, index),
                  )
                }
              >
                <Minus size={13} />
              </button>
            </div>
          ),
        )}
      </div>
    </>
  );
}

function MeshPoints({
  layer,
  layers,
  number,
  storageIndex,
  variables,
  onPreviewEdit,
  onPreviewColorPickerEdit,
  ...edits
}: Omit<
  GradientFillPickerProps,
  'layer' | 'layers' | 'onTypeChange' | 'onCommitEdit'
> & {
  layer: MeshGradientFillLayer;
  layers: readonly MeshGradientFillLayer[];
}) {
  return (
    <>
      <GradientPreview layer={layer} variables={variables} />
      <div className="flex flex-col gap-1.5">
        {layer.points.flatMap((row, rowIndex) =>
          row.map((_, columnIndex) => {
            const label = `第 ${number} 层网格点 ${rowIndex + 1}-${columnIndex + 1}`;
            const points = layers.map(
              (current) => current.points[rowIndex]?.[columnIndex],
            );
            const colors = points.map((point) =>
              point === undefined
                ? undefined
                : resolvedColor(point.color, variables),
            );
            const changeColor =
              (update: ColorUpdate): FillTransform =>
              (stack) => {
                const current = stack[storageIndex];
                const point =
                  current?.type === 'gradient' &&
                  current.gradientType === 'mesh'
                    ? current.points[rowIndex]?.[columnIndex]
                    : undefined;
                if (point === undefined) return stack;
                return setMeshPoint(
                  stack,
                  storageIndex,
                  rowIndex,
                  columnIndex,
                  {
                    color: update(resolvedColor(point.color, variables)),
                  },
                );
              };
            return (
              <div
                key={`${rowIndex}-${columnIndex}`}
                className="grid grid-cols-[42px_42px_minmax(0,1fr)_44px] items-center gap-1.5"
              >
                {(['x', 'y'] as const).map((axis) => (
                  <GradientPercentField
                    {...edits}
                    key={axis}
                    label={`${label} ${axis.toUpperCase()}`}
                    values={points.map((point) =>
                      resolvedNumber(point?.[axis], variables),
                    )}
                    onPreview={(value) =>
                      onPreviewEdit((stack) =>
                        setMeshPoint(
                          stack,
                          storageIndex,
                          rowIndex,
                          columnIndex,
                          { [axis]: value },
                        ),
                      )
                    }
                    className="px-1"
                  />
                ))}
                <GradientColorFields
                  {...edits}
                  label={label}
                  colors={colors}
                  onPreviewColor={(update) =>
                    onPreviewEdit(changeColor(update))
                  }
                  onPreviewPickerColor={(update) =>
                    onPreviewColorPickerEdit(changeColor(update))
                  }
                />
              </div>
            );
          }),
        )}
      </div>
    </>
  );
}

export function GradientFillPicker({
  layer,
  layers,
  onTypeChange,
  onCommitEdit,
  ...props
}: GradientFillPickerProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const label = `第 ${props.number} 层渐变类型`;
  return (
    <div className="flex flex-col gap-3 px-4 pt-3.5 pb-4">
      <Select
        value={layer.gradientType}
        open={menuOpen}
        onOpenChange={setMenuOpen}
        onValueChange={(type) => onTypeChange(type as GradientType)}
      >
        <SelectTrigger
          variant="inspector"
          aria-label={label}
          data-testid={`fill-gradient-type-${props.number}`}
          className="w-full bg-[#F4F4F5] [&_svg]:size-[13px] [&_svg]:text-[#75757C]"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent
          position="popper"
          align="start"
          sideOffset={12}
          className="min-w-(--radix-select-trigger-width) rounded-[10px] bg-white shadow-[0_8px_24px_#0000001A] inset-ring inset-ring-[#ECECEE] data-[side=bottom]:translate-y-0 data-[side=top]:translate-y-0 data-[state=closed]:animate-none data-[state=open]:animate-none [&_[data-radix-select-viewport]]:p-1.5"
        >
          <SelectGroup className="flex flex-col gap-0.5">
            {Object.entries(GRADIENT_TYPE_LABELS).map(([type, text]) => (
              <SelectItem
                key={type}
                value={type}
                className="h-[34px] rounded-md py-0 pr-7 pl-2.5 text-[12px]/[15px] text-[#1C1C1F] focus:bg-[#F1F1F2] focus:text-[#1C1C1F] data-[state=checked]:bg-[#F1F1F2] [&_[data-slot=select-item-indicator]]:right-2.5 [&_svg]:size-[13px] [&_svg]:text-[#1C1C1F]"
              >
                {text}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
      <div className={cn('flex flex-col gap-3', menuOpen && 'hidden')}>
        {layer.gradientType === 'mesh' ? (
          <MeshPoints
            {...props}
            layer={layer}
            layers={layers.filter((current) => current.gradientType === 'mesh')}
          />
        ) : (
          <GradientStops
            {...props}
            key={layer.gradientType}
            layer={layer}
            layers={layers.filter((current) => current.gradientType !== 'mesh')}
            onCommitEdit={onCommitEdit}
          />
        )}
      </div>
      {menuOpen ? <div aria-hidden="true" className="h-[154px]" /> : null}
    </div>
  );
}
