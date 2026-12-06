import type { StrokeV2 } from '@design-ai/design-schema';

export const DEFAULT_DASH_PATTERN = [4, 2] as const;
export const DEFAULT_CUSTOM_DASH_PATTERN = [4, 2, 1, 2] as const;

export function strokeDashPattern(
  stroke: StrokeV2,
): readonly number[] | undefined {
  switch (stroke.style) {
    case 'dashed':
      // Existing dashed strokes without a pattern used equal segments and gaps.
      return stroke.dash ?? [4, 4];
    case 'dotted':
      return [1, 3];
    case 'custom':
      return stroke.dashPattern ?? DEFAULT_CUSTOM_DASH_PATTERN;
    default:
      return undefined;
  }
}

export function strokeCap(stroke: StrokeV2): NonNullable<StrokeV2['cap']> {
  return stroke.cap ?? (stroke.style === 'dotted' ? 'round' : 'none');
}
