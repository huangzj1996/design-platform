/// <reference types="vite/client" />

// cspell:ignore cantarell COLR consolas dejavu demi menlo noto pingfang segoe simsun songti wght yahei
import type { Font, GlyphRun } from 'fontkit';
import { Platform, type ITextDrawData, type IUI } from 'leafer-ui';
import type { LayerSvgLocalFont } from './layer-export-svg-font-access';
import { escapeXml, type DefineSvg } from './layer-export-svg-markup';

interface TextRun {
  text: string;
  x: number;
  y: number;
}

interface DecodedFont {
  font: Font;
  bytes: Uint8Array<ArrayBuffer>;
}

const bundledInter: LayerSvgLocalFont = {
  family: 'Inter',
  fullName: 'Inter Variable',
  postscriptName: 'InterVariable',
  style: 'Regular',
  async blob() {
    const { default: source } =
      await import('../../public/fonts/InterVariable.woff2?inline');
    return (await fetch(source)).blob();
  },
};

const genericFamilies: Readonly<Record<string, readonly string[]>> = {
  'sans-serif': [
    'arial',
    'helvetica',
    'liberation sans',
    'dejavu sans',
    'noto sans',
    'noto sans cjk sc',
    'microsoft yahei',
    'pingfang sc',
  ],
  serif: [
    'times new roman',
    'times',
    'liberation serif',
    'dejavu serif',
    'noto serif',
    'noto serif cjk sc',
    'simsun',
    'songti sc',
  ],
  monospace: [
    'courier new',
    'menlo',
    'consolas',
    'liberation mono',
    'dejavu sans mono',
    'noto sans mono',
    'monaco',
  ],
  'system-ui': [
    'segoe ui',
    'segoe ui variable',
    '.sf ns',
    'sf pro text',
    'ubuntu',
    'cantarell',
    'noto sans',
    'dejavu sans',
  ],
};

const weightByStyle: readonly [RegExp, number][] = [
  [/thin|hairline/i, 100],
  [/(extra|ultra)[ -]?light/i, 200],
  [/light/i, 300],
  [/medium/i, 500],
  [/semi[ -]?bold|demi/i, 600],
  [/(extra|ultra)[ -]?bold/i, 800],
  [/black|heavy/i, 900],
  [/bold/i, 700],
];

function styleDistance(face: LayerSvgLocalFont, weight: number): number {
  const faceWeight =
    weightByStyle.find(([pattern]) => pattern.test(face.style))?.[1] ?? 400;
  return (
    Math.abs(faceWeight - weight) +
    (/italic|oblique/i.test(face.style) ? 1000 : 0)
  );
}

function localCandidates(
  family: string,
  weight: number,
  fonts: readonly LayerSvgLocalFont[],
) {
  const families = (family.match(/"[^"]*"|'[^']*'|[^,]+/g) ?? []).map((part) =>
    part
      .trim()
      .replace(/^(["'])(.*)\1$/, '$2')
      .toLowerCase(),
  );
  const chosen = new Set<LayerSvgLocalFont>();
  for (const name of families) {
    const generics = Object.hasOwn(genericFamilies, name)
      ? genericFamilies[name]
      : [];
    const candidates = fonts.filter((face) => {
      const candidateFamily = face.family.toLowerCase();
      return (
        candidateFamily === name ||
        face.fullName.toLowerCase() === name ||
        generics.includes(candidateFamily)
      );
    });
    candidates.sort(
      (a, b) => styleDistance(a, weight) - styleDistance(b, weight),
    );
    for (const candidate of candidates) chosen.add(candidate);
  }
  return chosen;
}

function fontMimeType(bytes: Uint8Array): string | undefined {
  const header = new DataView(
    bytes.buffer,
    bytes.byteOffset,
    bytes.byteLength,
  ).getUint32(0);
  switch (header) {
    case 0x00010000: // TrueType
    case 0x74727565: // 'true'
      return 'font/ttf';
    case 0x4f54544f: // 'OTTO'
      return 'font/otf';
    case 0x774f4646: // 'wOFF'
      return 'font/woff';
    case 0x774f4632: // 'wOF2'
      return 'font/woff2';
  }
}

function embeddingAllowed(font: Font): boolean {
  const flags = font['OS/2']?.fsType;
  // SVG text is editable. Preview & Print fonts allow display only.
  return Boolean(
    flags &&
    !flags.bitmapOnly &&
    (flags.editable || (!flags.noEmbedding && !flags.viewOnly)),
  );
}

function textRuns({ rows }: ITextDrawData): TextRun[] {
  return rows.flatMap((row) => {
    const y = row.y ?? 0;
    if (row.text) return [{ text: row.text, x: row.x ?? 0, y }];
    return (row.data ?? []).flatMap((char) =>
      char.char ? [{ text: char.char, x: char.x ?? 0, y }] : [],
    );
  });
}

function layoutRuns(
  font: Font,
  runs: readonly TextRun[],
  canvasWidths?: { values: readonly number[]; size: number },
): GlyphRun[] | undefined {
  const layouts = [];
  for (const [index, run] of runs.entries()) {
    const layout = font.layout(run.text);
    if (layout.glyphs.some((glyph) => glyph.id === 0)) return undefined;
    if (canvasWidths) {
      const width = (layout.advanceWidth * canvasWidths.size) / font.unitsPerEm;
      const tolerance = Math.max(0.5, run.text.length * 0.06);
      if (Math.abs(width - canvasWidths.values[index]) > tolerance)
        return undefined;
    }
    layouts.push(layout);
  }
  return layouts;
}

function outlines(
  font: Font,
  layouts: readonly GlyphRun[],
  runs: readonly TextRun[],
  size: number,
): string | undefined {
  if (font.COLR || font['OS/2']?.fsType?.bitmapOnly) return undefined;
  const scale = size / font.unitsPerEm;
  const paths = [];
  for (const [runIndex, layout] of layouts.entries()) {
    let { x, y } = runs[runIndex];
    for (const [index, glyph] of layout.glyphs.entries()) {
      const position = layout.positions[index];
      const path = glyph.path;
      if (
        !path.commands.length &&
        !glyph.codePoints.every((point) =>
          /[\s\u200c\u200d]/u.test(String.fromCodePoint(point)),
        )
      )
        return undefined;
      paths.push(
        path
          .transform(
            scale,
            0,
            0,
            -scale,
            x + position.xOffset * scale,
            y - position.yOffset * scale,
          )
          .toSVG(),
      );
      x += position.xAdvance * scale;
      y -= position.yAdvance * scale;
    }
  }
  return paths.join('');
}

function matchesCanvasFont(
  canvas: NonNullable<typeof Platform.canvas>,
  face: LayerSvgLocalFont,
  drawData: ITextDrawData,
  sample: string,
  size: number,
  weight: number,
): boolean {
  const previousFont = canvas.font;
  canvas.font = drawData.font;
  const original = canvas.measureText(sample);
  const family = face.family.replaceAll('\\', '\\\\').replaceAll('"', '\\"');
  canvas.font = `${weight} ${size}px "${family}"`;
  const candidate = canvas.measureText(sample);
  canvas.font = previousFont;
  return (
    Math.abs(original.width - candidate.width) < 0.1 &&
    Math.abs(
      (original.actualBoundingBoxAscent ?? 0) -
        (candidate.actualBoundingBoxAscent ?? 0),
    ) < 0.1 &&
    Math.abs(
      (original.actualBoundingBoxDescent ?? 0) -
        (candidate.actualBoundingBoxDescent ?? 0),
    ) < 0.1
  );
}

/** Uses the row positions and font metrics resolved by the Canvas renderer. */
export function createSvgTextRenderer(
  fonts: Promise<readonly LayerSvgLocalFont[]> | undefined,
  define: DefineSvg,
) {
  const readFonts = new Map<string, Promise<DecodedFont | undefined>>();
  const embedded = new Map<string, string>();

  function decode(face: LayerSvgLocalFont): Promise<DecodedFont | undefined> {
    const existing = readFonts.get(face.postscriptName);
    if (existing) return existing;
    const task = (async () => {
      const [{ create }, blob] = await Promise.all([
        import('fontkit'),
        face.blob(),
      ]);
      const bytes = new Uint8Array(await blob.arrayBuffer());
      // The browser build accepts Uint8Array. The published typings use Node's Buffer.
      const source = create(bytes as Parameters<typeof create>[0]);
      const font =
        'fonts' in source ? source.getFont(face.postscriptName) : source;
      return font ? { font, bytes } : undefined;
    })().catch(() => undefined);
    readFonts.set(face.postscriptName, task);
    return task;
  }

  return async (
    node: IUI,
  ): Promise<((attributes: string) => string) | undefined> => {
    // Leafer computes the text rows lazily while resolving the layout bounds.
    node.getBounds('box', 'inner');
    const drawData = node.__.__textDrawData;
    if (!drawData || drawData.decorationY) return undefined;
    const runs = textRuns(drawData);
    const sample = runs.reduce(
      (longest, run) => (run.text.length > longest.length ? run.text : longest),
      '',
    );
    if (!runs.some((run) => run.text.trim())) return () => '';
    const localFonts = await fonts;
    const canvas = Platform.canvas;
    if (!canvas) return undefined;
    const size = Number(node.__.fontSize) || 16;
    const weight = Number(node.__.fontWeight) || 400;
    const candidates = localCandidates(
      node.__.fontFamily ?? 'sans-serif',
      weight,
      [bundledInter, ...(localFonts ?? [])],
    );
    const previousFont = canvas.font;
    canvas.font = drawData.font;
    const widths = {
      values: runs.map((run) => canvas.measureText(run.text).width),
      size,
    };
    canvas.font = previousFont;

    for (const face of candidates) {
      if (!matchesCanvasFont(canvas, face, drawData, sample, size, weight))
        continue;
      const decoded = await decode(face);
      if (!decoded) continue;
      try {
        const axis = decoded.font.variationAxes.wght;
        const font = axis
          ? decoded.font.getVariation({
              wght: Math.min(axis.max, Math.max(axis.min, weight)),
            })
          : decoded.font;
        if (weight >= 600 && !axis && (font['OS/2']?.usWeightClass ?? 0) < 600)
          continue;
        const mimeType = fontMimeType(decoded.bytes);
        const embed = mimeType && embeddingAllowed(font);
        // Both renderers have the same bundled face. Leave its optical sizing to SVG text.
        const layouts = layoutRuns(
          font,
          runs,
          face === bundledInter && embed ? undefined : widths,
        );
        if (!layouts) continue;
        if (embed) {
          const weightRange = axis ? `${axis.min} ${axis.max}` : weight;
          const key = `${face.postscriptName}\0${weightRange}`;
          let id = embedded.get(key);
          if (!id) {
            id = define(
              'font',
              (id) =>
                `<style>@font-face{font-family:${id};src:url(data:${mimeType};base64,${decoded.bytes.toBase64()});font-weight:${weightRange}}</style>`,
            );
            embedded.set(key, id);
          }
          return (attributes) =>
            runs
              .map(
                (run) =>
                  `<text x="${run.x}" y="${run.y}" font-family="${id}" font-size="${size}" font-weight="${weight}" xml:space="preserve"${attributes}>${escapeXml(run.text)}</text>`,
              )
              .join('');
        }
        const outline = outlines(font, layouts, runs, size);
        if (outline)
          return (attributes) =>
            `<path d="${escapeXml(outline)}"${attributes}/>`;
      } catch {
        // The next face may support this run. Canvas can render any remaining text.
      }
    }
    return undefined;
  };
}
