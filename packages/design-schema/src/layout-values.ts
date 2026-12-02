export const dimensionModes = ['fit_content', 'fill_container'] as const;
export const frameLayouts = ['none', 'horizontal', 'vertical'] as const;
export const frameJustifyContent = [
  'start',
  'center',
  'end',
  'space_between',
  'space_around',
] as const;
export const frameAlignItems = ['start', 'center', 'end'] as const;

/** The axis supplied by a frame's legacy stretch alignment. */
export function frameStretchAxis(
  layout: (typeof frameLayouts)[number] | undefined,
  alignItems: 'stretch' | (typeof frameAlignItems)[number] | undefined,
): 'width' | 'height' | undefined {
  if (alignItems !== 'stretch' || layout === 'none') {
    return undefined;
  }
  return layout === 'vertical' ? 'width' : 'height';
}
