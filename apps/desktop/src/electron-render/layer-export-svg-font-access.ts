export interface LayerSvgLocalFont {
  family: string;
  fullName: string;
  postscriptName: string;
  style: string;
  blob(): Promise<Blob>;
}

declare global {
  interface Window {
    queryLocalFonts?(): Promise<readonly LayerSvgLocalFont[]>;
  }
}

/** Requests font access before the export click loses user activation. */
export function requestLayerSvgFonts():
  | Promise<readonly LayerSvgLocalFont[]>
  | undefined {
  return window.queryLocalFonts?.().catch(() => []);
}
