import { normalizeHexColor, withHexColorRgb } from '@design-ai/editor-core';
import type { DraftParseResult } from '@/use-draft-input';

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
