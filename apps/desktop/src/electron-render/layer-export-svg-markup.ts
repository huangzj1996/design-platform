import type { IBoundsData, IMatrixData } from 'leafer-ui';

export type DefineSvg = (
  kind: string,
  render: (id: string) => string,
) => string;

export function escapeXml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

export function matrixAttribute(
  matrix: IMatrixData | undefined,
  name = 'transform',
): string {
  if (matrix === undefined) return '';
  const { a, b, c, d, e, f } = matrix;
  if (a === 1 && b === 0 && c === 0 && d === 1 && e === 0 && f === 0) return '';
  return ` ${name}="matrix(${a} ${b} ${c} ${d} ${e} ${f})"`;
}

export function boxAttributes({ x, y, width, height }: IBoundsData): string {
  return `x="${x}" y="${y}" width="${width}" height="${height}"`;
}
