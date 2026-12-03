import {
  resolveVariableValue,
  type DesignElement,
  type DesignVariables,
} from '@design-ai/design-schema';
import {
  DEFAULT_IMAGE_FIT_MODE,
  IMAGE_FIT_MODES,
  SHADER_UNIFORM_TYPES,
  addShaderUniform,
  addSolidFillLayer,
  cloneFillLayers,
  fillStructure,
  hexColorRgb,
  moveFillLayer,
  normalizeHexColor,
  removeFillLayer,
  removeShaderUniform,
  renameShaderUniform,
  resolveShaderUniforms,
  sameFillStructure,
  setFillLayerColor,
  setFillLayerImageMode,
  setFillLayerImageUrl,
  setFillLayerOpacity,
  setFillLayerShaderUrl,
  setFillLayerType,
  setGradientFillType,
  setGradientPoint,
  setGradientRadius,
  setGradientRotation,
  setGradientStop,
  setMeshPoint,
  setShaderUniformComponent,
  setShaderUniformType,
  setShaderUniformValue,
  shaderUniformTypeOfValue,
  withHexColorRgb,
  type ElementPreview,
  type FillLayer,
  type GradientFillLayer,
  type GradientType,
  type ImageFillLayer,
  type ImageFitMode,
  type ShaderFillLayer,
  type ShaderUniformType,
  type ShaderUniformValue,
} from '@design-ai/editor-core';
import { Eye, GripVertical, ImagePlus, Minus, Plus } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ControlTooltip } from '@/components/control-tooltip';
import {
  RowDropIndicator,
  type RowDropPosition,
} from '@/components/row-drop-indicator';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import { elementLabel } from './element-labels';
import { CONTROL_CLASS, INPUT_CLASS, UNIT_CLASS } from './inspector-styles';
import { displayNumber } from './lib/format';
import { SolidFillPicker } from './solid-fill-picker';
import { useDraftInput, type DraftParseResult } from './use-draft-input';

const FILL_SECTION_CLASS =
  'flex flex-col gap-0.5 border-b border-[#E9E9E9] py-3.5';
const FILL_HEADER_CLASS =
  'flex h-[22px] items-center justify-between px-3.5 text-[13px]/[16px] font-medium text-[#1C1C1F] not-last:mb-2';
const FILL_FIELD_CLASS =
  'flex h-[30px] min-w-0 items-center rounded-md bg-[#F4F4F5] px-1.5 text-[11.5px]/[14px] text-[#1C1C1F] focus-within:ring-1 focus-within:ring-ring';
const FILL_ROW_ACTION_CLASS =
  'flex shrink-0 items-center justify-center text-[#9A9AA0] group-hover/fill:text-[#3A3A40]';
const ROW_HEADER_CLASS = 'flex items-center justify-between gap-1';
const LAYER_KIND_CLASS = 'text-[11px] font-medium text-[#777777]';
const ROW_CONTROLS_CLASS = 'flex min-w-0 items-center gap-1';
const SWATCH_CLASS =
  'size-6 shrink-0 cursor-pointer rounded border border-[#D5D9E0] p-0 [&::-webkit-color-swatch]:rounded-sm [&::-webkit-color-swatch]:border-0 [&::-webkit-color-swatch-wrapper]:p-0';
const HEX_CLASS = `${INPUT_CLASS} min-w-0 flex-1 font-mono uppercase`;
const PERCENT_LABEL_CLASS =
  'flex min-w-0 flex-1 items-center gap-1 rounded border border-[#E4E4E4] bg-white px-1.5';
const PERCENT_INPUT_CLASS =
  'min-w-0 flex-1 bg-transparent py-0.5 text-[12px] text-[#171717] outline-none';
const ICON_BUTTON_CLASS =
  'flex size-5 shrink-0 cursor-pointer items-center justify-center rounded text-[#6B7280] hover:bg-[#ECEDEF] disabled:cursor-not-allowed disabled:opacity-40';
const ADD_BUTTON_CLASS =
  'flex size-5 shrink-0 cursor-pointer items-center justify-center rounded text-[#6B7280] hover:bg-[#ECEDEF]';

const SELECT_CLASS =
  'min-w-0 flex-1 cursor-pointer rounded border border-[#E4E4E4] bg-white px-1.5 py-0.5 text-[11px] text-[#333333] outline-none';
const SMALL_BUTTON_CLASS =
  'flex shrink-0 cursor-pointer items-center gap-1 rounded border border-[#E4E4E4] bg-white px-1.5 py-0.5 text-[11px] whitespace-nowrap text-[#555555] hover:bg-[#ECEDEF]';
const FILL_ERROR_CLASS = 'text-[10px] text-destructive';

const IMAGE_FIT_LABELS: Readonly<Record<ImageFitMode, string>> = {
  cover: '裁剪填充',
  contain: '完整显示',
  stretch: '拉伸',
};

const GRADIENT_TYPE_LABELS: Readonly<Record<GradientType, string>> = {
  linear: '线性',
  radial: '径向',
  angular: '角度',
  mesh: '网格',
};

const GRADIENT_TYPE_OPTIONS: readonly GradientType[] = [
  'linear',
  'radial',
  'angular',
  'mesh',
];

const SHADER_UNIFORM_TYPE_LABELS: Readonly<Record<ShaderUniformType, string>> =
  {
    number: '数值',
    boolean: '布尔',
    vector2: '二维向量',
    vector3: '三维向量',
    vector4: '四维向量',
  };

const SHADER_UNIFORM_VECTOR_SIZE: Readonly<Record<ShaderUniformType, number>> =
  {
    number: 1,
    boolean: 1,
    vector2: 2,
    vector3: 3,
    vector4: 4,
  };

const VECTOR_COMPONENT_LABELS = ['X', 'Y', 'Z', 'W'] as const;

/** Resolved color of one solid fill layer, or undefined for other layer types. */
function resolvedColor(
  layer: FillLayer,
  variables: Readonly<DesignVariables>,
): string | undefined {
  if (layer.type !== 'color') {
    return undefined;
  }
  const value = resolveVariableValue(layer.color, variables);
  return typeof value === 'string' ? value : layer.color;
}

/** Resolved numeric value, or undefined when it is missing or bound away. */
function resolvedNumber(
  value: unknown,
  variables: Readonly<DesignVariables>,
): number | undefined {
  const resolved = resolveVariableValue(value, variables);
  return typeof resolved === 'number' ? resolved : undefined;
}

/** Resolved color used by a gradient stop or mesh vertex. */
function resolvedFillColor(
  value: unknown,
  variables: Readonly<DesignVariables>,
): string {
  const resolved = resolveVariableValue(value, variables);
  return typeof resolved === 'string' ? resolved : '#000000';
}

/** Resolved string value, or undefined when it is missing or bound away. */
function resolvedStringValue(
  value: unknown,
  variables: Readonly<DesignVariables>,
): string | undefined {
  const resolved = resolveVariableValue(value, variables);
  return typeof resolved === 'string' ? resolved : undefined;
}

/** Resolved layer opacity, or undefined when the declaration is absent. */
function resolvedLayerOpacity(
  layer: FillLayer,
  variables: Readonly<DesignVariables>,
): number | undefined {
  const resolved = resolveVariableValue(layer.opacity, variables);
  return typeof resolved === 'number' ? resolved : undefined;
}

/** Whether an image or shader layer has no resource to commit yet. */
function isIncompleteResourceLayer(layer: FillLayer): boolean {
  return (
    (layer.type === 'image' || layer.type === 'shader') &&
    layer.url.trim() === ''
  );
}

/** First load failure among the selection's resolved resource references. */
function firstResourceError(
  urls: readonly string[],
  errors: ReadonlyMap<string, string> | undefined,
): string | undefined {
  return urls
    .map((url) => (url === '' ? undefined : errors?.get(url)))
    .find((message) => message !== undefined);
}

/** Structural equality for display values shared by a multi-selection. */
function sameValue(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) {
    return true;
  }
  return (
    typeof left === 'object' &&
    typeof right === 'object' &&
    JSON.stringify(left) === JSON.stringify(right)
  );
}

/** Whether the selected elements currently hold different values. */
function mixedValues(values: readonly unknown[]): boolean {
  const first = values[0];
  return values.some((value) => !sameValue(value, first));
}

/**
 * Applies one fill edit to a selected element's own layer stack. The control
 * runs the same transform for every selected element, so untouched layers and
 * fields keep that element's original values.
 */
type FillTransform = (layers: FillLayer[]) => FillLayer[];

/** One gradient point for the displayed geometry, or undefined elsewhere. */
function gradientPointFor(
  layer: GradientFillLayer,
  key: 'start' | 'end' | 'center',
): { readonly x: unknown; readonly y: unknown } | undefined {
  switch (key) {
    case 'start':
      return layer.gradientType === 'linear' ? layer.start : undefined;
    case 'end':
      return layer.gradientType === 'linear' ? layer.end : undefined;
    case 'center':
      return layer.gradientType === 'radial' || layer.gradientType === 'angular'
        ? layer.center
        : undefined;
  }
}

/** Stops of one gradient layer, empty for mesh geometry. */
function gradientStopsFor(
  layer: GradientFillLayer,
): readonly { readonly offset: unknown; readonly color: unknown }[] {
  return layer.gradientType === 'mesh' ? [] : layer.stops;
}

/** One mesh vertex of a gradient layer, or undefined for other geometry. */
function meshPointFor(
  layer: GradientFillLayer,
  row: number,
  column: number,
):
  | { readonly x: unknown; readonly y: unknown; readonly color: unknown }
  | undefined {
  return layer.gradientType === 'mesh'
    ? layer.points[row]?.[column]
    : undefined;
}

/** First value of a non-empty multi-selection display list. */
function firstValue<T>(values: readonly T[]): T {
  if (values.length === 0) {
    throw new Error('多选填充控件需要至少一个选中元素');
  }
  return values[0];
}

/** Parses one finite shader uniform number keystroke. */
function parseUniformNumber(text: string): DraftParseResult<number> {
  if (text.trim() === '') {
    return { status: 'invalid' };
  }
  const parsed = Number(text);
  return Number.isFinite(parsed)
    ? { status: 'valid', value: parsed }
    : { status: 'invalid' };
}

/** Parses one HEX keystroke; incomplete colors cannot be previewed. */
function parseHexDraft(text: string): DraftParseResult<string> {
  const normalized = normalizeHexColor(text);
  return normalized === undefined
    ? { status: 'invalid' }
    : { status: 'valid', value: normalized };
}

/** Parses one 0–100 percentage keystroke; empty clears the field. */
function parsePercentDraft(text: string): DraftParseResult<number | undefined> {
  if (text === '') {
    return { status: 'valid', value: undefined };
  }
  const parsed = Number(text);
  return !Number.isFinite(parsed) || parsed < 0 || parsed > 100
    ? { status: 'invalid' }
    : { status: 'valid', value: parsed };
}

/**
 * Parses one gradient number from its displayed unit into the stored value.
 * The range is checked in displayed units so percentage inputs stay readable.
 */
function parseGradientNumber(
  text: string,
  options: {
    readonly scale: number;
    readonly min?: number;
    readonly max?: number;
  },
): DraftParseResult<number> {
  if (text.trim() === '') {
    return { status: 'invalid' };
  }
  const parsed = Number(text);
  if (
    !Number.isFinite(parsed) ||
    (options.min !== undefined && parsed < options.min * options.scale) ||
    (options.max !== undefined && parsed > options.max * options.scale)
  ) {
    return { status: 'invalid' };
  }
  return { status: 'valid', value: parsed / options.scale };
}

interface GradientNumberFieldProps {
  label: string;
  testId: string;
  /** Stored number; the input shows it multiplied by `scale`. */
  value: number;
  scale: number;
  unit: string;
  min?: number;
  max?: number;
  /** Whether the selected elements hold different values. */
  mixed?: boolean;
  resetKey: unknown;
  onPreview: (value: number) => void;
  onCommit: () => void;
  onCancel: () => void;
}

/** Numeric gradient field with the same draft/commit rules as other inputs. */
function GradientNumberField({
  label,
  testId,
  value,
  scale,
  unit,
  min,
  max,
  mixed = false,
  resetKey,
  onPreview,
  onCommit,
  onCancel,
}: GradientNumberFieldProps) {
  const { draft, invalid, handleChange, handleKeyDown, handleBlur } =
    useDraftInput({
      resetKey,
      parse: (text) => parseGradientNumber(text, { scale, min, max }),
      onPreview,
      onCommit,
      onCancel,
    });

  return (
    <label
      className={`${PERCENT_LABEL_CLASS} ${invalid ? 'border-destructive' : ''}`}
    >
      <input
        type="number"
        aria-label={label}
        aria-invalid={invalid || undefined}
        data-testid={testId}
        step="any"
        placeholder={mixed ? '混合' : undefined}
        value={draft ?? (mixed ? '' : displayNumber(value * scale))}
        onChange={handleChange}
        onKeyDown={handleKeyDown}
        onBlur={handleBlur}
        className={PERCENT_INPUT_CLASS}
      />
      <span aria-hidden="true" className={UNIT_CLASS}>
        {unit}
      </span>
    </label>
  );
}

interface FillColorPickerProps {
  label: string;
  testId: string;
  color: string;
  onPreview: (rgb: string) => void;
  onCommit: () => void;
}

/**
 * Native color picker. Browsers fire `input` while the picker moves and
 * `change` when it closes, so the canvas previews continuously and the edit
 * completes exactly once. The native listeners keep the close event separate
 * from React's normalized change handling.
 */
function FillColorPicker({
  label,
  testId,
  color,
  onPreview,
  onCommit,
}: FillColorPickerProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const previewRef = useRef(onPreview);
  const commitRef = useRef(onCommit);
  previewRef.current = onPreview;
  commitRef.current = onCommit;

  useEffect(() => {
    const input = inputRef.current;
    if (input === null) {
      return;
    }
    const handleInput = () => previewRef.current(input.value);
    // Some browsers only report the confirmed color as `change`; previewing
    // it first keeps a change-only interaction from committing stale data.
    const handleChange = () => {
      previewRef.current(input.value);
      commitRef.current();
    };
    input.addEventListener('input', handleInput);
    input.addEventListener('change', handleChange);
    return () => {
      input.removeEventListener('input', handleInput);
      input.removeEventListener('change', handleChange);
    };
  }, []);

  return (
    <input
      ref={inputRef}
      type="color"
      aria-label={label}
      data-testid={testId}
      value={hexColorRgb(color)}
      // The native listeners above own editing; React only keeps the input
      // controlled so undo and external edits update the swatch.
      onChange={() => {}}
      className={SWATCH_CLASS}
    />
  );
}

interface FillHexFieldProps {
  label: string;
  testId: string;
  color: string;
  /** Whether the selected elements hold different colors. */
  mixed?: boolean;
  /** Committed element identity; a new object discards the local draft. */
  resetKey: unknown;
  inline?: boolean;
  onPreview: (color: string) => void;
  onCommit: () => void;
  onCancel: () => void;
}

/** HEX text editor for one layer; valid values preview, Enter/blur commits. */
function FillHexField({
  label,
  testId,
  color,
  mixed = false,
  resetKey,
  inline = false,
  onPreview,
  onCommit,
  onCancel,
}: FillHexFieldProps) {
  const { draft, invalid, handleChange, handleKeyDown, handleBlur } =
    useDraftInput({
      resetKey,
      parse: parseHexDraft,
      onPreview,
      onCommit,
      onCancel,
    });

  const shownColor = inline ? color.replace(/^#/, '') : color;
  const input = (
    <input
      type="text"
      aria-label={label}
      aria-invalid={invalid || undefined}
      data-testid={testId}
      placeholder={mixed ? '混合' : undefined}
      value={draft ?? (mixed ? '' : shownColor)}
      spellCheck={false}
      onChange={handleChange}
      onKeyDown={handleKeyDown}
      onBlur={handleBlur}
      className={
        inline
          ? 'min-w-0 flex-1 bg-transparent uppercase outline-none aria-invalid:text-destructive'
          : HEX_CLASS
      }
    />
  );
  return inline ? (
    input
  ) : (
    <label className={cn(CONTROL_CLASS, invalid && 'border-destructive')}>
      {input}
    </label>
  );
}

interface ResourceUrlFieldProps {
  label: string;
  testId: string;
  /** Stored reference; empty while the layer is still a draft. */
  url: string;
  /** Whether the selected elements hold different references. */
  mixed?: boolean;
  /** Committed element identity; a new object discards the local draft. */
  resetKey: unknown;
  onPreview: (url: string) => void;
  onCommit: () => void;
  /** Clears the local draft and the session preview. */
  onCancel: () => void;
  /** Drops the session preview but keeps the uncommitted resource draft. */
  onEmpty: () => void;
  /** Placeholder shown while the resource reference is empty. */
  placeholder?: string;
}

/**
 * Local asset reference editor shared by image and shader layers. A non-empty
 * reference previews as it is typed and commits on Enter or blur; an empty
 * field keeps the layer as a draft without writing it to the design.
 */
function ResourceUrlField({
  label,
  testId,
  url,
  mixed = false,
  resetKey,
  onPreview,
  onCommit,
  onCancel,
  onEmpty,
  placeholder = '填写图片 URL 或选择本地图片',
}: ResourceUrlFieldProps) {
  const [draft, setDraftState] = useState<string | null>(null);
  const draftRef = useRef<string | null>(null);
  const cancelledRef = useRef(false);

  useEffect(() => {
    draftRef.current = null;
    cancelledRef.current = false;
    setDraftState(null);
  }, [resetKey]);

  const setDraft = (next: string | null) => {
    draftRef.current = next;
    setDraftState(next);
  };

  const preview = (text: string) => {
    cancelledRef.current = false;
    setDraft(text);
    const trimmed = text.trim();
    if (trimmed === '') {
      onEmpty();
    } else {
      onPreview(trimmed);
    }
  };

  const commit = () => {
    if (draftRef.current === null) {
      return;
    }
    const trimmed = draftRef.current.trim();
    // Without a resource the layer stays an uncommitted draft.
    if (trimmed === '') {
      onEmpty();
      return;
    }
    onPreview(trimmed);
    onCommit();
    setDraft(null);
  };

  const cancel = () => {
    cancelledRef.current = true;
    setDraft(null);
    onCancel();
  };

  return (
    <label className={CONTROL_CLASS}>
      <span className="shrink-0">{label}</span>
      <input
        type="text"
        aria-label={label}
        data-testid={testId}
        value={draft ?? (mixed ? '' : url)}
        placeholder={mixed ? '混合' : placeholder}
        spellCheck={false}
        onChange={(event) => preview(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            commit();
            event.currentTarget.blur();
            return;
          }
          if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            cancel();
            event.currentTarget.blur();
          }
        }}
        onBlur={() => {
          if (cancelledRef.current) {
            cancelledRef.current = false;
            return;
          }
          commit();
        }}
        className={INPUT_CLASS}
      />
    </label>
  );
}

interface FillResourceErrorProps {
  /** Resource kind the failure belongs to, used by the test ids. */
  kind: 'image' | 'shader';
  /** Display number of the layer, counted from the visual top. */
  number: number;
  message: string;
  onRetry: () => void;
}

/** Failure reason and retry entry for one image or shader layer. */
function FillResourceError({
  kind,
  number,
  message,
  onRetry,
}: FillResourceErrorProps) {
  return (
    <div className="flex flex-col gap-1">
      <span
        data-testid={`fill-${kind}-error-${number}`}
        className={FILL_ERROR_CLASS}
      >
        {message}
      </span>
      <button
        type="button"
        data-testid={`fill-${kind}-retry-${number}`}
        onClick={onRetry}
        className={`${SMALL_BUTTON_CLASS} self-start`}
      >
        重试加载
      </button>
    </div>
  );
}

interface FillPercentFieldProps {
  label: string;
  testId: string;
  /** Current percentage; `undefined` means the declaration is absent. */
  percent: number | undefined;
  /** Whether the selected elements hold different values. */
  mixed?: boolean;
  /** Committed element identity; a new object discards the local draft. */
  resetKey: unknown;
  /** Value shown when the declaration is absent. */
  fallbackPercent: number;
  onPreview: (percent: number | undefined) => void;
  onCommit: () => void;
  onCancel: () => void;
}

/**
 * Percentage input used by color transparency and layer opacity. Layer
 * opacity stores 0–1 while both display 0–100, and an empty value clears the
 * field so its default applies.
 */
function FillPercentField({
  label,
  testId,
  percent,
  mixed = false,
  resetKey,
  fallbackPercent,
  onPreview,
  onCommit,
  onCancel,
}: FillPercentFieldProps) {
  const { draft, invalid, handleChange, handleKeyDown, handleBlur } =
    useDraftInput({
      resetKey,
      parse: parsePercentDraft,
      onPreview,
      onCommit,
      onCancel,
    });

  const shown = percent ?? fallbackPercent;

  return (
    <label
      className={cn(
        FILL_FIELD_CLASS,
        'w-[54px] shrink-0 gap-0.5',
        invalid && 'ring-1 ring-destructive',
      )}
    >
      <input
        type="number"
        aria-label={label}
        aria-invalid={invalid || undefined}
        data-testid={testId}
        min={0}
        max={100}
        step="any"
        placeholder={mixed ? '混合' : undefined}
        value={draft ?? (mixed ? '' : displayNumber(shown))}
        onChange={handleChange}
        onKeyDown={handleKeyDown}
        onBlur={handleBlur}
        className="field-sizing-content min-w-0 max-w-full bg-transparent outline-none [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
      />
      <span aria-hidden="true" className="shrink-0 text-[10px] text-[#9A9AA0]">
        %
      </span>
    </label>
  );
}

interface GradientFillFieldsProps {
  /** First selected element's layer, used for the displayed fields. */
  layer: GradientFillLayer;
  /** The same stored layer index from every selected element. */
  layers: readonly GradientFillLayer[];
  /** Display number of the layer, counted from the visual top. */
  number: number;
  /** Stored bottom-to-top index used by the layer helpers. */
  storageIndex: number;
  variables: Readonly<DesignVariables>;
  /** Committed element identity; a new object discards local drafts. */
  resetKey: unknown;
  /** Applies one previewed edit to every selected element's own layers. */
  onPreviewEdit: (transform: FillTransform) => void;
  onCommit: () => void;
  onCancel: () => void;
}

/** Geometry and stop editors for one gradient layer. */
function GradientFillFields({
  layer,
  layers,
  number,
  storageIndex,
  variables,
  resetKey,
  onPreviewEdit,
  onCommit,
  onCancel,
}: GradientFillFieldsProps) {
  const updatePoint = (
    key: 'start' | 'end' | 'center',
    axis: 'x' | 'y',
    value: number,
  ) => {
    onPreviewEdit((current) =>
      setGradientPoint(current, storageIndex, key, axis, value),
    );
  };
  const updateStop = (
    stopIndex: number,
    patch: { readonly offset?: number; readonly color?: string },
  ) => {
    onPreviewEdit((current) =>
      setGradientStop(current, storageIndex, stopIndex, patch),
    );
  };
  const updateMeshPoint = (
    row: number,
    column: number,
    patch: {
      readonly x?: number;
      readonly y?: number;
      readonly color?: string;
    },
  ) => {
    onPreviewEdit((current) =>
      setMeshPoint(current, storageIndex, row, column, patch),
    );
  };

  const pointFields = (
    key: 'start' | 'end' | 'center',
    prefix: string,
    testPrefix: string,
  ) => {
    const points = layers.map((currentLayer) =>
      gradientPointFor(currentLayer, key),
    );
    const xs = points.map((point) => resolvedNumber(point?.x, variables) ?? 0);
    const ys = points.map((point) => resolvedNumber(point?.y, variables) ?? 0);
    return (
      <div className={ROW_CONTROLS_CLASS}>
        <GradientNumberField
          label={`第 ${number} 层${prefix} X`}
          testId={`${testPrefix}-x-${number}`}
          value={firstValue(xs)}
          mixed={mixedValues(xs)}
          scale={100}
          unit="%"
          resetKey={resetKey}
          onPreview={(value) => updatePoint(key, 'x', value)}
          onCommit={onCommit}
          onCancel={onCancel}
        />
        <GradientNumberField
          label={`第 ${number} 层${prefix} Y`}
          testId={`${testPrefix}-y-${number}`}
          value={firstValue(ys)}
          mixed={mixedValues(ys)}
          scale={100}
          unit="%"
          resetKey={resetKey}
          onPreview={(value) => updatePoint(key, 'y', value)}
          onCommit={onCommit}
          onCancel={onCancel}
        />
      </div>
    );
  };

  const renderGeometry = () => {
    switch (layer.gradientType) {
      case 'linear':
        return (
          <>
            {pointFields('start', '起点', 'fill-start')}
            {pointFields('end', '终点', 'fill-end')}
          </>
        );
      case 'radial': {
        const radii = layers.map(
          (currentLayer) =>
            resolvedNumber(
              currentLayer.gradientType === 'radial'
                ? currentLayer.radius
                : undefined,
              variables,
            ) ?? 0,
        );
        return (
          <>
            {pointFields('center', '中心', 'fill-center')}
            <div className={ROW_CONTROLS_CLASS}>
              <GradientNumberField
                label={`第 ${number} 层半径`}
                testId={`fill-radius-${number}`}
                value={firstValue(radii)}
                mixed={mixedValues(radii)}
                scale={100}
                unit="%"
                min={0}
                resetKey={resetKey}
                onPreview={(value) =>
                  onPreviewEdit((current) =>
                    setGradientRadius(current, storageIndex, value),
                  )
                }
                onCommit={onCommit}
                onCancel={onCancel}
              />
            </div>
          </>
        );
      }
      case 'angular': {
        const rotations = layers.map(
          (currentLayer) =>
            resolvedNumber(
              currentLayer.gradientType === 'angular'
                ? currentLayer.rotation
                : undefined,
              variables,
            ) ?? 0,
        );
        return (
          <>
            {pointFields('center', '中心', 'fill-center')}
            <div className={ROW_CONTROLS_CLASS}>
              <GradientNumberField
                label={`第 ${number} 层旋转`}
                testId={`fill-rotation-${number}`}
                value={firstValue(rotations)}
                mixed={mixedValues(rotations)}
                scale={1}
                unit="°"
                resetKey={resetKey}
                onPreview={(value) =>
                  onPreviewEdit((current) =>
                    setGradientRotation(current, storageIndex, value),
                  )
                }
                onCommit={onCommit}
                onCancel={onCancel}
              />
            </div>
          </>
        );
      }
      case 'mesh':
        return layer.points.map((row, rowIndex) =>
          row.map((_, columnIndex) => {
            const vertices = layers.map((currentLayer) =>
              meshPointFor(currentLayer, rowIndex, columnIndex),
            );
            const vertexMissing = vertices.some(
              (vertex) => vertex === undefined,
            );
            const colors = vertices.map((vertex) =>
              resolvedFillColor(vertex?.color, variables),
            );
            const xs = vertices.map(
              (vertex) => resolvedNumber(vertex?.x, variables) ?? 0,
            );
            const ys = vertices.map(
              (vertex) => resolvedNumber(vertex?.y, variables) ?? 0,
            );
            const color = firstValue(colors);
            const vertex = `${rowIndex + 1}-${columnIndex + 1}`;
            const updateColor = (colorFor: (current: string) => string) =>
              onPreviewEdit((current) => {
                const currentLayer = current[storageIndex];
                if (
                  currentLayer?.type !== 'gradient' ||
                  currentLayer.gradientType !== 'mesh'
                ) {
                  return current;
                }
                const currentColor = resolvedFillColor(
                  currentLayer.points[rowIndex]?.[columnIndex]?.color,
                  variables,
                );
                return setMeshPoint(
                  current,
                  storageIndex,
                  rowIndex,
                  columnIndex,
                  {
                    color: colorFor(currentColor),
                  },
                );
              });
            return (
              <div key={columnIndex} className="flex flex-col gap-1">
                <div className={ROW_CONTROLS_CLASS}>
                  <span className={LAYER_KIND_CLASS}>{vertex}</span>
                  <FillColorPicker
                    label={`第 ${number} 层网格点 ${vertex} 颜色`}
                    testId={`fill-mesh-color-${number}-${vertex}`}
                    color={color}
                    onPreview={(rgb) =>
                      updateColor((current) => withHexColorRgb(current, rgb))
                    }
                    onCommit={onCommit}
                  />
                  <FillHexField
                    label={`第 ${number} 层网格点 ${vertex} HEX`}
                    testId={`fill-mesh-hex-${number}-${vertex}`}
                    color={color}
                    mixed={vertexMissing || mixedValues(colors)}
                    resetKey={resetKey}
                    onPreview={(next) =>
                      updateMeshPoint(rowIndex, columnIndex, {
                        color: next,
                      })
                    }
                    onCommit={onCommit}
                    onCancel={onCancel}
                  />
                </div>
                <div className={ROW_CONTROLS_CLASS}>
                  <GradientNumberField
                    label={`第 ${number} 层网格点 ${vertex} X`}
                    testId={`fill-mesh-x-${number}-${vertex}`}
                    value={firstValue(xs)}
                    mixed={vertexMissing || mixedValues(xs)}
                    scale={100}
                    unit="%"
                    min={0}
                    max={1}
                    resetKey={resetKey}
                    onPreview={(value) =>
                      updateMeshPoint(rowIndex, columnIndex, { x: value })
                    }
                    onCommit={onCommit}
                    onCancel={onCancel}
                  />
                  <GradientNumberField
                    label={`第 ${number} 层网格点 ${vertex} Y`}
                    testId={`fill-mesh-y-${number}-${vertex}`}
                    value={firstValue(ys)}
                    mixed={vertexMissing || mixedValues(ys)}
                    scale={100}
                    unit="%"
                    min={0}
                    max={1}
                    resetKey={resetKey}
                    onPreview={(value) =>
                      updateMeshPoint(rowIndex, columnIndex, { y: value })
                    }
                    onCommit={onCommit}
                    onCancel={onCancel}
                  />
                </div>
              </div>
            );
          }),
        );
    }
  };

  const stopsByLayer = layers.map(gradientStopsFor);
  const stopFields =
    layer.gradientType === 'mesh'
      ? null
      : layer.stops.map((_, stopIndex) => {
          const offsets = stopsByLayer.map(
            (stops) => resolvedNumber(stops[stopIndex]?.offset, variables) ?? 0,
          );
          const colors = stopsByLayer.map((stops) =>
            resolvedFillColor(stops[stopIndex]?.color, variables),
          );
          const stopMissing = stopsByLayer.some(
            (stops) => stops[stopIndex] === undefined,
          );
          const offset = firstValue(offsets);
          const color = firstValue(colors);
          // Bound the offset by every element's neighbours so one typed value
          // stays valid, and cannot reorder the stops, on the whole selection.
          const lowers = stopsByLayer.map((stops) =>
            stopIndex === 0
              ? 0
              : (resolvedNumber(stops[stopIndex - 1]?.offset, variables) ?? 0),
          );
          const uppers = stopsByLayer.map((stops) =>
            stopIndex >= stops.length - 1
              ? 1
              : (resolvedNumber(stops[stopIndex + 1]?.offset, variables) ?? 1),
          );
          const lower = Math.max(...lowers);
          const upper = Math.min(...uppers);
          const updateColor = (colorFor: (current: string) => string) =>
            onPreviewEdit((current) => {
              const currentLayer = current[storageIndex];
              if (
                currentLayer?.type !== 'gradient' ||
                currentLayer.gradientType === 'mesh'
              ) {
                return current;
              }
              const currentColor = resolvedFillColor(
                currentLayer.stops?.[stopIndex]?.color,
                variables,
              );
              return setGradientStop(current, storageIndex, stopIndex, {
                color: colorFor(currentColor),
              });
            });
          return (
            <div key={stopIndex} className="flex flex-col gap-1">
              <div className={ROW_CONTROLS_CLASS}>
                <GradientNumberField
                  label={`第 ${number} 层色标 ${stopIndex + 1} 位置`}
                  testId={`fill-stop-offset-${number}-${stopIndex + 1}`}
                  value={offset}
                  mixed={stopMissing || mixedValues(offsets)}
                  scale={100}
                  unit="%"
                  min={lower}
                  max={upper}
                  resetKey={resetKey}
                  onPreview={(value) =>
                    updateStop(stopIndex, { offset: value })
                  }
                  onCommit={onCommit}
                  onCancel={onCancel}
                />
              </div>
              <div className={ROW_CONTROLS_CLASS}>
                <FillColorPicker
                  label={`第 ${number} 层色标 ${stopIndex + 1} 颜色`}
                  testId={`fill-stop-color-${number}-${stopIndex + 1}`}
                  color={color}
                  onPreview={(rgb) =>
                    updateColor((current) => withHexColorRgb(current, rgb))
                  }
                  onCommit={onCommit}
                />
                <FillHexField
                  label={`第 ${number} 层色标 ${stopIndex + 1} HEX`}
                  testId={`fill-stop-hex-${number}-${stopIndex + 1}`}
                  color={color}
                  mixed={stopMissing || mixedValues(colors)}
                  resetKey={resetKey}
                  onPreview={(next) => updateStop(stopIndex, { color: next })}
                  onCommit={onCommit}
                  onCancel={onCancel}
                />
              </div>
            </div>
          );
        });

  return (
    <>
      {renderGeometry()}
      {stopFields}
    </>
  );
}

interface ShaderUniformNumberFieldProps {
  label: string;
  testId: string;
  value: number;
  /** Whether the selected elements hold different values. */
  mixed?: boolean;
  resetKey: unknown;
  /** Short visible name for one vector component. */
  prefix?: string;
  onPreview: (value: number) => void;
  onCommit: () => void;
  onCancel: () => void;
}

/** Finite numeric input for one shader uniform component. */
function ShaderUniformNumberField({
  label,
  testId,
  value,
  mixed = false,
  resetKey,
  prefix,
  onPreview,
  onCommit,
  onCancel,
}: ShaderUniformNumberFieldProps) {
  const { draft, invalid, handleChange, handleKeyDown, handleBlur } =
    useDraftInput({
      resetKey,
      parse: parseUniformNumber,
      onPreview,
      onCommit,
      onCancel,
    });

  return (
    <label
      className={`${PERCENT_LABEL_CLASS} ${invalid ? 'border-destructive' : ''}`}
    >
      {prefix === undefined ? null : (
        <span
          aria-hidden="true"
          className="shrink-0 text-[10px] text-[#8A8C93]"
        >
          {prefix}
        </span>
      )}
      <input
        type="number"
        aria-label={label}
        aria-invalid={invalid || undefined}
        data-testid={testId}
        step="any"
        placeholder={mixed ? '混合' : undefined}
        value={draft ?? (mixed ? '' : displayNumber(value))}
        onChange={handleChange}
        onKeyDown={handleKeyDown}
        onBlur={handleBlur}
        className={PERCENT_INPUT_CLASS}
      />
    </label>
  );
}

/** Why a typed uniform name cannot be applied, if it cannot. */
function shaderUniformNameError(
  text: string,
  current: string,
  names: readonly string[],
): string | undefined {
  const trimmed = text.trim();
  if (trimmed === '') {
    return '参数名不能为空';
  }
  if (trimmed !== current && names.includes(trimmed)) {
    return '参数名不能重复';
  }
  return undefined;
}

interface ShaderUniformNameFieldProps {
  name: string;
  names: readonly string[];
  label: string;
  testId: string;
  resetKey: unknown;
  onRename: (from: string, to: string) => void;
}

/**
 * Renames one uniform on Enter or blur. Empty and duplicate names stay in the
 * input with an explanation and never reach the design.
 */
function ShaderUniformNameField({
  name,
  names,
  label,
  testId,
  resetKey,
  onRename,
}: ShaderUniformNameFieldProps) {
  const [draft, setDraftState] = useState<string | null>(null);
  const draftRef = useRef<string | null>(null);

  const setDraft = (next: string | null) => {
    draftRef.current = next;
    setDraftState(next);
  };

  useEffect(() => {
    draftRef.current = null;
    setDraftState(null);
  }, [resetKey]);

  const error =
    draft === null ? undefined : shaderUniformNameError(draft, name, names);

  /** Applies the typed name when it is valid; returns whether it applied. */
  const commit = (): boolean => {
    const current = draftRef.current;
    if (
      current === null ||
      shaderUniformNameError(current, name, names) !== undefined
    ) {
      return false;
    }
    const next = current.trim();
    setDraft(null);
    if (next !== name) {
      onRename(name, next);
    }
    return true;
  };

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
      <label
        className={`${CONTROL_CLASS} min-w-0 ${
          error === undefined ? '' : 'border-destructive'
        }`}
      >
        <input
          type="text"
          aria-label={label}
          aria-invalid={error === undefined ? undefined : true}
          data-testid={testId}
          value={draft ?? name}
          spellCheck={false}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              if (commit()) {
                event.currentTarget.blur();
              }
              return;
            }
            if (event.key === 'Escape') {
              event.preventDefault();
              event.stopPropagation();
              setDraft(null);
              event.currentTarget.blur();
            }
          }}
          onBlur={() => {
            if (draftRef.current === null) {
              return;
            }
            if (!commit()) {
              setDraft(null);
            }
          }}
          className={INPUT_CLASS}
        />
      </label>
      {error === undefined ? null : (
        <span
          data-testid={`${testId}-error`}
          className="text-[10px] text-destructive"
        >
          {error}
        </span>
      )}
    </div>
  );
}

interface ShaderFillFieldsProps {
  /** First selected element's layer, used for the displayed fields. */
  layer: ShaderFillLayer;
  /** The same stored layer index from every selected element. */
  layers: readonly ShaderFillLayer[];
  /** Display number of the layer, counted from the visual top. */
  number: number;
  /** Stored bottom-to-top index used by the layer helpers. */
  storageIndex: number;
  variables: Readonly<DesignVariables>;
  /** Committed element identity; a new object discards local drafts. */
  resetKey: unknown;
  /** Applies one previewed edit to every selected element's own layers. */
  onPreviewEdit: (transform: FillTransform) => void;
  /** Applies a structural uniform edit as one history step. */
  onApplyEdit: (transform: FillTransform) => void;
  onCommit: () => void;
  onCancel: () => void;
}

/** Uniform names, types and values for one shader fill layer. */
function ShaderFillFields({
  layer,
  layers,
  number,
  storageIndex,
  variables,
  resetKey,
  onPreviewEdit,
  onApplyEdit,
  onCommit,
  onCancel,
}: ShaderFillFieldsProps) {
  const entries = Object.entries(layer.uniforms ?? {});
  const names = entries.map(([name]) => name);
  // Resolve every selected element's uniforms once for all displayed fields.
  const resolvedUniforms = layers.map(
    (currentLayer) =>
      resolveShaderUniforms(currentLayer.uniforms, variables) ?? {},
  );
  const valuesOf = (name: string) =>
    resolvedUniforms.map((uniforms) => uniforms[name]);

  const updateValue = (name: string, value: ShaderUniformValue) => {
    onPreviewEdit((current) =>
      setShaderUniformValue(current, storageIndex, name, value),
    );
  };

  return (
    <div className="flex flex-col gap-1">
      <div className={ROW_HEADER_CLASS}>
        <span className={LAYER_KIND_CLASS}>参数</span>
        <ControlTooltip content="添加参数">
          <button
            type="button"
            aria-label={`添加第 ${number} 层参数`}
            data-testid={`shader-uniform-add-${number}`}
            onClick={() =>
              onApplyEdit((current) => addShaderUniform(current, storageIndex))
            }
            className={ADD_BUTTON_CLASS}
          >
            <Plus size={12} />
          </button>
        </ControlTooltip>
      </div>

      {entries.map(([name, value], uniformIndex) => {
        const row = uniformIndex + 1;
        const type = shaderUniformTypeOfValue(value);
        const uniformTypes = layers.map((currentLayer) =>
          shaderUniformTypeOfValue(currentLayer.uniforms?.[name]),
        );
        const typeMixed = mixedValues(uniformTypes);
        const resolvedValues = valuesOf(name);
        const resolved = firstValue(resolvedValues);
        const valueMixed = typeMixed || mixedValues(resolvedValues);
        const valueLabel = `第 ${number} 层参数 ${row} 值`;
        const valueTestId = `shader-uniform-value-${number}-${row}`;
        const vectorSize =
          type === undefined ? 0 : SHADER_UNIFORM_VECTOR_SIZE[type];
        const numbers = Array.isArray(resolved) ? resolved : [];
        const componentValues = (componentIndex: number) =>
          resolvedValues.map((resolvedValue) =>
            Array.isArray(resolvedValue)
              ? resolvedValue[componentIndex]
              : undefined,
          );
        return (
          <div
            key={uniformIndex}
            data-testid={`shader-uniform-${number}-${row}`}
            className="flex flex-col gap-1 rounded border border-[#ECEDEF] p-1.5"
          >
            <div className={ROW_CONTROLS_CLASS}>
              <ShaderUniformNameField
                name={name}
                names={names}
                label={`第 ${number} 层参数 ${row} 名称`}
                testId={`shader-uniform-name-${number}-${row}`}
                resetKey={resetKey}
                onRename={(from, to) =>
                  onApplyEdit((current) =>
                    renameShaderUniform(current, storageIndex, from, to),
                  )
                }
              />
              <select
                aria-label={`第 ${number} 层参数 ${row} 类型`}
                data-testid={`shader-uniform-type-${number}-${row}`}
                value={typeMixed ? '' : (type ?? 'number')}
                onChange={(event) => {
                  if (event.target.value === '') {
                    return;
                  }
                  onApplyEdit((current) =>
                    setShaderUniformType(
                      current,
                      storageIndex,
                      name,
                      event.target.value as ShaderUniformType,
                    ),
                  );
                }}
                className={SELECT_CLASS}
              >
                {typeMixed ? <option value="">混合</option> : null}
                {SHADER_UNIFORM_TYPES.map((uniformType) => (
                  <option key={uniformType} value={uniformType}>
                    {SHADER_UNIFORM_TYPE_LABELS[uniformType]}
                  </option>
                ))}
              </select>
              <ControlTooltip content="删除参数">
                <button
                  type="button"
                  aria-label={`删除第 ${number} 层参数 ${row}`}
                  data-testid={`shader-uniform-remove-${number}-${row}`}
                  onClick={() =>
                    onApplyEdit((current) =>
                      removeShaderUniform(current, storageIndex, name),
                    )
                  }
                  className={ICON_BUTTON_CLASS}
                >
                  <Minus size={12} />
                </button>
              </ControlTooltip>
            </div>

            {type === 'boolean' ? (
              <div className={ROW_CONTROLS_CLASS}>
                <input
                  type="checkbox"
                  aria-label={valueLabel}
                  data-testid={valueTestId}
                  checked={resolved === true}
                  onChange={(event) =>
                    onApplyEdit((current) =>
                      setShaderUniformValue(
                        current,
                        storageIndex,
                        name,
                        event.target.checked,
                      ),
                    )
                  }
                  className="size-3.5 accent-[#0066FF]"
                />
                {valueMixed ? (
                  <span className="text-[10px] text-[#8A8C93]">混合</span>
                ) : null}
              </div>
            ) : null}

            {type === 'number' ? (
              <div className={ROW_CONTROLS_CLASS}>
                <ShaderUniformNumberField
                  label={valueLabel}
                  testId={valueTestId}
                  value={typeof resolved === 'number' ? resolved : 0}
                  mixed={valueMixed}
                  resetKey={resetKey}
                  onPreview={(next) => updateValue(name, next)}
                  onCommit={onCommit}
                  onCancel={onCancel}
                />
              </div>
            ) : null}

            {type !== undefined && vectorSize > 1 ? (
              <div className={ROW_CONTROLS_CLASS}>
                {VECTOR_COMPONENT_LABELS.slice(0, vectorSize).map(
                  (component, componentIndex) => {
                    const components = componentValues(componentIndex);
                    return (
                      <ShaderUniformNumberField
                        key={component}
                        label={`${valueLabel} ${component}`}
                        testId={`${valueTestId}-${component.toLowerCase()}`}
                        prefix={component}
                        value={numbers[componentIndex] ?? 0}
                        mixed={typeMixed || mixedValues(components)}
                        resetKey={resetKey}
                        onPreview={(next) =>
                          onPreviewEdit((current) =>
                            setShaderUniformComponent(
                              current,
                              storageIndex,
                              name,
                              componentIndex,
                              next,
                            ),
                          )
                        }
                        onCommit={onCommit}
                        onCancel={onCancel}
                      />
                    );
                  },
                )}
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

/** Image and shader assets shared by the inspector's fill controls. */
export interface FillAssetControlProps {
  /** Image load failures keyed by the stored reference. */
  imageErrors?: ReadonlyMap<string, string>;
  /** Shader load or render failures keyed by the stored reference. */
  shaderErrors?: ReadonlyMap<string, string>;
  /** Retries loading failed image references. */
  onRetryImage: () => void;
  /** Retries loading and rendering failed shader references. */
  onRetryShader: () => void;
  /** Picks a local image and returns its stored reference. */
  onChooseImage: () => Promise<string | undefined>;
}

export interface FillPropertyControlProps extends FillAssetControlProps {
  /** Element-relative path of the fill declaration. */
  path: string;
  /** Selected elements in selection order. */
  elements: readonly DesignElement[];
  variables: Readonly<DesignVariables>;
  /** Publishes an uncommitted preview for every selected element. */
  onPreview: (previews: readonly ElementPreview[]) => void;
  /** Commits the accumulated preview as one history step. */
  onCommit: () => void;
  /** Discards the preview and restores committed values. */
  onCancel: () => void;
}

function fillDropPosition(row: HTMLElement, clientY: number): RowDropPosition {
  const header = row.querySelector('[data-fill-row]') ?? row;
  const { top, height } = header.getBoundingClientRect();
  return clientY < top + height / 2 ? 'before' : 'after';
}

/**
 * Multi-layer fill editor for solid colors, gradients, images and shaders.
 * The panel lists the visually top-most layer first while the document keeps
 * the bottom-to-top order, new layers go on top, and removing every layer
 * clears the declaration. An image or shader layer without a resource stays
 * an uncommitted draft until an asset or URL is provided.
 *
 * With several selected elements, matching layer structures are edited per
 * layer and per field: every transform runs against each element's own stack,
 * so untouched values keep their differences. Differing display values show
 * as mixed. Mismatched structures offer an explicit source element to copy a
 * complete fill from.
 */
export function FillPropertyControl({
  path,
  elements,
  variables,
  imageErrors,
  shaderErrors,
  onRetryImage,
  onRetryShader,
  onChooseImage,
  onPreview,
  onCommit,
  onCancel,
}: FillPropertyControlProps) {
  const [drafts, setDraftsState] = useState<FillLayer[][] | null>(null);
  const draftsRef = useRef<FillLayer[][] | null>(null);
  const elementsRef = useRef(elements);
  elementsRef.current = elements;
  const draggedLayer = useRef<number | null>(null);
  const [dropTarget, setDropTarget] = useState<{
    index: number;
    position: RowDropPosition;
  } | null>(null);
  const pickerContent = useRef<HTMLDivElement>(null);
  const pickerEditBase = useRef<{ layers: FillLayer[][] | null } | null>(null);
  const typeFocusIndex = useRef<number | null>(null);
  const [openPicker, setOpenPicker] = useState<number | null>(null);
  const [unifyOpen, setUnifyOpen] = useState(false);
  const [unifySourceId, setUnifySourceId] = useState<string | null>(null);

  const idsKey = elements.map((element) => element.id).join('\n');
  const firstElement = elements[0];
  // A new selection or committed document update starts from committed fills.
  const resetKey = useMemo(
    () => ({ idsKey, firstElement }),
    [idsKey, firstElement],
  );

  useEffect(() => {
    draftsRef.current = null;
    draggedLayer.current = null;
    pickerEditBase.current = null;
    setDraftsState(null);
    setDropTarget(null);
    setUnifyOpen(false);
    setUnifySourceId(null);
  }, [resetKey]);

  const setDrafts = (next: FillLayer[][] | null) => {
    draftsRef.current = next;
    setDraftsState(next);
  };

  /** Effective layers of one selected element, draft first. */
  const layersAt = (index: number): FillLayer[] =>
    drafts?.[index] ?? elements[index]?.fill ?? [];

  /** Latest layers inside event handlers, before the next render. */
  const currentLayersAt = (index: number): FillLayer[] =>
    draftsRef.current?.[index] ?? elements[index]?.fill ?? [];

  const layersByElement = elements.map((_, index) => layersAt(index));
  const layers = layersByElement[0] ?? [];
  const displayLayers = layers
    .map((layer, storageIndex) => ({ layer, storageIndex }))
    .reverse();
  const structureMatches = sameFillStructure(
    elements.map((element) => element.fill),
  );
  const firstElementId = firstElement?.id ?? '';

  /**
   * Layers a structural edit builds on. An image or shader draft without a
   * resource is not in the document, so the edit starts from the committed
   * layers instead.
   */
  const structuralLayersAt = (index: number): FillLayer[] => {
    const current = currentLayersAt(index);
    return current.some(isIncompleteResourceLayer)
      ? [...(elements[index]?.fill ?? [])]
      : current;
  };

  /** Previews one transformed stack per selected element. */
  const publish = (next: FillLayer[][]) => {
    setDrafts(next);
    // An image or shader layer without a resource stays a local draft:
    // publishing it would let a later save write an unusable fill.
    if (next.some((stack) => stack.some(isIncompleteResourceLayer))) {
      onCancel();
      return;
    }
    onPreview(
      elements.map((element, index) => {
        const stack = next[index] ?? [];
        return {
          elementId: element.id,
          patch: { [path]: stack.length === 0 ? undefined : stack },
        };
      }),
    );
  };

  const commitFill = () => {
    // A resource layer without a resource cannot be published; keep its draft
    // open instead of committing a fill the design cannot render.
    if (
      elements.some((_, index) =>
        currentLayersAt(index).some(isIncompleteResourceLayer),
      )
    ) {
      return;
    }
    onCommit();
    setDrafts(null);
  };

  /**
   * A field-level cancel discards the whole fill draft, because the session
   * preview holds the merged patch of every field.
   */
  const cancelFill = () => {
    setDrafts(null);
    onCancel();
  };

  const cancelPickerEdit = () => {
    const base = pickerEditBase.current;
    if (base === null) return;
    pickerEditBase.current = null;
    if (base.layers === null) cancelFill();
    else publish(base.layers);
  };

  const commitPickerEdit = () => {
    if (pickerEditBase.current === null) return;
    commitFill();
    if (draftsRef.current === null) pickerEditBase.current = null;
  };

  /** Transforms each element's current stack and leaves the edit pending. */
  const applyPreview = (transform: FillTransform) => {
    publish(elements.map((_, index) => transform(currentLayersAt(index))));
  };

  /** Transforms each element's current stack and completes the edit. */
  const applyCommit = (transform: FillTransform) => {
    publish(elements.map((_, index) => transform(currentLayersAt(index))));
    commitFill();
  };

  /** Transforms each element's committed structural stack and completes it. */
  const applyStructural = (transform: FillTransform) => {
    publish(elements.map((_, index) => transform(structuralLayersAt(index))));
    commitFill();
  };

  /**
   * Switching to an image or shader keeps an uncommitted layer until a
   * resource exists, so an empty resource fill never reaches the document or
   * its history.
   */
  const changeLayerType = (storageIndex: number, type: FillLayer['type']) => {
    pickerEditBase.current = null;
    setOpenPicker(null);
    applyStructural((current) => setFillLayerType(current, storageIndex, type));
  };

  const reorderLayer = (from: number, to: number) => {
    if (from === to || to < 0 || to >= layers.length) return;
    pickerEditBase.current = null;
    setOpenPicker(null);
    applyStructural((current) => moveFillLayer(current, from, to));
  };

  /** Copies the chosen local image and commits the reference as one edit. */
  const chooseLocalImage = async (storageIndex: number) => {
    const chosen = await onChooseImage();
    if (
      chosen === undefined ||
      elementsRef.current.length !== elements.length ||
      elementsRef.current[0] !== firstElement
    ) {
      return;
    }
    applyCommit((current) =>
      setFillLayerImageUrl(current, storageIndex, chosen),
    );
  };

  /** Copies one selected element's complete fill to every selected element. */
  const confirmUnify = () => {
    const source =
      elements.find((element) => element.id === unifySourceId) ?? firstElement;
    if (source === undefined) {
      return;
    }
    onPreview(
      elements.map((element) => ({
        elementId: element.id,
        patch: { [path]: cloneFillLayers(source.fill) },
      })),
    );
    onCommit();
    setUnifyOpen(false);
  };

  if (!structureMatches) {
    const structureKinds = fillStructure(elements[0]?.fill);
    const selectedSourceId = unifySourceId ?? firstElementId;
    return (
      <div
        data-testid="fill-section"
        data-property-id="fill"
        className={FILL_SECTION_CLASS}
      >
        <div className={FILL_HEADER_CLASS}>填充</div>
        <div
          data-testid="fill-structure-mixed"
          className="mx-3.5 flex flex-col gap-2 text-[11px] text-[#777777]"
        >
          <span>填充结构不一致，显示为混合</span>
          <span className="text-[10px] text-[#8A8C93]">
            {structureKinds.join('、')}
          </span>
          {unifyOpen ? (
            <>
              <label className={CONTROL_CLASS}>
                <span className="shrink-0">统一填充来源</span>
                <select
                  aria-label="统一填充来源"
                  data-testid="fill-unify-source"
                  value={selectedSourceId}
                  onChange={(event) => setUnifySourceId(event.target.value)}
                  className={SELECT_CLASS}
                >
                  {elements.map((element) => (
                    <option key={element.id} value={element.id}>
                      {elementLabel(element)}
                    </option>
                  ))}
                </select>
              </label>
              <div className="flex gap-1">
                <button
                  type="button"
                  data-testid="fill-unify-confirm"
                  onClick={confirmUnify}
                  className={SMALL_BUTTON_CLASS}
                >
                  确认
                </button>
                <button
                  type="button"
                  data-testid="fill-unify-cancel"
                  onClick={() => setUnifyOpen(false)}
                  className={SMALL_BUTTON_CLASS}
                >
                  取消
                </button>
              </div>
            </>
          ) : (
            <button
              type="button"
              data-testid="fill-unify-start"
              onClick={() => {
                setUnifySourceId(firstElementId);
                setUnifyOpen(true);
              }}
              className={`${SMALL_BUTTON_CLASS} self-start`}
            >
              统一填充
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      data-testid="fill-section"
      data-property-id="fill"
      className={FILL_SECTION_CLASS}
    >
      <div className={FILL_HEADER_CLASS}>
        <span>填充</span>
        <ControlTooltip content="添加填充">
          <button
            type="button"
            aria-label="添加填充"
            data-testid="fill-add"
            onClick={() => {
              pickerEditBase.current = null;
              setOpenPicker(null);
              applyStructural((current) => addSolidFillLayer(current));
            }}
            className="flex size-[15px] cursor-pointer items-center justify-center text-[#54545A]"
          >
            <Plus size={15} />
          </button>
        </ControlTooltip>
      </div>

      {displayLayers.map(({ layer, storageIndex }, displayIndex) => {
        const number = displayIndex + 1;
        // Structure already matches, so every element has the same layer kind
        // at this index and only the field values may differ.
        const sharedLayers = layersByElement.map(
          (stack) => stack[storageIndex] ?? layer,
        );
        const colors = sharedLayers.map((current) =>
          current.type === 'color'
            ? (resolvedColor(current, variables) ?? '#000000')
            : '#000000',
        );
        const color = firstValue(colors);
        const colorMixed = mixedValues(colors);
        /** Previews an edit of each element's own color at this layer. */
        const previewColor = (colorFor: (current: string) => string) => {
          pickerEditBase.current ??= { layers: draftsRef.current };
          applyPreview((current) => {
            const currentLayer = current[storageIndex];
            if (currentLayer?.type !== 'color') {
              return current;
            }
            const currentColor =
              resolvedColor(currentLayer, variables) ?? '#000000';
            return setFillLayerColor(
              current,
              storageIndex,
              colorFor(currentColor),
            );
          });
        };
        const opacities = sharedLayers.map((current) =>
          resolvedLayerOpacity(current, variables),
        );
        const opacityPercents = opacities.map((opacity) =>
          opacity === undefined ? 100 : opacity * 100,
        );
        const opacityMixed = mixedValues(opacityPercents);
        const opacityPercent = opacities.every(
          (opacity) => opacity === undefined,
        )
          ? undefined
          : firstValue(opacityPercents);
        const opacityField = (
          <FillPercentField
            label={`第 ${number} 层不透明度`}
            testId={`fill-opacity-${number}`}
            percent={opacityPercent}
            mixed={opacityMixed}
            resetKey={resetKey}
            fallbackPercent={100}
            onPreview={(percent) =>
              applyPreview((current) =>
                setFillLayerOpacity(
                  current,
                  storageIndex,
                  percent === undefined ? undefined : percent / 100,
                ),
              )
            }
            onCommit={commitFill}
            onCancel={cancelFill}
          />
        );
        const imageLayers = sharedLayers.filter(
          (current): current is ImageFillLayer => current.type === 'image',
        );
        const imageUrls = imageLayers.map(
          (current) => resolvedStringValue(current.url, variables) ?? '',
        );
        const imageUrl = imageUrls[0] ?? '';
        const imageUrlMixed = mixedValues(imageUrls);
        const imageModes = imageLayers.map(
          (current) => current.mode ?? DEFAULT_IMAGE_FIT_MODE,
        );
        const imageModeMixed = mixedValues(imageModes);
        const imageError = firstResourceError(imageUrls, imageErrors);
        const shaderLayers = sharedLayers.filter(
          (current): current is ShaderFillLayer => current.type === 'shader',
        );
        const shaderUrls = shaderLayers.map(
          (current) => resolvedStringValue(current.url, variables) ?? '',
        );
        const shaderUrl = shaderUrls[0] ?? '';
        const shaderUrlMixed = mixedValues(shaderUrls);
        const shaderError = firstResourceError(shaderUrls, shaderErrors);
        const gradientLayers = sharedLayers.filter(
          (current): current is GradientFillLayer =>
            current.type === 'gradient',
        );
        const dropPosition =
          dropTarget?.index === storageIndex ? dropTarget.position : undefined;
        return (
          <div
            key={`${firstElementId}:${storageIndex}`}
            data-testid={`fill-layer-${number}`}
            data-fill-layer=""
            className="relative"
            onDragOver={(event) => {
              const source = draggedLayer.current;
              if (source === null) return;
              if (source === storageIndex) {
                setDropTarget(null);
                return;
              }
              event.preventDefault();
              event.dataTransfer.dropEffect = 'move';
              const position = fillDropPosition(
                event.currentTarget,
                event.clientY,
              );
              setDropTarget((current) =>
                current?.index === storageIndex && current.position === position
                  ? current
                  : { index: storageIndex, position },
              );
            }}
            onDragLeave={(event) => {
              if (
                event.relatedTarget instanceof Node &&
                event.currentTarget.contains(event.relatedTarget)
              )
                return;
              setDropTarget((current) =>
                current?.index === storageIndex ? null : current,
              );
            }}
            onDrop={(event) => {
              const source = draggedLayer.current;
              if (source === null) return;
              event.preventDefault();
              event.stopPropagation();
              draggedLayer.current = null;
              setDropTarget(null);
              if (source === storageIndex) return;
              const position = fillDropPosition(
                event.currentTarget,
                event.clientY,
              );
              // The inspector shows the stored bottom-to-top order in reverse.
              // Removing the source shifts a later insertion boundary down.
              const boundary = storageIndex + (position === 'before' ? 1 : 0);
              reorderLayer(source, boundary - (source < boundary ? 1 : 0));
            }}
          >
            {dropPosition === undefined ? null : (
              <RowDropIndicator
                position={dropPosition}
                testId={`fill-drop-${dropPosition}`}
              />
            )}
            <div
              data-fill-row=""
              className="group/fill relative flex h-[34px] items-center gap-1 px-3.5 hover:bg-[#EAF1FE]"
            >
              {layers.length > 1 ? (
                <button
                  type="button"
                  aria-label={`排序第 ${number} 层填充`}
                  aria-keyshortcuts="ArrowUp ArrowDown"
                  data-testid={`fill-grip-${number}`}
                  draggable
                  onDragStart={(event) => {
                    draggedLayer.current = storageIndex;
                    event.dataTransfer.effectAllowed = 'move';
                    event.dataTransfer.setData(
                      'application/x-design-ai-fill',
                      String(storageIndex),
                    );
                  }}
                  onDragEnd={() => {
                    draggedLayer.current = null;
                    setDropTarget(null);
                  }}
                  onKeyDown={(event) => {
                    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')
                      return;
                    event.preventDefault();
                    event.stopPropagation();
                    const row =
                      event.currentTarget.closest('[data-fill-layer]');
                    const target =
                      event.key === 'ArrowUp'
                        ? row?.previousElementSibling
                        : row?.nextElementSibling;
                    target
                      ?.querySelector<HTMLButtonElement>(
                        'button[draggable="true"]',
                      )
                      ?.focus();
                    reorderLayer(
                      storageIndex,
                      storageIndex + (event.key === 'ArrowUp' ? 1 : -1),
                    );
                  }}
                  className="absolute left-0.5 flex size-3 cursor-grab items-center justify-center text-[#8A8A90] opacity-0 group-hover/fill:opacity-100 focus-visible:opacity-100 active:cursor-grabbing"
                >
                  <GripVertical size={12} />
                </button>
              ) : null}
              <div className={cn(FILL_FIELD_CLASS, 'flex-1 gap-[7px]')}>
                {layer.type === 'color' ? (
                  <>
                    <Popover
                      open={openPicker === storageIndex}
                      onOpenChange={(open) => {
                        if (!open && openPicker === storageIndex)
                          cancelPickerEdit();
                        setOpenPicker((current) =>
                          open
                            ? storageIndex
                            : current === storageIndex
                              ? null
                              : current,
                        );
                      }}
                    >
                      <PopoverTrigger asChild>
                        <button
                          type="button"
                          aria-label={`第 ${number} 层颜色`}
                          data-testid={`fill-color-${number}`}
                          className="size-[18px] shrink-0 cursor-pointer rounded-full shadow-[inset_0_0_0_1px_#0000001a]"
                          style={{
                            backgroundColor:
                              normalizeHexColor(color) ?? '#000000',
                          }}
                        />
                      </PopoverTrigger>
                      <PopoverContent
                        ref={pickerContent}
                        data-testid="fill-picker"
                        aria-label="取色器"
                        side="left"
                        align="start"
                        sideOffset={20}
                        collisionPadding={8}
                        className="w-[272px] max-w-[var(--radix-popover-content-available-width)] max-h-[var(--radix-popover-content-available-height)] overflow-auto rounded-[14px] border-0 bg-white p-0 shadow-[0_6px_22px_#00000014] inset-ring inset-ring-[#ECECEE]"
                        onOpenAutoFocus={(event) => {
                          event.preventDefault();
                          pickerContent.current?.focus();
                        }}
                        onEscapeKeyDown={cancelPickerEdit}
                        onInteractOutside={() => {
                          const focused = window.document.activeElement;
                          if (
                            focused instanceof HTMLInputElement &&
                            pickerContent.current?.contains(focused)
                          ) {
                            focused.blur();
                          }
                        }}
                      >
                        <SolidFillPicker
                          number={number}
                          colors={colors}
                          resetKey={resetKey}
                          onTypeChange={(type) => {
                            typeFocusIndex.current = storageIndex;
                            changeLayerType(storageIndex, type);
                          }}
                          onPreview={previewColor}
                          onCommit={commitPickerEdit}
                          onCancel={cancelPickerEdit}
                        />
                      </PopoverContent>
                    </Popover>
                    <FillHexField
                      label={`第 ${number} 层 HEX`}
                      testId={`fill-hex-${number}`}
                      color={color}
                      mixed={colorMixed}
                      resetKey={resetKey}
                      inline
                      onPreview={(next) =>
                        applyPreview((current) =>
                          setFillLayerColor(current, storageIndex, next),
                        )
                      }
                      onCommit={commitFill}
                      onCancel={cancelFill}
                    />
                  </>
                ) : (
                  <select
                    ref={(select) => {
                      if (
                        select !== null &&
                        typeFocusIndex.current === storageIndex
                      ) {
                        typeFocusIndex.current = null;
                        select.focus();
                      }
                    }}
                    aria-label={`第 ${number} 层填充类型`}
                    data-testid={`fill-type-${number}`}
                    value={layer.type}
                    onChange={(event) =>
                      changeLayerType(
                        storageIndex,
                        event.currentTarget.value as FillLayer['type'],
                      )
                    }
                    className="min-w-0 flex-1 cursor-pointer bg-transparent outline-none"
                  >
                    <option value="color">纯色</option>
                    <option value="gradient">渐变</option>
                    <option value="image">图片</option>
                    <option value="shader">着色器</option>
                  </select>
                )}
              </div>
              {opacityField}
              <button
                type="button"
                aria-label={`第 ${number} 层填充显隐`}
                disabled
                className={cn(FILL_ROW_ACTION_CLASS, 'size-[15px]')}
              >
                <Eye size={15} />
              </button>
              <button
                type="button"
                aria-label={`删除第 ${number} 层填充`}
                data-testid={`fill-remove-${number}`}
                onClick={() => {
                  pickerEditBase.current = null;
                  setOpenPicker(null);
                  applyStructural((current) =>
                    removeFillLayer(current, storageIndex),
                  );
                }}
                className={cn(FILL_ROW_ACTION_CLASS, 'size-3.5 cursor-pointer')}
              >
                <Minus size={14} />
              </button>
            </div>
            {layer.type === 'color' ? null : (
              <div className="flex flex-col gap-1.5 px-3.5">
                {layer.type === 'gradient' ? (
                  <select
                    aria-label={`第 ${number} 层渐变类型`}
                    data-testid={`fill-gradient-type-${number}`}
                    value={layer.gradientType}
                    onChange={(event) =>
                      applyStructural((current) =>
                        setGradientFillType(
                          current,
                          storageIndex,
                          event.target.value as GradientType,
                        ),
                      )
                    }
                    className={SELECT_CLASS}
                  >
                    {GRADIENT_TYPE_OPTIONS.map((gradientType) => (
                      <option key={gradientType} value={gradientType}>
                        {GRADIENT_TYPE_LABELS[gradientType]}
                      </option>
                    ))}
                  </select>
                ) : null}
                {layer.type === 'gradient' &&
                gradientLayers[0] !== undefined ? (
                  <>
                    <GradientFillFields
                      layer={gradientLayers[0]}
                      layers={gradientLayers}
                      number={number}
                      storageIndex={storageIndex}
                      variables={variables}
                      resetKey={resetKey}
                      onPreviewEdit={applyPreview}
                      onCommit={commitFill}
                      onCancel={cancelFill}
                    />
                  </>
                ) : null}

                {layer.type === 'image' ? (
                  <>
                    <div className={ROW_CONTROLS_CLASS}>
                      <ResourceUrlField
                        label={`第 ${number} 层图片地址`}
                        testId={`fill-image-url-${number}`}
                        url={imageUrl}
                        mixed={imageUrlMixed}
                        resetKey={resetKey}
                        onPreview={(url) =>
                          applyPreview((current) =>
                            setFillLayerImageUrl(current, storageIndex, url),
                          )
                        }
                        onCommit={commitFill}
                        onCancel={cancelFill}
                        onEmpty={onCancel}
                      />
                      <ControlTooltip content="选择本地图片">
                        <button
                          type="button"
                          aria-label={`第 ${number} 层选择本地图片`}
                          data-testid={`fill-image-choose-${number}`}
                          onClick={() => void chooseLocalImage(storageIndex)}
                          className={SMALL_BUTTON_CLASS}
                        >
                          <ImagePlus size={12} />
                          本地图片
                        </button>
                      </ControlTooltip>
                    </div>
                    <div className={ROW_CONTROLS_CLASS}>
                      <select
                        aria-label={`第 ${number} 层图片适配`}
                        data-testid={`fill-image-mode-${number}`}
                        value={
                          imageModeMixed
                            ? ''
                            : (imageModes[0] ?? DEFAULT_IMAGE_FIT_MODE)
                        }
                        onChange={(event) => {
                          if (event.target.value === '') {
                            return;
                          }
                          applyCommit((current) =>
                            setFillLayerImageMode(
                              current,
                              storageIndex,
                              event.target.value as ImageFitMode,
                            ),
                          );
                        }}
                        className={SELECT_CLASS}
                      >
                        {imageModeMixed ? <option value="">混合</option> : null}
                        {IMAGE_FIT_MODES.map((mode) => (
                          <option key={mode} value={mode}>
                            {IMAGE_FIT_LABELS[mode]}
                          </option>
                        ))}
                      </select>
                    </div>
                    {imageError === undefined ? null : (
                      <FillResourceError
                        kind="image"
                        number={number}
                        message={imageError}
                        onRetry={onRetryImage}
                      />
                    )}
                  </>
                ) : null}

                {layer.type === 'shader' && shaderLayers[0] !== undefined ? (
                  <>
                    <div className={ROW_CONTROLS_CLASS}>
                      <ResourceUrlField
                        label={`第 ${number} 层着色器地址`}
                        testId={`fill-shader-url-${number}`}
                        url={shaderUrl}
                        mixed={shaderUrlMixed}
                        resetKey={resetKey}
                        placeholder="填写着色器 GLSL 地址"
                        onPreview={(url) =>
                          applyPreview((current) =>
                            setFillLayerShaderUrl(current, storageIndex, url),
                          )
                        }
                        onCommit={commitFill}
                        onCancel={cancelFill}
                        onEmpty={onCancel}
                      />
                    </div>
                    <ShaderFillFields
                      layer={shaderLayers[0]}
                      layers={shaderLayers}
                      number={number}
                      storageIndex={storageIndex}
                      variables={variables}
                      resetKey={resetKey}
                      onPreviewEdit={applyPreview}
                      onApplyEdit={applyCommit}
                      onCommit={commitFill}
                      onCancel={cancelFill}
                    />
                    {shaderError === undefined ? null : (
                      <FillResourceError
                        kind="shader"
                        number={number}
                        message={shaderError}
                        onRetry={onRetryShader}
                      />
                    )}
                  </>
                ) : null}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
