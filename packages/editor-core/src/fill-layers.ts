import type { DesignElement } from '@design-ai/design-schema';

/** One ordered fill layer as stored by the design document. */
export type FillLayer = NonNullable<DesignElement['fill']>[number];

/** One solid color fill layer. */
export type ColorFillLayer = Extract<FillLayer, { type: 'color' }>;

/** Color used by a newly added solid fill layer. */
export const DEFAULT_SOLID_FILL_COLOR = '#f3f4f6';

/** Whether a fill color uses the `#rrggbb` or `#rrggbbaa` form. */
export function isValidHexColor(value: string): boolean {
  return /^#[\da-f]{6}(?:[\da-f]{2})?$/i.test(value);
}

/**
 * Normalizes a typed HEX value to lower-case `#rrggbb` or `#rrggbbaa`.
 * Returns `undefined` when the input is not a complete color yet.
 */
export function normalizeHexColor(value: string): string | undefined {
  const trimmed = value.trim();
  const prefixed = trimmed.startsWith('#') ? trimmed : `#${trimmed}`;
  return isValidHexColor(prefixed) ? prefixed.toLowerCase() : undefined;
}

/** The opaque `#rrggbb` part of a color, used by the native color picker. */
export function hexColorRgb(value: string): string {
  return normalizeHexColor(value)?.slice(0, 7) ?? '#000000';
}

/**
 * Replaces a color's RGB channels while keeping its alpha byte untouched, so
 * picking a color does not disturb the independently stored transparency.
 */
export function withHexColorRgb(value: string, rgb: string): string {
  const normalized = normalizeHexColor(value);
  const alpha = normalized?.length === 9 ? normalized.slice(7) : '';
  return `${hexColorRgb(rgb)}${alpha}`;
}

/**
 * Color transparency as a whole 0–100 percentage, read from the HEX alpha
 * byte. The byte has 256 steps, so the displayed percentage is rounded rather
 * than exposing artifacts such as 50.1961 for `#rrggbb80`.
 */
export function hexColorAlphaPercent(value: string): number {
  const normalized = normalizeHexColor(value);
  if (normalized === undefined || normalized.length === 7) {
    return 100;
  }
  const alpha = Number.parseInt(normalized.slice(7, 9), 16) / 255;
  return Math.round(alpha * 100);
}

/**
 * Replaces one color's transparency while keeping its RGB channels. Fully
 * opaque colors omit the alpha byte so the document keeps the shorter form.
 */
export function withHexColorAlpha(
  value: string,
  alphaPercent: number,
): string | undefined {
  const normalized = normalizeHexColor(value);
  if (normalized === undefined) {
    return undefined;
  }
  const clamped = Math.min(100, Math.max(0, alphaPercent));
  if (clamped === 100) {
    return normalized.slice(0, 7);
  }
  const alpha = Math.round((clamped / 100) * 255);
  return `${normalized.slice(0, 7)}${alpha.toString(16).padStart(2, '0')}`;
}

/**
 * Appends a solid color layer. The document stores layers bottom to top, so
 * the new layer is the visually top-most one while the panel shows it first.
 */
export function addSolidFillLayer(
  layers: readonly FillLayer[] | undefined,
): FillLayer[] {
  return [
    ...(layers ?? []),
    { type: 'color', color: DEFAULT_SOLID_FILL_COLOR },
  ];
}

/** Removes one layer by its stored (bottom-to-top) index. */
export function removeFillLayer(
  layers: readonly FillLayer[],
  index: number,
): FillLayer[] {
  if (index < 0 || index >= layers.length) {
    return [...layers];
  }
  return layers.filter((_, current) => current !== index);
}

/** Moves one layer to another stored (bottom-to-top) index. */
export function moveFillLayer(
  layers: readonly FillLayer[],
  from: number,
  to: number,
): FillLayer[] {
  if (
    from < 0 ||
    from >= layers.length ||
    to < 0 ||
    to >= layers.length ||
    from === to
  ) {
    return [...layers];
  }
  const next = [...layers];
  const [layer] = next.splice(from, 1);
  if (layer !== undefined) {
    next.splice(to, 0, layer);
  }
  return next;
}

/**
 * Replaces one solid layer through `update`. Out-of-range indices and layers
 * of other types stay untouched.
 */
function replaceColorFillLayer(
  layers: readonly FillLayer[],
  index: number,
  update: (layer: ColorFillLayer) => ColorFillLayer,
): FillLayer[] {
  const next = [...layers];
  const layer = layers[index];
  if (layer?.type !== 'color') {
    return next;
  }
  next[index] = update(layer);
  return next;
}

/**
 * Replaces one solid layer's color while keeping its layer opacity. Layers of
 * other types are left untouched.
 */
export function setFillLayerColor(
  layers: readonly FillLayer[],
  index: number,
  color: string,
): FillLayer[] {
  return replaceColorFillLayer(layers, index, (layer) => ({
    ...layer,
    color,
  }));
}

/**
 * Replaces one solid layer's opacity. `undefined` removes the declaration so
 * the fully opaque default applies again.
 */
export function setFillLayerOpacity(
  layers: readonly FillLayer[],
  index: number,
  opacity: number | undefined,
): FillLayer[] {
  return replaceColorFillLayer(layers, index, (layer) =>
    opacity === undefined
      ? { type: 'color', color: layer.color }
      : { ...layer, opacity },
  );
}
