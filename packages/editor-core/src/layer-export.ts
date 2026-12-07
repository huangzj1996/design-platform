export const LAYER_EXPORT_FORMATS = {
  png: { name: 'PNG', extensions: ['png'] },
  jpeg: { name: 'JPEG', extensions: ['jpeg', 'jpg'] },
  webp: { name: 'WebP', extensions: ['webp'] },
  svg: { name: 'SVG', extensions: ['svg'] },
} as const;

export const LAYER_EXPORT_SCALES = [1, 2, 3] as const;

export type LayerExportFormat = keyof typeof LAYER_EXPORT_FORMATS;
export type LayerExportScale = (typeof LAYER_EXPORT_SCALES)[number];

export function isLayerExportFormat(
  value: unknown,
): value is LayerExportFormat {
  return (
    typeof value === 'string' && Object.hasOwn(LAYER_EXPORT_FORMATS, value)
  );
}
