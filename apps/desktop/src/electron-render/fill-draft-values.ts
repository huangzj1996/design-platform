import { normalizeHexColor, withHexColorRgb } from '@design-ai/editor-core';
import type { DraftParseResult } from './use-draft-input';

export function parseHexDraft(text: string): DraftParseResult<string> {
  const color = normalizeHexColor(text);
  return color === undefined
    ? { status: 'invalid' }
    : { status: 'valid', value: color };
}

/** A six-digit picker edit replaces RGB while an eight-digit edit sets RGBA. */
export function applyPickerHex(color: string, hex: string): string {
  return hex.length === 9 ? hex : withHexColorRgb(color, hex);
}

export function parseGradientNumber(
  text: string,
  {
    scale,
    min,
    max,
  }: { readonly scale: number; readonly min?: number; readonly max?: number },
): DraftParseResult<number> {
  const parsed = Number(text);
  if (
    text.trim() === '' ||
    !Number.isFinite(parsed) ||
    (min !== undefined && parsed < min * scale) ||
    (max !== undefined && parsed > max * scale)
  ) {
    return { status: 'invalid' };
  }
  return { status: 'valid', value: parsed / scale };
}
