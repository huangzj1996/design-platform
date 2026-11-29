import {
  resolveVariableValue,
  type DesignElement,
  type DesignVariables,
} from '@design-ai/design-schema';
import {
  addSolidFillLayer,
  hexColorAlphaPercent,
  hexColorRgb,
  moveFillLayer,
  normalizeHexColor,
  removeFillLayer,
  setFillLayerColor,
  setFillLayerOpacity,
  withHexColorAlpha,
  withHexColorRgb,
  type ElementPatch,
  type FillLayer,
} from '@design-ai/editor-core';
import { ArrowDown, ArrowUp, Minus, Plus } from 'lucide-react';
import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
} from 'react';
import { CONTROL_CLASS, INPUT_CLASS } from './inspector-styles';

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
const UNIT_CLASS = 'shrink-0 font-mono text-[11px] text-[#777777]';
const DEFAULT_BADGE_CLASS =
  'shrink-0 rounded bg-[#EDEDED] px-1 text-[10px] text-[#777777]';
const ICON_BUTTON_CLASS =
  'flex size-5 shrink-0 cursor-pointer items-center justify-center rounded text-[#6B7280] hover:bg-[#ECEDEF] disabled:cursor-not-allowed disabled:opacity-40';
const ADD_BUTTON_CLASS =
  'flex size-5 shrink-0 cursor-pointer items-center justify-center rounded text-[#6B7280] hover:bg-[#ECEDEF]';

const LAYER_KIND_LABELS: Readonly<Record<FillLayer['type'], string>> = {
  color: '纯色',
  gradient: '渐变',
  image: '图片',
  shader: '着色器',
};

/** Displayed alpha percentage for the bound or literal color of one layer. */
function resolvedColor(
  layer: FillLayer | undefined,
  variables: Readonly<DesignVariables>,
): string | undefined {
  if (layer?.type !== 'color') {
    return undefined;
  }
  const value = resolveVariableValue(layer.color, variables);
  return typeof value === 'string' ? value : layer.color;
}

function resolvedNumber(
  value: unknown,
  variables: Readonly<DesignVariables>,
): number | undefined {
  const resolved = resolveVariableValue(value, variables);
  return typeof resolved === 'number' ? resolved : undefined;
}

function displayPercent(value: number): string {
  return String(Number(value.toFixed(10)));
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
  const [draft, setDraftState] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);
  const draftRef = useRef<string | null>(null);
  const invalidRef = useRef(false);
  const cancelledRef = useRef(false);

  const setDraft = (next: string | null) => {
    draftRef.current = next;
    setDraftState(next);
  };

  const setInvalidValue = (next: boolean) => {
    invalidRef.current = next;
    setInvalid(next);
  };

  useEffect(() => {
    setDraft(null);
    setInvalidValue(false);
    cancelledRef.current = false;
  }, [resetKey]);

  const cancel = () => {
    cancelledRef.current = true;
    setDraft(null);
    setInvalidValue(false);
    onCancel();
  };

  const commit = () => {
    if (draftRef.current === null) {
      return;
    }
    if (invalidRef.current) {
      cancel();
      return;
    }
    onCommit();
    setDraft(null);
  };

  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    const text = event.target.value;
    setDraft(text);
    const normalized = normalizeHexColor(text);
    if (normalized === undefined) {
      setInvalidValue(true);
      // An incomplete or illegal color restores the committed preview.
      onCancel();
      return;
    }
    setInvalidValue(false);
    onPreview(normalized);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      if (!invalidRef.current) {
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
  };

  const handleBlur = () => {
    if (cancelledRef.current) {
      cancelledRef.current = false;
      return;
    }
    commit();
  };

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

interface FillPercentFieldProps {
  label: string;
  testId: string;
  /** Current percentage; `undefined` means the declaration is absent. */
  percent: number | undefined;
  /** Committed element identity; a new object discards the local draft. */
  resetKey: unknown;
  /** Value shown and previewed when the declaration is absent. */
  fallbackPercent: number;
  onPreview: (percent: number | undefined) => void;
  onCommit: () => void;
  onCancel: () => void;
}

/**
 * Percentage input used by color transparency and layer opacity. Both are
 * stored as 0–1 but displayed as 0–100, and an empty value removes the
 * declaration so its default applies.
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
  const [draft, setDraftState] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);
  const draftRef = useRef<string | null>(null);
  const invalidRef = useRef(false);
  const cancelledRef = useRef(false);

  const setDraft = (next: string | null) => {
    draftRef.current = next;
    setDraftState(next);
  };

  const setInvalidValue = (next: boolean) => {
    invalidRef.current = next;
    setInvalid(next);
  };

  useEffect(() => {
    setDraft(null);
    setInvalidValue(false);
    cancelledRef.current = false;
  }, [resetKey]);

  const cancel = () => {
    cancelledRef.current = true;
    setDraft(null);
    setInvalidValue(false);
    onCancel();
  };

  const commit = () => {
    if (draftRef.current === null) {
      return;
    }
    if (invalidRef.current) {
      cancel();
      return;
    }
    onCommit();
    setDraft(null);
  };

  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    const text = event.target.value;
    setDraft(text);
    if (text === '') {
      setInvalidValue(false);
      onPreview(undefined);
      return;
    }
    const parsed = Number(text);
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100) {
      setInvalidValue(true);
      onCancel();
      return;
    }
    setInvalidValue(false);
    onPreview(parsed);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      if (!invalidRef.current) {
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
  };

  const handleBlur = () => {
    if (cancelledRef.current) {
      cancelledRef.current = false;
      return;
    }
    commit();
  };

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
        value={draft ?? displayPercent(shown)}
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

export interface FillPropertyControlProps {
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
 * Multi-layer solid fill editor. The panel lists the visually top-most layer
 * first while the document keeps the bottom-to-top order, new layers go on
 * top, and removing every layer clears the declaration.
 */
export function FillPropertyControl({
  path,
  element,
  variables,
  onPreview,
  onCommit,
  onCancel,
}: FillPropertyControlProps) {
  const [draft, setDraftState] = useState<FillLayer[] | null>(null);
  const draftRef = useRef<FillLayer[] | null>(null);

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

  const previewFill = (next: FillLayer[]) => {
    setDraft(next);
    onPreview({ [path]: next.length === 0 ? undefined : next });
  };

  const commitFill = () => {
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
            applyStructuralFill(addSolidFillLayer(currentLayers()))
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
        const colorLayer = layer.type === 'color' ? layer : undefined;
        const color = resolvedColor(layer, variables);
        const layerOpacity = resolvedNumber(layer.opacity, variables);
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
                        currentLayers(),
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
                        currentLayers(),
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
                      removeFillLayer(currentLayers(), storageIndex),
                    )
                  }
                  className={ICON_BUTTON_CLASS}
                >
                  <Minus size={12} />
                </button>
              </div>
            </div>

            {colorLayer !== undefined && color !== undefined ? (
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
                  <FillPercentField
                    label={`第 ${number} 层不透明度`}
                    testId={`fill-opacity-${number}`}
                    percent={
                      layerOpacity === undefined
                        ? undefined
                        : Number((layerOpacity * 100).toFixed(10))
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
                </div>
              </>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
