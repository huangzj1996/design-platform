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
  hexColorAlphaPercent,
  hexColorRgb,
  moveFillLayer,
  normalizeHexColor,
  removeFillLayer,
  removeShaderUniform,
  renameShaderUniform,
  resolveShaderUniforms,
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
  setShaderUniformType,
  setShaderUniformValue,
  shaderUniformTypeOfValue,
  withHexColorAlpha,
  withHexColorRgb,
  type ElementPatch,
  type FillLayer,
  type GradientFillLayer,
  type GradientType,
  type ImageFitMode,
  type ShaderFillLayer,
  type ShaderUniformType,
  type ShaderUniformValue,
} from '@design-ai/editor-core';
import { ArrowDown, ArrowUp, ImagePlus, Minus, Plus } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  CONTROL_CLASS,
  DEFAULT_BADGE_CLASS,
  INPUT_CLASS,
  UNIT_CLASS,
} from './inspector-styles';
import { displayNumber } from './lib/format';
import { useDraftInput, type DraftParseResult } from './use-draft-input';

const ROW_CLASS =
  'flex flex-col gap-1.5 rounded-lg border border-[#E9E9E9] bg-[#FAFAFA] p-2';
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
const IMAGE_ERROR_CLASS = 'text-[10px] text-destructive';

const IMAGE_FIT_LABELS: Readonly<Record<ImageFitMode, string>> = {
  cover: '裁剪填充',
  contain: '完整显示',
  stretch: '拉伸',
};

const LAYER_KIND_LABELS: Readonly<Record<FillLayer['type'], string>> = {
  color: '纯色',
  gradient: '渐变',
  image: '图片',
  shader: '着色器',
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
        value={draft ?? displayNumber(value * scale)}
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
  /** Committed element identity; a new object discards the local draft. */
  resetKey: unknown;
  onPreview: (color: string) => void;
  onCommit: () => void;
  onCancel: () => void;
}

/** HEX text editor for one layer; valid values preview, Enter/blur commits. */
function FillHexField({
  label,
  testId,
  color,
  resetKey,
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

  return (
    <label
      className={`${CONTROL_CLASS} min-w-0 flex-1 ${
        invalid ? 'border-destructive' : ''
      }`}
    >
      <input
        type="text"
        aria-label={label}
        aria-invalid={invalid || undefined}
        data-testid={testId}
        value={draft ?? color}
        spellCheck={false}
        onChange={handleChange}
        onKeyDown={handleKeyDown}
        onBlur={handleBlur}
        className={HEX_CLASS}
      />
    </label>
  );
}

interface ImageUrlFieldProps {
  label: string;
  testId: string;
  /** Stored reference; empty while the image layer is still a draft. */
  url: string;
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
 * Image reference editor. A non-empty reference previews as it is typed and
 * commits on Enter or blur; an empty field keeps the image layer as a draft
 * without writing it to the design.
 */
function ImageUrlField({
  label,
  testId,
  url,
  resetKey,
  onPreview,
  onCommit,
  onCancel,
  onEmpty,
  placeholder = '填写图片 URL 或选择本地图片',
}: ImageUrlFieldProps) {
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
        value={draft ?? url}
        placeholder={placeholder}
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

interface FillPercentFieldProps {
  label: string;
  testId: string;
  /** Current percentage; `undefined` means the declaration is absent. */
  percent: number | undefined;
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
  const showDefault = percent === undefined && draft === null;

  return (
    <label
      className={`${PERCENT_LABEL_CLASS} ${invalid ? 'border-destructive' : ''}`}
    >
      <input
        type="number"
        aria-label={label}
        aria-invalid={invalid || undefined}
        data-testid={testId}
        min={0}
        max={100}
        step="any"
        value={draft ?? displayNumber(shown)}
        onChange={handleChange}
        onKeyDown={handleKeyDown}
        onBlur={handleBlur}
        className={PERCENT_INPUT_CLASS}
      />
      {showDefault ? (
        <span title="使用默认值" className={DEFAULT_BADGE_CLASS}>
          默认
        </span>
      ) : null}
      <span aria-hidden="true" className={UNIT_CLASS}>
        %
      </span>
    </label>
  );
}

interface GradientFillFieldsProps {
  layer: GradientFillLayer;
  /** Display number of the layer, counted from the visual top. */
  number: number;
  /** Stored bottom-to-top index used by the layer helpers. */
  storageIndex: number;
  variables: Readonly<DesignVariables>;
  /** Committed element identity; a new object discards local drafts. */
  resetKey: unknown;
  /** Latest previewed or committed layers, safe inside event handlers. */
  currentLayers: () => FillLayer[];
  onPreviewFill: (next: FillLayer[]) => void;
  onCommit: () => void;
  onCancel: () => void;
}

/** Geometry and stop editors for one gradient layer. */
function GradientFillFields({
  layer,
  number,
  storageIndex,
  variables,
  resetKey,
  currentLayers,
  onPreviewFill,
  onCommit,
  onCancel,
}: GradientFillFieldsProps) {
  const updatePoint = (
    key: 'start' | 'end' | 'center',
    axis: 'x' | 'y',
    value: number,
  ) => {
    onPreviewFill(
      setGradientPoint(currentLayers(), storageIndex, key, axis, value),
    );
  };
  const updateStop = (
    stopIndex: number,
    patch: { readonly offset?: number; readonly color?: string },
  ) => {
    onPreviewFill(
      setGradientStop(currentLayers(), storageIndex, stopIndex, patch),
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
    onPreviewFill(
      setMeshPoint(currentLayers(), storageIndex, row, column, patch),
    );
  };

  const pointFields = (
    key: 'start' | 'end' | 'center',
    prefix: string,
    testPrefix: string,
    point: { readonly x: unknown; readonly y: unknown },
  ) => (
    <div className={ROW_CONTROLS_CLASS}>
      <GradientNumberField
        label={`第 ${number} 层${prefix} X`}
        testId={`${testPrefix}-x-${number}`}
        value={resolvedNumber(point.x, variables) ?? 0}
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
        value={resolvedNumber(point.y, variables) ?? 0}
        scale={100}
        unit="%"
        resetKey={resetKey}
        onPreview={(value) => updatePoint(key, 'y', value)}
        onCommit={onCommit}
        onCancel={onCancel}
      />
    </div>
  );

  const renderGeometry = () => {
    switch (layer.gradientType) {
      case 'linear':
        return (
          <>
            {pointFields('start', '起点', 'fill-start', layer.start)}
            {pointFields('end', '终点', 'fill-end', layer.end)}
          </>
        );
      case 'radial':
        return (
          <>
            {pointFields('center', '中心', 'fill-center', layer.center)}
            <div className={ROW_CONTROLS_CLASS}>
              <GradientNumberField
                label={`第 ${number} 层半径`}
                testId={`fill-radius-${number}`}
                value={resolvedNumber(layer.radius, variables) ?? 0}
                scale={100}
                unit="%"
                min={0}
                resetKey={resetKey}
                onPreview={(value) =>
                  onPreviewFill(
                    setGradientRadius(currentLayers(), storageIndex, value),
                  )
                }
                onCommit={onCommit}
                onCancel={onCancel}
              />
            </div>
          </>
        );
      case 'angular':
        return (
          <>
            {pointFields('center', '中心', 'fill-center', layer.center)}
            <div className={ROW_CONTROLS_CLASS}>
              <GradientNumberField
                label={`第 ${number} 层旋转`}
                testId={`fill-rotation-${number}`}
                value={resolvedNumber(layer.rotation, variables) ?? 0}
                scale={1}
                unit="°"
                resetKey={resetKey}
                onPreview={(value) =>
                  onPreviewFill(
                    setGradientRotation(currentLayers(), storageIndex, value),
                  )
                }
                onCommit={onCommit}
                onCancel={onCancel}
              />
            </div>
          </>
        );
      case 'mesh':
        return layer.points.map((row, rowIndex) => (
          <div key={rowIndex} className="flex flex-col gap-1">
            {row.map((point, columnIndex) => {
              const color = resolvedFillColor(point.color, variables);
              const vertex = `${rowIndex + 1}-${columnIndex + 1}`;
              return (
                <div key={columnIndex} className="flex flex-col gap-1">
                  <div className={ROW_CONTROLS_CLASS}>
                    <span className={LAYER_KIND_CLASS}>{vertex}</span>
                    <FillColorPicker
                      label={`第 ${number} 层网格点 ${vertex} 颜色`}
                      testId={`fill-mesh-color-${number}-${vertex}`}
                      color={color}
                      onPreview={(rgb) =>
                        updateMeshPoint(rowIndex, columnIndex, {
                          color: withHexColorRgb(color, rgb),
                        })
                      }
                      onCommit={onCommit}
                    />
                    <FillHexField
                      label={`第 ${number} 层网格点 ${vertex} HEX`}
                      testId={`fill-mesh-hex-${number}-${vertex}`}
                      color={color}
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
                      value={resolvedNumber(point.x, variables) ?? 0}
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
                      value={resolvedNumber(point.y, variables) ?? 0}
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
            })}
          </div>
        ));
    }
  };

  const stopFields =
    layer.gradientType === 'mesh'
      ? null
      : layer.stops.map((stop, stopIndex) => {
          const color = resolvedFillColor(stop.color, variables);
          const offset = resolvedNumber(stop.offset, variables) ?? 0;
          // Bound the offset by its neighbours so typing cannot reorder the
          // stored stops.
          const previousOffset = resolvedNumber(
            layer.stops[stopIndex - 1]?.offset,
            variables,
          );
          const nextOffset = resolvedNumber(
            layer.stops[stopIndex + 1]?.offset,
            variables,
          );
          const lower = stopIndex === 0 ? 0 : (previousOffset ?? 0);
          const upper =
            stopIndex === layer.stops.length - 1 ? 1 : (nextOffset ?? 1);
          return (
            <div key={stopIndex} className="flex flex-col gap-1">
              <div className={ROW_CONTROLS_CLASS}>
                <GradientNumberField
                  label={`第 ${number} 层色标 ${stopIndex + 1} 位置`}
                  testId={`fill-stop-offset-${number}-${stopIndex + 1}`}
                  value={offset}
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
                    updateStop(stopIndex, {
                      color: withHexColorRgb(color, rgb),
                    })
                  }
                  onCommit={onCommit}
                />
                <FillHexField
                  label={`第 ${number} 层色标 ${stopIndex + 1} HEX`}
                  testId={`fill-stop-hex-${number}-${stopIndex + 1}`}
                  color={color}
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
        value={draft ?? displayNumber(value)}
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

  const cancel = () => {
    setDraft(null);
  };

  const commit = () => {
    const current = draftRef.current;
    if (
      current === null ||
      shaderUniformNameError(current, name, names) !== undefined
    ) {
      return;
    }
    const next = current.trim();
    if (next !== name) {
      setDraft(null);
      onRename(name, next);
    } else {
      setDraft(null);
    }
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
              if (
                draftRef.current !== null &&
                shaderUniformNameError(draftRef.current, name, names) ===
                  undefined
              ) {
                commit();
                event.currentTarget.blur();
              }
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
            const current = draftRef.current;
            if (current === null) {
              return;
            }
            if (shaderUniformNameError(current, name, names) === undefined) {
              commit();
            } else {
              cancel();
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
  layer: ShaderFillLayer;
  /** Display number of the layer, counted from the visual top. */
  number: number;
  /** Stored bottom-to-top index used by the layer helpers. */
  storageIndex: number;
  variables: Readonly<DesignVariables>;
  /** Committed element identity; a new object discards local drafts. */
  resetKey: unknown;
  /** Latest previewed or committed layers, safe inside event handlers. */
  currentLayers: () => FillLayer[];
  /** Publishes an uncommitted value edit. */
  onPreviewFill: (next: FillLayer[]) => void;
  /** Applies a structural uniform edit as one history step. */
  onApplyFill: (next: FillLayer[]) => void;
  onCommit: () => void;
  onCancel: () => void;
}

/** Uniform names, types and values for one shader fill layer. */
function ShaderFillFields({
  layer,
  number,
  storageIndex,
  variables,
  resetKey,
  currentLayers,
  onPreviewFill,
  onApplyFill,
  onCommit,
  onCancel,
}: ShaderFillFieldsProps) {
  const entries = Object.entries(layer.uniforms ?? {});
  const names = entries.map(([name]) => name);
  const resolvedUniforms =
    resolveShaderUniforms(layer.uniforms, variables) ?? {};

  const apply = (next: FillLayer[]) => {
    onApplyFill(next);
  };
  const updateValue = (name: string, value: ShaderUniformValue) => {
    onPreviewFill(
      setShaderUniformValue(currentLayers(), storageIndex, name, value),
    );
  };

  return (
    <div className="flex flex-col gap-1">
      <div className={ROW_HEADER_CLASS}>
        <span className={LAYER_KIND_CLASS}>参数</span>
        <button
          type="button"
          aria-label={`添加第 ${number} 层参数`}
          title="添加参数"
          data-testid={`shader-uniform-add-${number}`}
          onClick={() => apply(addShaderUniform(currentLayers(), storageIndex))}
          className={ADD_BUTTON_CLASS}
        >
          <Plus size={12} />
        </button>
      </div>

      {entries.map(([name, value], uniformIndex) => {
        const row = uniformIndex + 1;
        const type = shaderUniformTypeOfValue(value);
        const resolved = resolvedUniforms[name];
        const valueLabel = `第 ${number} 层参数 ${row} 值`;
        const valueTestId = `shader-uniform-value-${number}-${row}`;
        const vectorSize =
          type === undefined ? 0 : SHADER_UNIFORM_VECTOR_SIZE[type];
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
                  apply(
                    renameShaderUniform(
                      currentLayers(),
                      storageIndex,
                      from,
                      to,
                    ),
                  )
                }
              />
              <select
                aria-label={`第 ${number} 层参数 ${row} 类型`}
                data-testid={`shader-uniform-type-${number}-${row}`}
                value={type ?? 'number'}
                onChange={(event) =>
                  apply(
                    setShaderUniformType(
                      currentLayers(),
                      storageIndex,
                      name,
                      event.target.value as ShaderUniformType,
                    ),
                  )
                }
                className={SELECT_CLASS}
              >
                {SHADER_UNIFORM_TYPES.map((uniformType) => (
                  <option key={uniformType} value={uniformType}>
                    {SHADER_UNIFORM_TYPE_LABELS[uniformType]}
                  </option>
                ))}
              </select>
              <button
                type="button"
                aria-label={`删除第 ${number} 层参数 ${row}`}
                title="删除参数"
                data-testid={`shader-uniform-remove-${number}-${row}`}
                onClick={() =>
                  apply(
                    removeShaderUniform(currentLayers(), storageIndex, name),
                  )
                }
                className={ICON_BUTTON_CLASS}
              >
                <Minus size={12} />
              </button>
            </div>

            {type === 'boolean' ? (
              <div className={ROW_CONTROLS_CLASS}>
                <input
                  type="checkbox"
                  aria-label={valueLabel}
                  data-testid={valueTestId}
                  checked={resolved === true}
                  onChange={(event) =>
                    apply(
                      setShaderUniformValue(
                        currentLayers(),
                        storageIndex,
                        name,
                        event.target.checked,
                      ),
                    )
                  }
                  className="size-3.5 accent-[#0066FF]"
                />
              </div>
            ) : null}

            {type === 'number' ? (
              <div className={ROW_CONTROLS_CLASS}>
                <ShaderUniformNumberField
                  label={valueLabel}
                  testId={valueTestId}
                  value={typeof resolved === 'number' ? resolved : 0}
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
                    const numbers = Array.isArray(resolved) ? resolved : [];
                    return (
                      <ShaderUniformNumberField
                        key={component}
                        label={`${valueLabel} ${component}`}
                        testId={`${valueTestId}-${component.toLowerCase()}`}
                        prefix={component}
                        value={numbers[componentIndex] ?? 0}
                        resetKey={resetKey}
                        onPreview={(next) => {
                          const vector = Array.from(
                            { length: vectorSize },
                            (_, index) =>
                              index === componentIndex
                                ? next
                                : (numbers[index] ?? 0),
                          );
                          updateValue(name, vector as ShaderUniformValue);
                        }}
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
  element: DesignElement;
  variables: Readonly<DesignVariables>;
  /** Publishes an uncommitted fill preview. */
  onPreview: (patch: ElementPatch) => void;
  /** Commits the accumulated preview as one history step. */
  onCommit: () => void;
  /** Discards the preview and restores committed values. */
  onCancel: () => void;
}

/**
 * Multi-layer fill editor for solid colors, gradients, images and shaders.
 * The panel lists the visually top-most layer first while the document keeps
 * the bottom-to-top order, new layers go on top, and removing every layer
 * clears the declaration. An image or shader layer without a resource stays
 * an uncommitted draft until an asset or URL is provided.
 */
export function FillPropertyControl({
  path,
  element,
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
  const [draft, setDraftState] = useState<FillLayer[] | null>(null);
  const draftRef = useRef<FillLayer[] | null>(null);
  const elementRef = useRef(element);
  elementRef.current = element;

  // A new selected element starts from its committed fill.
  useEffect(() => {
    draftRef.current = null;
    setDraftState(null);
  }, [element]);

  const layers = draft ?? element.fill ?? [];
  const displayLayers = layers
    .map((layer, storageIndex) => ({ layer, storageIndex }))
    .reverse();

  const setDraft = (next: FillLayer[] | null) => {
    draftRef.current = next;
    setDraftState(next);
  };

  /** Latest previewed or committed layers, safe inside event handlers. */
  const currentLayers = (): FillLayer[] =>
    draftRef.current ?? element.fill ?? [];

  /**
   * Layers a structural edit builds on. An image or shader draft without a
   * resource is not in the document, so the edit starts from the committed
   * layers instead.
   */
  const structuralLayers = (): FillLayer[] => {
    const current = currentLayers();
    return current.some(isIncompleteResourceLayer)
      ? [...(element.fill ?? [])]
      : current;
  };

  const previewFill = (next: FillLayer[]) => {
    setDraft(next);
    // An image or shader layer without a resource stays a local draft:
    // publishing it would let a later save write an unusable fill.
    if (next.some(isIncompleteResourceLayer)) {
      onCancel();
      return;
    }
    onPreview({ [path]: next.length === 0 ? undefined : next });
  };

  const commitFill = () => {
    // A resource layer without a resource cannot be published; keep its draft
    // open instead of committing a fill the design cannot render.
    if (currentLayers().some(isIncompleteResourceLayer)) {
      return;
    }
    onCommit();
    setDraft(null);
  };

  /**
   * A field-level cancel discards the whole fill draft, because the session
   * preview holds the merged patch of every field.
   */
  const cancelFill = () => {
    setDraft(null);
    onCancel();
  };

  const applyStructuralFill = (next: FillLayer[]) => {
    previewFill(next);
    commitFill();
  };

  const updateLayerColor = (storageIndex: number, color: string) => {
    previewFill(setFillLayerColor(currentLayers(), storageIndex, color));
  };

  const updateLayerOpacity = (
    storageIndex: number,
    opacity: number | undefined,
  ) => {
    previewFill(setFillLayerOpacity(currentLayers(), storageIndex, opacity));
  };

  /**
   * Switching to an image keeps an uncommitted layer until a resource exists,
   * so an empty image fill never reaches the document or its history.
   */
  const changeLayerType = (
    storageIndex: number,
    type: 'color' | 'gradient' | 'image' | 'shader',
  ) => {
    applyStructuralFill(
      setFillLayerType(structuralLayers(), storageIndex, type),
    );
  };

  /** A fit mode completes immediately once the layer has a resource. */
  const updateImageMode = (
    storageIndex: number,
    resolvedUrl: string,
    mode: ImageFitMode,
  ) => {
    const next = setFillLayerImageMode(currentLayers(), storageIndex, mode);
    if (resolvedUrl === '') {
      setDraft(next);
      return;
    }
    applyStructuralFill(next);
  };

  /** Copies the chosen local image and commits the reference as one edit. */
  const chooseLocalImage = async (storageIndex: number) => {
    const chosen = await onChooseImage();
    if (chosen === undefined || elementRef.current !== element) {
      return;
    }
    applyStructuralFill(
      setFillLayerImageUrl(currentLayers(), storageIndex, chosen),
    );
  };

  return (
    <div
      data-testid="fill-section"
      data-property-id="fill"
      className="col-span-2 flex flex-col gap-2"
    >
      <div className={ROW_HEADER_CLASS}>
        <span className={LAYER_KIND_CLASS}>填充</span>
        <button
          type="button"
          aria-label="添加填充"
          title="添加填充"
          data-testid="fill-add"
          onClick={() =>
            applyStructuralFill(addSolidFillLayer(structuralLayers()))
          }
          className={ADD_BUTTON_CLASS}
        >
          <Plus size={13} />
        </button>
      </div>

      {displayLayers.length === 0 ? (
        <span className="text-[11px] text-[#8A8C93]">无填充</span>
      ) : null}

      {displayLayers.map(({ layer, storageIndex }, displayIndex) => {
        const number = displayIndex + 1;
        const color = resolvedColor(layer, variables);
        const layerOpacity = resolvedLayerOpacity(layer, variables);
        const opacityField = (
          <FillPercentField
            label={`第 ${number} 层不透明度`}
            testId={`fill-opacity-${number}`}
            percent={
              layerOpacity === undefined ? undefined : layerOpacity * 100
            }
            resetKey={element}
            fallbackPercent={100}
            onPreview={(percent) =>
              updateLayerOpacity(
                storageIndex,
                percent === undefined ? undefined : percent / 100,
              )
            }
            onCommit={commitFill}
            onCancel={cancelFill}
          />
        );
        const imageUrl =
          layer.type === 'image'
            ? (resolvedStringValue(layer.url, variables) ?? '')
            : undefined;
        const imageError =
          imageUrl === undefined || imageUrl === ''
            ? undefined
            : imageErrors?.get(imageUrl);
        const shaderUrl =
          layer.type === 'shader'
            ? (resolvedStringValue(layer.url, variables) ?? '')
            : undefined;
        const shaderError =
          shaderUrl === undefined || shaderUrl === ''
            ? undefined
            : shaderErrors?.get(shaderUrl);
        const canMoveUp = storageIndex < layers.length - 1;
        const canMoveDown = storageIndex > 0;
        return (
          <div
            key={`${element.id}:${displayIndex}:${storageIndex}`}
            data-testid={`fill-layer-${number}`}
            className={ROW_CLASS}
          >
            <div className={ROW_HEADER_CLASS}>
              <span className={LAYER_KIND_CLASS}>
                {number}. {LAYER_KIND_LABELS[layer.type]}
              </span>
              <div className={ROW_CONTROLS_CLASS}>
                <button
                  type="button"
                  aria-label={`上移第 ${number} 层填充`}
                  title="上移"
                  data-testid={`fill-move-up-${number}`}
                  disabled={!canMoveUp}
                  onClick={() =>
                    applyStructuralFill(
                      moveFillLayer(
                        structuralLayers(),
                        storageIndex,
                        storageIndex + 1,
                      ),
                    )
                  }
                  className={ICON_BUTTON_CLASS}
                >
                  <ArrowUp size={12} />
                </button>
                <button
                  type="button"
                  aria-label={`下移第 ${number} 层填充`}
                  title="下移"
                  data-testid={`fill-move-down-${number}`}
                  disabled={!canMoveDown}
                  onClick={() =>
                    applyStructuralFill(
                      moveFillLayer(
                        structuralLayers(),
                        storageIndex,
                        storageIndex - 1,
                      ),
                    )
                  }
                  className={ICON_BUTTON_CLASS}
                >
                  <ArrowDown size={12} />
                </button>
                <button
                  type="button"
                  aria-label={`删除第 ${number} 层填充`}
                  title="删除"
                  data-testid={`fill-remove-${number}`}
                  onClick={() =>
                    applyStructuralFill(
                      removeFillLayer(structuralLayers(), storageIndex),
                    )
                  }
                  className={ICON_BUTTON_CLASS}
                >
                  <Minus size={12} />
                </button>
              </div>
            </div>

            {layer.type === 'color' ||
            layer.type === 'gradient' ||
            layer.type === 'image' ||
            layer.type === 'shader' ? (
              <div className={ROW_CONTROLS_CLASS}>
                <select
                  aria-label={`第 ${number} 层填充类型`}
                  data-testid={`fill-type-${number}`}
                  value={layer.type}
                  onChange={(event) =>
                    changeLayerType(
                      storageIndex,
                      event.target.value as
                        | 'color'
                        | 'gradient'
                        | 'image'
                        | 'shader',
                    )
                  }
                  className={SELECT_CLASS}
                >
                  <option value="color">纯色</option>
                  <option value="gradient">渐变</option>
                  <option value="image">图片</option>
                  <option value="shader">着色器</option>
                </select>
                {layer.type === 'gradient' ? (
                  <select
                    aria-label={`第 ${number} 层渐变类型`}
                    data-testid={`fill-gradient-type-${number}`}
                    value={layer.gradientType}
                    onChange={(event) =>
                      applyStructuralFill(
                        setGradientFillType(
                          currentLayers(),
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
              </div>
            ) : null}

            {layer.type === 'color' && color !== undefined ? (
              <>
                <div className={ROW_CONTROLS_CLASS}>
                  <FillColorPicker
                    label={`第 ${number} 层颜色`}
                    testId={`fill-color-${number}`}
                    color={color}
                    onPreview={(rgb) =>
                      updateLayerColor(
                        storageIndex,
                        withHexColorRgb(color, rgb),
                      )
                    }
                    onCommit={commitFill}
                  />
                  <FillHexField
                    label={`第 ${number} 层 HEX`}
                    testId={`fill-hex-${number}`}
                    color={color}
                    resetKey={element}
                    onPreview={(next) => updateLayerColor(storageIndex, next)}
                    onCommit={commitFill}
                    onCancel={cancelFill}
                  />
                </div>
                <div className={ROW_CONTROLS_CLASS}>
                  <FillPercentField
                    label={`第 ${number} 层颜色透明度`}
                    testId={`fill-color-alpha-${number}`}
                    percent={hexColorAlphaPercent(color)}
                    resetKey={element}
                    fallbackPercent={100}
                    onPreview={(percent) =>
                      updateLayerColor(
                        storageIndex,
                        withHexColorAlpha(color, percent ?? 100) ?? color,
                      )
                    }
                    onCommit={commitFill}
                    onCancel={cancelFill}
                  />
                  {opacityField}
                </div>
              </>
            ) : null}

            {layer.type === 'gradient' ? (
              <>
                <GradientFillFields
                  layer={layer}
                  number={number}
                  storageIndex={storageIndex}
                  variables={variables}
                  resetKey={element}
                  currentLayers={currentLayers}
                  onPreviewFill={previewFill}
                  onCommit={commitFill}
                  onCancel={cancelFill}
                />
                <div className={ROW_CONTROLS_CLASS}>{opacityField}</div>
              </>
            ) : null}

            {layer.type === 'image' ? (
              <>
                <div className={ROW_CONTROLS_CLASS}>
                  <ImageUrlField
                    label={`第 ${number} 层图片地址`}
                    testId={`fill-image-url-${number}`}
                    url={imageUrl ?? ''}
                    resetKey={element}
                    onPreview={(url) =>
                      previewFill(
                        setFillLayerImageUrl(
                          currentLayers(),
                          storageIndex,
                          url,
                        ),
                      )
                    }
                    onCommit={commitFill}
                    onCancel={cancelFill}
                    onEmpty={onCancel}
                  />
                  <button
                    type="button"
                    aria-label={`第 ${number} 层选择本地图片`}
                    title="选择本地图片"
                    data-testid={`fill-image-choose-${number}`}
                    onClick={() => void chooseLocalImage(storageIndex)}
                    className={SMALL_BUTTON_CLASS}
                  >
                    <ImagePlus size={12} />
                    本地图片
                  </button>
                </div>
                <div className={ROW_CONTROLS_CLASS}>
                  <select
                    aria-label={`第 ${number} 层图片适配`}
                    data-testid={`fill-image-mode-${number}`}
                    value={layer.mode ?? DEFAULT_IMAGE_FIT_MODE}
                    onChange={(event) =>
                      updateImageMode(
                        storageIndex,
                        imageUrl ?? '',
                        event.target.value as ImageFitMode,
                      )
                    }
                    className={SELECT_CLASS}
                  >
                    {IMAGE_FIT_MODES.map((mode) => (
                      <option key={mode} value={mode}>
                        {IMAGE_FIT_LABELS[mode]}
                      </option>
                    ))}
                  </select>
                </div>
                {imageError === undefined ? null : (
                  <div className="flex flex-col gap-1">
                    <span
                      data-testid={`fill-image-error-${number}`}
                      className={IMAGE_ERROR_CLASS}
                    >
                      {imageError}
                    </span>
                    <button
                      type="button"
                      data-testid={`fill-image-retry-${number}`}
                      onClick={onRetryImage}
                      className={`${SMALL_BUTTON_CLASS} self-start`}
                    >
                      重试加载
                    </button>
                  </div>
                )}
                <div className={ROW_CONTROLS_CLASS}>{opacityField}</div>
              </>
            ) : null}

            {layer.type === 'shader' ? (
              <>
                <div className={ROW_CONTROLS_CLASS}>
                  <ImageUrlField
                    label={`第 ${number} 层着色器地址`}
                    testId={`fill-shader-url-${number}`}
                    url={shaderUrl ?? ''}
                    resetKey={element}
                    placeholder="填写着色器 GLSL 地址"
                    onPreview={(url) =>
                      previewFill(
                        setFillLayerShaderUrl(
                          currentLayers(),
                          storageIndex,
                          url,
                        ),
                      )
                    }
                    onCommit={commitFill}
                    onCancel={cancelFill}
                    onEmpty={onCancel}
                  />
                </div>
                <ShaderFillFields
                  layer={layer}
                  number={number}
                  storageIndex={storageIndex}
                  variables={variables}
                  resetKey={element}
                  currentLayers={currentLayers}
                  onPreviewFill={previewFill}
                  onApplyFill={applyStructuralFill}
                  onCommit={commitFill}
                  onCancel={cancelFill}
                />
                {shaderError === undefined ? null : (
                  <div className="flex flex-col gap-1">
                    <span
                      data-testid={`fill-shader-error-${number}`}
                      className={IMAGE_ERROR_CLASS}
                    >
                      {shaderError}
                    </span>
                    <button
                      type="button"
                      data-testid={`fill-shader-retry-${number}`}
                      onClick={onRetryShader}
                      className={`${SMALL_BUTTON_CLASS} self-start`}
                    >
                      重试加载
                    </button>
                  </div>
                )}
                <div className={ROW_CONTROLS_CLASS}>{opacityField}</div>
              </>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
