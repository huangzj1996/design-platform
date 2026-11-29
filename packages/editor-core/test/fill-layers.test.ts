import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SOLID_FILL_COLOR,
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
  type FillLayer,
} from '../src/fill-layers';

const layers: readonly FillLayer[] = [
  { type: 'color', color: '#112233' },
  { type: 'color', color: '#44556680', opacity: 0.5 },
];

describe('fill color values', () => {
  it('normalizes typed colors and rejects incomplete values', () => {
    expect(normalizeHexColor(' 112233 ')).toBe('#112233');
    expect(normalizeHexColor('#11223380')).toBe('#11223380');
    expect(normalizeHexColor('11223')).toBeUndefined();
    expect(normalizeHexColor('not-a-color')).toBeUndefined();
    expect(hexColorRgb('#11223380')).toBe('#112233');
    expect(hexColorRgb('not-a-color')).toBe('#000000');
  });

  it('keeps color alpha independent from the picked RGB channels', () => {
    expect(withHexColorRgb('#11223380', '#445566')).toBe('#44556680');
    expect(withHexColorRgb('#112233', '#445566')).toBe('#445566');
  });

  it('converts transparency between hex alpha and whole percentages', () => {
    expect(hexColorAlphaPercent('#112233')).toBe(100);
    expect(hexColorAlphaPercent('#11223380')).toBe(50);
    expect(withHexColorAlpha('#11223380', 50)).toBe('#11223380');
    expect(withHexColorAlpha('#11223380', 100)).toBe('#112233');
    expect(withHexColorAlpha('#112233', 0)).toBe('#11223300');
  });
});

describe('fill layer order', () => {
  it('appends new solid layers above the stored list', () => {
    expect(addSolidFillLayer(layers)).toEqual([
      ...layers,
      { type: 'color', color: DEFAULT_SOLID_FILL_COLOR },
    ]);
    expect(addSolidFillLayer(undefined)).toEqual([
      { type: 'color', color: DEFAULT_SOLID_FILL_COLOR },
    ]);
  });

  it('removes and moves layers by their stored bottom-to-top index', () => {
    expect(removeFillLayer(layers, 0)).toEqual([layers[1]]);
    expect(removeFillLayer(layers, 5)).toEqual(layers);
    expect(moveFillLayer(layers, 0, 1)).toEqual([layers[1], layers[0]]);
    expect(moveFillLayer(layers, 1, 1)).toEqual(layers);
    expect(moveFillLayer(layers, 0, 5)).toEqual(layers);
  });
});

describe('fill layer edits', () => {
  it('updates one solid color without disturbing its layer opacity', () => {
    expect(setFillLayerColor(layers, 1, '#778899')).toEqual([
      { type: 'color', color: '#112233' },
      { type: 'color', color: '#778899', opacity: 0.5 },
    ]);
    // The source list stays untouched.
    expect(layers[1]).toEqual({
      type: 'color',
      color: '#44556680',
      opacity: 0.5,
    });
  });

  it('updates one layer opacity and clears the declaration when absent', () => {
    expect(setFillLayerOpacity(layers, 1, 0.25)).toEqual([
      { type: 'color', color: '#112233' },
      { type: 'color', color: '#44556680', opacity: 0.25 },
    ]);
    expect(setFillLayerOpacity(layers, 1, undefined)).toEqual([
      { type: 'color', color: '#112233' },
      { type: 'color', color: '#44556680' },
    ]);
  });

  it('leaves other layer types and out-of-range indices untouched', () => {
    const mixed: readonly FillLayer[] = [
      { type: 'color', color: '#112233' },
      { type: 'image', url: 'https://example.com/image.png' },
    ];
    expect(setFillLayerColor(mixed, 1, '#778899')).toEqual(mixed);
    expect(setFillLayerOpacity(mixed, 1, 0.25)).toEqual(mixed);
    expect(setFillLayerColor(layers, 5, '#778899')).toEqual(layers);
    expect(setFillLayerOpacity(layers, -1, 0.25)).toEqual(layers);
  });
});
