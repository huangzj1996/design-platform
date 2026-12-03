import {
  validateDesignDocument,
  type DesignVariables,
} from '@design-ai/design-schema';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_GRADIENT_RADIUS,
  DEFAULT_GRADIENT_STOPS,
  DEFAULT_IMAGE_FIT_MODE,
  DEFAULT_MESH_GRADIENT_POINTS,
  DEFAULT_SOLID_FILL_COLOR,
  addShaderUniform,
  addSolidFillLayer,
  createGradientFillLayer,
  createImageFillLayer,
  createShaderFillLayer,
  cloneFillLayers,
  defaultShaderUniformValue,
  fillLayerStructureKind,
  fillStructure,
  sameFillStructure,
  removeShaderUniform,
  renameShaderUniform,
  resolveShaderUniforms,
  setFillLayerShaderUrl,
  setShaderUniformType,
  setShaderUniformValue,
  shaderFillKey,
  shaderUniformTypeOfValue,
  hexColorAlphaPercent,
  hexColorRgb,
  moveFillLayer,
  normalizeHexColor,
  removeFillLayer,
  setFillLayerColor,
  setFillLayerImageMode,
  setFillLayerImageUrl,
  setFillLayerOpacity,
  setFillLayerType,
  setGradientFillType,
  setGradientPoint,
  setGradientRadius,
  setGradientRotation,
  setGradientStop,
  setMeshPoint,
  setShaderUniformComponent,
  withHexColorAlpha,
  withHexColorRgb,
  type FillLayer,
  type GradientType,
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
  it('adds translucent overlays above existing fills and starts an empty stack opaque', () => {
    expect(addSolidFillLayer(layers)).toEqual([
      ...layers,
      { type: 'color', color: DEFAULT_SOLID_FILL_COLOR, opacity: 0.2 },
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

  it('leaves non-color layers and out-of-range indices untouched', () => {
    const mixed: readonly FillLayer[] = [
      { type: 'color', color: '#112233' },
      { type: 'image', url: 'https://example.com/image.png' },
    ];
    expect(setFillLayerColor(mixed, 1, '#778899')).toEqual(mixed);
    expect(setFillLayerColor(layers, 5, '#778899')).toEqual(layers);
    expect(setFillLayerOpacity(layers, -1, 0.25)).toEqual(layers);
  });

  it('edits the opacity of any fill layer type', () => {
    const mixed: readonly FillLayer[] = [
      { type: 'color', color: '#112233' },
      {
        type: 'gradient',
        gradientType: 'linear',
        start: { x: 0, y: 0 },
        end: { x: 1, y: 1 },
        stops: DEFAULT_GRADIENT_STOPS,
      },
    ];
    expect(setFillLayerOpacity(mixed, 1, 0.25)).toEqual([
      mixed[0],
      { ...mixed[1], opacity: 0.25 },
    ]);
    expect(setFillLayerOpacity(mixed, 1, undefined)).toEqual(mixed);
  });
});

const gradientTypes: readonly GradientType[] = [
  'linear',
  'radial',
  'angular',
  'mesh',
];

describe('gradient fill layers', () => {
  it.each(gradientTypes)(
    'creates a valid %s gradient with default geometry',
    (gradientType) => {
      const result = validateDesignDocument({
        version: 2,
        children: [
          {
            id: 'shape',
            type: 'rectangle',
            width: 80,
            height: 40,
            fill: [createGradientFillLayer(gradientType)],
          },
        ],
      });
      expect(result.ok).toBe(true);
    },
  );

  it('uses distinct default geometry per gradient type', () => {
    expect(createGradientFillLayer('linear')).toEqual({
      type: 'gradient',
      gradientType: 'linear',
      start: { x: 0, y: 0.5 },
      end: { x: 1, y: 0.5 },
      stops: DEFAULT_GRADIENT_STOPS,
    });
    expect(createGradientFillLayer('radial')).toEqual({
      type: 'gradient',
      gradientType: 'radial',
      center: { x: 0.5, y: 0.5 },
      radius: DEFAULT_GRADIENT_RADIUS,
      stops: DEFAULT_GRADIENT_STOPS,
    });
    expect(createGradientFillLayer('angular')).toEqual({
      type: 'gradient',
      gradientType: 'angular',
      center: { x: 0.5, y: 0.5 },
      rotation: 0,
      stops: DEFAULT_GRADIENT_STOPS,
    });
    expect(createGradientFillLayer('mesh')).toEqual({
      type: 'gradient',
      gradientType: 'mesh',
      points: DEFAULT_MESH_GRADIENT_POINTS,
    });
  });

  it('copies default stops so editing one layer cannot leak into another', () => {
    const first = createGradientFillLayer('linear');
    const second = createGradientFillLayer('linear');
    if (first.gradientType !== 'linear') {
      throw new Error('expected a linear gradient');
    }
    first.stops[0].offset = 0.5;
    expect(second).toEqual(createGradientFillLayer('linear'));
  });
});

describe('gradient type switching', () => {
  const solid: FillLayer = {
    type: 'color',
    color: '#112233',
    opacity: 0.4,
  };
  const linear: FillLayer = {
    type: 'gradient',
    gradientType: 'linear',
    start: { x: 0, y: 0 },
    end: { x: 1, y: 1 },
    stops: [
      { offset: 0, color: '#ff0000' },
      { offset: 1, color: '#0000ff' },
    ],
    opacity: 0.4,
  };

  it('replaces only the target layer and keeps its opacity', () => {
    const switched = setFillLayerType([solid, solid], 1, 'gradient');
    expect(switched[0]).toBe(solid);
    expect(switched[1]).toEqual({
      ...createGradientFillLayer('linear'),
      opacity: 0.4,
    });

    const back = setFillLayerType([linear, linear], 0, 'color');
    expect(back[1]).toBe(linear);
    expect(back[0]).toEqual({
      type: 'color',
      color: DEFAULT_SOLID_FILL_COLOR,
      opacity: 0.4,
    });
  });

  it('switches gradient subtype with fresh geometry but keeps stops and opacity', () => {
    const switched = setGradientFillType([linear], 0, 'radial');
    expect(switched[0]).toEqual({
      type: 'gradient',
      gradientType: 'radial',
      center: { x: 0.5, y: 0.5 },
      radius: DEFAULT_GRADIENT_RADIUS,
      stops: [
        { offset: 0, color: '#ff0000' },
        { offset: 1, color: '#0000ff' },
      ],
      opacity: 0.4,
    });
  });

  it('ignores unrelated types and out-of-range indices', () => {
    expect(setFillLayerType([solid], 0, 'color')).toEqual([solid]);
    expect(setGradientFillType([solid], 0, 'linear')).toEqual([solid]);
    expect(setFillLayerType([solid], 3, 'gradient')).toEqual([solid]);
    expect(setGradientFillType([linear], -1, 'mesh')).toEqual([linear]);
  });
});

describe('gradient geometry edits', () => {
  const linear = createGradientFillLayer('linear');
  const radial = createGradientFillLayer('radial');
  const angular = createGradientFillLayer('angular');
  const mesh = createGradientFillLayer('mesh');

  it('moves linear start and end points on one axis', () => {
    const moved = setGradientPoint([linear], 0, 'start', 'x', 0.25);
    expect(moved[0]).toMatchObject({ start: { x: 0.25, y: 0.5 } });
    const ended = setGradientPoint(moved, 0, 'end', 'y', 0.75);
    expect(ended[0]).toMatchObject({
      start: { x: 0.25, y: 0.5 },
      end: { x: 1, y: 0.75 },
    });
    expect(linear).toEqual(createGradientFillLayer('linear'));
  });

  it('moves radial and angular centers and edits their scalar geometry', () => {
    expect(setGradientPoint([radial], 0, 'center', 'y', 0.2)[0]).toMatchObject({
      center: { x: 0.5, y: 0.2 },
    });
    expect(setGradientRadius([radial], 0, 0.75)[0]).toMatchObject({
      radius: 0.75,
    });
    expect(setGradientPoint([angular], 0, 'center', 'x', 0.2)[0]).toMatchObject(
      { center: { x: 0.2, y: 0.5 } },
    );
    expect(setGradientRotation([angular], 0, 45)[0]).toMatchObject({
      rotation: 45,
    });
  });

  it('ignores geometry that does not belong to the layer subtype', () => {
    expect(setGradientPoint([linear], 0, 'center', 'x', 0.2)).toEqual([linear]);
    expect(setGradientRadius([linear], 0, 0.8)).toEqual([linear]);
    expect(setGradientRotation([radial], 0, 45)).toEqual([radial]);
    expect(setGradientPoint([mesh], 0, 'start', 'x', 0.2)).toEqual([mesh]);
  });

  it('edits one stop offset or color without touching its neighbors', () => {
    const moved = setGradientStop([linear], 0, 0, { offset: 0.25 });
    expect(moved[0]).toMatchObject({
      stops: [
        { offset: 0.25, color: '#ffffff' },
        { offset: 1, color: '#112233' },
      ],
    });
    const recolored = setGradientStop(moved, 0, 1, { color: '#ff0000' });
    expect(recolored[0]).toMatchObject({
      stops: [
        { offset: 0.25, color: '#ffffff' },
        { offset: 1, color: '#ff0000' },
      ],
    });
    expect(setGradientStop([linear], 0, 5, { color: '#ff0000' })).toEqual([
      linear,
    ]);
    expect(setGradientStop([mesh], 0, 0, { offset: 0.5 })).toEqual([mesh]);
  });

  it('edits one mesh point position and color', () => {
    const moved = setMeshPoint([mesh], 0, 1, 0, { x: 0.2, y: 0.3 });
    expect(moved[0]).toMatchObject({
      points: [
        [
          { x: 0, y: 0 },
          { x: 1, y: 0 },
        ],
        [
          { x: 0.2, y: 0.3 },
          { x: 1, y: 1 },
        ],
      ],
    });
    const recolored = setMeshPoint(moved, 0, 0, 1, { color: '#ff0000' });
    expect(recolored[0]).toMatchObject({
      gradientType: 'mesh',
      points: [
        [
          { x: 0, y: 0 },
          { x: 1, y: 0, color: '#ff0000' },
        ],
        expect.any(Array),
      ],
    });
    expect(setMeshPoint([mesh], 0, 5, 0, { x: 0.2 })).toEqual([mesh]);
    expect(setMeshPoint([linear], 0, 0, 0, { x: 0.2 })).toEqual([linear]);
  });
});

describe('image fill layers', () => {
  const solid: FillLayer = {
    type: 'color',
    color: '#112233',
    opacity: 0.4,
  };
  const image: FillLayer = {
    type: 'image',
    url: 'assets/photo.png',
    mode: 'cover',
  };

  it('creates a valid image layer with the default fit mode', () => {
    expect(DEFAULT_IMAGE_FIT_MODE).toBe('cover');
    expect(createImageFillLayer('assets/photo.png')).toEqual(image);
    expect(
      createImageFillLayer('https://example.com/photo.png', {
        mode: 'contain',
        opacity: 0.5,
      }),
    ).toEqual({
      type: 'image',
      url: 'https://example.com/photo.png',
      mode: 'contain',
      opacity: 0.5,
    });

    const result = validateDesignDocument({
      version: 2,
      children: [
        {
          id: 'shape',
          type: 'rectangle',
          width: 80,
          height: 40,
          fill: [createImageFillLayer('assets/photo.png')],
        },
      ],
    });
    expect(result.ok).toBe(true);
  });

  it('updates one image layer url and fit mode without touching others', () => {
    expect(setFillLayerImageUrl([solid, image], 1, 'assets/b.png')).toEqual([
      solid,
      { ...image, url: 'assets/b.png' },
    ]);
    expect(setFillLayerImageMode([solid, image], 1, 'stretch')).toEqual([
      solid,
      { ...image, mode: 'stretch' },
    ]);
    expect(setFillLayerImageMode([image], 0, undefined)).toEqual([
      { type: 'image', url: 'assets/photo.png' },
    ]);
    // Other layer types and out-of-range indices stay untouched.
    expect(setFillLayerImageUrl([solid], 0, 'assets/b.png')).toEqual([solid]);
    expect(setFillLayerImageUrl([image], 5, 'assets/b.png')).toEqual([image]);
    expect(setFillLayerImageMode([solid], 0, 'contain')).toEqual([solid]);
  });

  it('switches a layer to an image fill keeping opacity and other layers', () => {
    const switched = setFillLayerType([solid, solid], 1, 'image', {
      url: 'assets/photo.png',
      mode: 'contain',
    });
    expect(switched[0]).toBe(solid);
    expect(switched[1]).toEqual({
      type: 'image',
      url: 'assets/photo.png',
      mode: 'contain',
      opacity: 0.4,
    });

    // Switching an image back to a solid drops its image-only fields.
    expect(setFillLayerType([image], 0, 'color')).toEqual([
      { type: 'color', color: DEFAULT_SOLID_FILL_COLOR },
    ]);
  });
});

describe('shader fill layers', () => {
  const solid: FillLayer = {
    type: 'color',
    color: '#112233',
    opacity: 0.4,
  };
  const shader: FillLayer = {
    type: 'shader',
    url: 'shaders/glow.frag',
    opacity: 0.6,
    uniforms: {
      strength: 0.5,
      enabled: true,
      offset: [0, 1],
      tint: [1, 0, 1, 1],
    },
  };

  it('creates a shader layer with an optional draft reference', () => {
    expect(createShaderFillLayer()).toEqual({ type: 'shader', url: '' });
    expect(
      createShaderFillLayer('shaders/glow.frag', { opacity: 0.5 }),
    ).toEqual({
      type: 'shader',
      url: 'shaders/glow.frag',
      opacity: 0.5,
    });

    const result = validateDesignDocument({
      version: 2,
      children: [
        {
          id: 'shape',
          type: 'rectangle',
          width: 80,
          height: 40,
          fill: [createShaderFillLayer('shaders/glow.frag')],
        },
      ],
    });
    expect(result.ok).toBe(true);
  });

  it('updates one shader layer reference and uniform value', () => {
    expect(
      setFillLayerShaderUrl([solid, shader], 1, 'shaders/grain.frag'),
    ).toEqual([solid, { ...shader, url: 'shaders/grain.frag' }]);
    expect(setShaderUniformValue([solid, shader], 1, 'strength', 2)).toEqual([
      solid,
      {
        ...shader,
        uniforms: { ...shader.uniforms, strength: 2 },
      },
    ]);
    // Other layer types, missing names and out-of-range indices stay as-is.
    expect(setFillLayerShaderUrl([solid], 0, 'shaders/grain.frag')).toEqual([
      solid,
    ]);
    expect(setShaderUniformValue([shader], 0, 'missing', 2)).toEqual([shader]);
    expect(setShaderUniformValue([shader], 5, 'strength', 2)).toEqual([shader]);
  });

  it('adds, renames and removes uniforms while keeping their order', () => {
    const added = addShaderUniform([shader], 0);
    expect(added[0]).toMatchObject({
      type: 'shader',
      uniforms: {
        strength: 0.5,
        enabled: true,
        offset: [0, 1],
        tint: [1, 0, 1, 1],
        uniform: 0,
      },
    });
    expect(Object.keys(added[0]?.uniforms ?? {})).toEqual([
      'strength',
      'enabled',
      'offset',
      'tint',
      'uniform',
    ]);

    // A generated name never collides with an existing declaration.
    const second = addShaderUniform(added, 0);
    expect(Object.keys(second[0]?.uniforms ?? {})).toContain('uniform-2');

    const renamed = renameShaderUniform(second, 0, 'uniform', 'size');
    expect(Object.keys(renamed[0]?.uniforms ?? {})).toEqual([
      'strength',
      'enabled',
      'offset',
      'tint',
      'size',
      'uniform-2',
    ]);
    expect(renamed[0]?.uniforms?.size).toBe(0);

    // Empty or duplicate names are rejected without changing the layer.
    expect(renameShaderUniform(renamed, 0, 'size', '  ')).toEqual(renamed);
    expect(renameShaderUniform(renamed, 0, 'size', 'strength')).toEqual(
      renamed,
    );
    expect(renameShaderUniform(renamed, 0, 'missing', 'other')).toEqual(
      renamed,
    );

    const removed = removeShaderUniform(renamed, 0, 'uniform-2');
    expect(removed[0]?.uniforms).not.toHaveProperty('uniform-2');
    expect(Object.keys(removed[0]?.uniforms ?? {})).toEqual([
      'strength',
      'enabled',
      'offset',
      'tint',
      'size',
    ]);
    expect(removeShaderUniform(removed, 0, 'missing')).toEqual(removed);

    // Removing the last parameter drops the optional declaration.
    const only = removeShaderUniform(
      [{ type: 'shader', url: 'glow.frag', uniforms: { size: 0 } }],
      0,
      'size',
    );
    expect(only).toEqual([{ type: 'shader', url: 'glow.frag' }]);
  });

  it('switches a uniform type to the new type default value', () => {
    expect(shaderUniformTypeOfValue(0.5)).toBe('number');
    expect(shaderUniformTypeOfValue(false)).toBe('boolean');
    expect(shaderUniformTypeOfValue([0, 1])).toBe('vector2');
    expect(shaderUniformTypeOfValue([0, 1, 2])).toBe('vector3');
    expect(shaderUniformTypeOfValue([0, 1, 2, 3])).toBe('vector4');
    expect(shaderUniformTypeOfValue([0])).toBeUndefined();
    expect(defaultShaderUniformValue('number')).toBe(0);
    expect(defaultShaderUniformValue('boolean')).toBe(false);
    expect(defaultShaderUniformValue('vector2')).toEqual([0, 0]);
    expect(defaultShaderUniformValue('vector3')).toEqual([0, 0, 0]);
    expect(defaultShaderUniformValue('vector4')).toEqual([0, 0, 0, 0]);

    const switched = setShaderUniformType([shader], 0, 'strength', 'vector2');
    expect(switched[0]).toMatchObject({
      uniforms: {
        strength: [0, 0],
        enabled: true,
        offset: [0, 1],
        tint: [1, 0, 1, 1],
      },
    });
    expect(setShaderUniformType([shader], 0, 'strength', 'number')).toEqual([
      shader,
    ]);
    expect(setShaderUniformType([shader], 0, 'missing', 'vector3')).toEqual([
      shader,
    ]);
  });

  it('switches a layer to a shader keeping opacity and other layers', () => {
    const switched = setFillLayerType([solid, solid], 1, 'shader', {
      url: 'shaders/glow.frag',
    });
    expect(switched[0]).toBe(solid);
    expect(switched[1]).toEqual({
      type: 'shader',
      url: 'shaders/glow.frag',
      opacity: 0.4,
    });

    // Switching a shader back to a solid drops its shader-only fields.
    expect(setFillLayerType([shader], 0, 'color')).toEqual([
      { type: 'color', color: DEFAULT_SOLID_FILL_COLOR, opacity: 0.6 },
    ]);
    expect(setFillLayerType([shader], 0, 'shader')).toEqual([shader]);
  });

  it('resolves bound uniform values and keys fills stably', () => {
    const variables: DesignVariables = {
      half: { type: 'number', value: 0.5 },
      flag: { type: 'boolean', value: true },
    };
    const uniforms = {
      amount: '$half',
      enabled: '$flag',
      offset: ['$half', 1],
      tint: [1, 0, 1, 1],
    };
    expect(resolveShaderUniforms(uniforms, variables)).toEqual({
      amount: 0.5,
      enabled: true,
      offset: [0.5, 1],
      tint: [1, 0, 1, 1],
    });
    expect(resolveShaderUniforms(undefined, variables)).toEqual({});
    expect(
      resolveShaderUniforms({ amount: '$missing' }, variables),
    ).toBeUndefined();
    expect(resolveShaderUniforms({ amount: '$flag' }, variables)).toEqual({
      amount: true,
    });
    expect(
      resolveShaderUniforms({ offset: ['$flag', 1] }, variables),
    ).toBeUndefined();

    const left = {
      url: 'shaders/glow.frag',
      uniforms: { b: 1, a: true },
      width: 80,
      height: 40,
    };
    const right = {
      url: 'shaders/glow.frag',
      uniforms: { a: true, b: 1 },
      width: 80,
      height: 40,
    };
    expect(shaderFillKey(left)).toBe(shaderFillKey(right));
    expect(shaderFillKey({ ...left, width: 81 })).not.toBe(shaderFillKey(left));
  });
});

describe('fill structure comparison', () => {
  it('compares stored layer count, type and gradient subtype in order', () => {
    expect(fillLayerStructureKind({ type: 'color', color: '#112233' })).toBe(
      'color',
    );
    expect(fillLayerStructureKind(createGradientFillLayer('radial'))).toBe(
      'gradient:radial',
    );
    expect(fillLayerStructureKind(createImageFillLayer('photo.png'))).toBe(
      'image',
    );
    expect(fillLayerStructureKind(createShaderFillLayer('glow.frag'))).toBe(
      'shader',
    );

    const first = [
      { type: 'color' as const, color: '#112233' },
      createGradientFillLayer('linear'),
      createImageFillLayer('photo.png'),
    ];
    const second = [
      { type: 'color' as const, color: '#445566' },
      createGradientFillLayer('linear'),
      createImageFillLayer('other.png'),
    ];
    expect(fillStructure(first)).toEqual(['color', 'gradient:linear', 'image']);
    expect(sameFillStructure([first, second])).toBe(true);
    expect(
      sameFillStructure([
        first,
        [
          { type: 'color', color: '#112233' },
          createGradientFillLayer('radial'),
          createImageFillLayer('photo.png'),
        ],
      ]),
    ).toBe(false);
    expect(
      sameFillStructure([first, [createImageFillLayer('photo.png')]]),
    ).toBe(false);
    // Ordered types differ even when the same layers are only reordered.
    expect(
      sameFillStructure([
        [
          { type: 'color', color: '#112233' },
          createImageFillLayer('photo.png'),
        ],
        [
          createImageFillLayer('photo.png'),
          { type: 'color', color: '#112233' },
        ],
      ]),
    ).toBe(false);
  });

  it('treats swapped same-type layers as one structure', () => {
    const left = [
      { type: 'color' as const, color: '#112233' },
      { type: 'color' as const, color: '#445566' },
    ];
    const right = [
      { type: 'color' as const, color: '#778899' },
      { type: 'color' as const, color: '#aabbcc' },
    ];
    expect(sameFillStructure([left, right])).toBe(true);
    expect(sameFillStructure([undefined, []])).toBe(true);
    expect(sameFillStructure([undefined, left])).toBe(false);
  });

  it('copies complete fill layers for an explicit unify', () => {
    const source: readonly FillLayer[] = [
      { type: 'color', color: '#112233', opacity: 0.5 },
      {
        type: 'gradient',
        gradientType: 'linear',
        start: { x: 0, y: 0 },
        end: { x: 1, y: 1 },
        stops: [
          { offset: 0, color: '#ffffff' },
          { offset: 1, color: '#000000' },
        ],
      },
    ];
    const copy = cloneFillLayers(source);
    expect(copy).toEqual(source);
    expect(copy).not.toBe(source);
    expect(copy[1]).not.toBe(source[1]);
    expect(cloneFillLayers(undefined)).toBeUndefined();

    const colors = cloneFillLayers([{ type: 'color', color: '#112233' }]);
    expect(colors?.[0]).not.toBe(source[0]);
  });
});

describe('shader uniform component edits', () => {
  const shader = createShaderFillLayer('glow.frag', {
    uniforms: {
      amount: 0.5,
      enabled: true,
      offset: [0, 1],
      tint: [1, 0, 1, 1],
    },
  });

  it('replaces one vector component and keeps the others', () => {
    expect(setShaderUniformComponent([shader], 0, 'offset', 1, 0.75)).toEqual([
      {
        ...shader,
        uniforms: {
          amount: 0.5,
          enabled: true,
          offset: [0, 0.75],
          tint: [1, 0, 1, 1],
        },
      },
    ]);
  });

  it('replaces scalar values and ignores missing or non-vector uniforms', () => {
    expect(setShaderUniformComponent([shader], 0, 'amount', 0, 2)).toEqual([
      { ...shader, uniforms: { ...shader.uniforms, amount: 2 } },
    ]);
    expect(setShaderUniformComponent([shader], 0, 'missing', 0, 1)).toEqual([
      shader,
    ]);
    expect(setShaderUniformComponent([shader], 0, 'enabled', 1, true)).toEqual([
      shader,
    ]);
    expect(setShaderUniformComponent([shader], 0, 'offset', 2, 1)).toEqual([
      shader,
    ]);
  });
});
