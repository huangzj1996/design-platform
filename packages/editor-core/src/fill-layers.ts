import {
  resolveVariableValue,
  type DesignElement,
  type DesignVariables,
} from '@design-ai/design-schema';

/** One ordered fill layer as stored by the design document. */
export type FillLayer = NonNullable<DesignElement['fill']>[number];

/**
 * Structural identity of one fill layer. Gradient subtypes count as different
 * types because their editable fields differ.
 */
export type FillLayerStructureKind =
  | 'color'
  | 'gradient:linear'
  | 'gradient:radial'
  | 'gradient:angular'
  | 'gradient:mesh'
  | 'image'
  | 'shader';

/** Structural identity of one stored fill layer. */
export function fillLayerStructureKind(
  layer: FillLayer,
): FillLayerStructureKind {
  if (layer.type !== 'gradient') {
    return layer.type;
  }
  return `gradient:${layer.gradientType}`;
}

/**
 * Ordered bottom-to-top structural signature of a fill stack. Values are
 * ignored so elements with the same layer kinds can share layer edits even
 * when their colors, opacity or resources differ.
 */
export function fillStructure(
  layers: readonly FillLayer[] | undefined,
): FillLayerStructureKind[] {
  return (layers ?? []).map(fillLayerStructureKind);
}

/**
 * Whether every fill stack has the same ordered structure. Missing and empty
 * fills are both the empty structure, and swapping two layers of the same kind
 * keeps the signature equal because only kinds are compared.
 */
export function sameFillStructure(
  stacks: readonly (readonly FillLayer[] | undefined)[],
): boolean {
  const signature = fillStructure(stacks[0]);
  return stacks.every((stack) => {
    const candidate = fillStructure(stack);
    return (
      candidate.length === signature.length &&
      candidate.every((kind, index) => kind === signature[index])
    );
  });
}

/** Deep-copies a complete fill stack for an explicit multi-selection unify. */
export function cloneFillLayers(
  layers: readonly FillLayer[] | undefined,
): FillLayer[] | undefined {
  return layers === undefined ? undefined : structuredClone([...layers]);
}

/** One solid color fill layer. */
export type ColorFillLayer = Extract<FillLayer, { type: 'color' }>;

/** One gradient fill layer of any geometry. */
export type GradientFillLayer = Extract<FillLayer, { type: 'gradient' }>;

/** One image fill layer. */
export type ImageFillLayer = Extract<FillLayer, { type: 'image' }>;

/** One shader fill layer. */
export type ShaderFillLayer = Extract<FillLayer, { type: 'shader' }>;

/** Uniforms declared by a shader fill layer, keyed by parameter name. */
export type ShaderUniforms = NonNullable<ShaderFillLayer['uniforms']>;

/** One declared shader uniform value. */
export type ShaderUniformValue = ShaderUniforms[string];

/** Value kinds the inspector can edit for one shader uniform. */
export type ShaderUniformType =
  'number' | 'boolean' | 'vector2' | 'vector3' | 'vector4';

/** A uniform value after resolving any variable references. */
export type ResolvedShaderUniformValue = number | boolean | number[];

/** Resolved shader uniforms ready for the renderer and the canvas key. */
export type ResolvedShaderUniforms = Record<string, ResolvedShaderUniformValue>;

/** One shader layer the canvas needs rendered at its element size. */
export interface ShaderFillSourceRequest {
  readonly url: string;
  readonly uniforms: ResolvedShaderUniforms;
  readonly width: number;
  readonly height: number;
}

/** Uniform value kinds in the order the inspector offers them. */
export const SHADER_UNIFORM_TYPES: readonly ShaderUniformType[] = [
  'number',
  'boolean',
  'vector2',
  'vector3',
  'vector4',
];

/** How an image is fitted into its element box. */
export type ImageFitMode = NonNullable<ImageFillLayer['mode']>;

/** Fit modes offered by the inspector, in display order. */
export const IMAGE_FIT_MODES: readonly ImageFitMode[] = [
  'stretch',
  'cover',
  'contain',
];

/** Fit mode of a newly created image layer. */
export const DEFAULT_IMAGE_FIT_MODE: ImageFitMode = 'cover';

/** Gradient geometries supported by the design document. */
export type GradientType = GradientFillLayer['gradientType'];

/** One linear gradient fill layer. */
export type LinearGradientFillLayer = Extract<
  GradientFillLayer,
  { gradientType: 'linear' }
>;

/** One radial gradient fill layer. */
export type RadialGradientFillLayer = Extract<
  GradientFillLayer,
  { gradientType: 'radial' }
>;

/** One angular gradient fill layer. */
export type AngularGradientFillLayer = Extract<
  GradientFillLayer,
  { gradientType: 'angular' }
>;

/** One mesh gradient fill layer. */
export type MeshGradientFillLayer = Extract<
  GradientFillLayer,
  { gradientType: 'mesh' }
>;

/** One normalized x/y point of a gradient. */
export type GradientPoint = LinearGradientFillLayer['start'];

/** One color stop with a normalized offset. */
export type GradientStop = LinearGradientFillLayer['stops'][number];

/** One normalized vertex of a mesh gradient. */
export type MeshGradientPoint = MeshGradientFillLayer['points'][number][number];

/** Color used by a newly added solid fill layer. */
export const DEFAULT_SOLID_FILL_COLOR = '#f3f4f6';

/** Default stops of a newly created gradient layer. */
export const DEFAULT_GRADIENT_STOPS: readonly GradientStop[] = [
  { offset: 0, color: '#ffffff' },
  { offset: 1, color: '#112233' },
];

/** Default radius of a radial gradient, normalized against the element width. */
export const DEFAULT_GRADIENT_RADIUS = 0.5;

/** Corner colors of a newly created 2x2 mesh gradient. */
const DEFAULT_MESH_COLORS = [
  '#ffffff',
  '#dbeafe',
  '#bfdbfe',
  '#1f2328',
] as const;

/** Default 2x2 mesh, ordered top to bottom and left to right. */
export const DEFAULT_MESH_GRADIENT_POINTS: readonly (readonly MeshGradientPoint[])[] =
  [
    [
      { x: 0, y: 0, color: DEFAULT_MESH_COLORS[0] },
      { x: 1, y: 0, color: DEFAULT_MESH_COLORS[1] },
    ],
    [
      { x: 0, y: 1, color: DEFAULT_MESH_COLORS[2] },
      { x: 1, y: 1, color: DEFAULT_MESH_COLORS[3] },
    ],
  ];

/** Whether a fill color uses the `#rrggbb` or `#rrggbbaa` form. */
export function isValidHexColor(value: string): boolean {
  return /^#[\da-f]{6}(?:[\da-f]{2})?$/i.test(value);
}

/**
 * Normalizes a typed HEX value to lower-case `#rrggbb` or `#rrggbbaa`.
 * Returns `undefined` when the input is not a complete color yet.
 */
export function normalizeHexColor(value: string): string | undefined {
  const trimmed = value.trim();
  const prefixed = trimmed.startsWith('#') ? trimmed : `#${trimmed}`;
  return isValidHexColor(prefixed) ? prefixed.toLowerCase() : undefined;
}

/** The opaque `#rrggbb` part of a color, used by the native color picker. */
export function hexColorRgb(value: string): string {
  return normalizeHexColor(value)?.slice(0, 7) ?? '#000000';
}

/**
 * Replaces a color's RGB channels while keeping its alpha byte untouched, so
 * picking a color does not disturb the independently stored transparency.
 */
export function withHexColorRgb(value: string, rgb: string): string {
  const normalized = normalizeHexColor(value);
  const alpha = normalized?.length === 9 ? normalized.slice(7) : '';
  return `${hexColorRgb(rgb)}${alpha}`;
}

/**
 * Color transparency as a whole 0–100 percentage, read from the HEX alpha
 * byte. The byte has 256 steps, so the displayed percentage is rounded rather
 * than exposing artifacts such as 50.1961 for `#rrggbb80`.
 */
export function hexColorAlphaPercent(value: string): number {
  const normalized = normalizeHexColor(value);
  if (normalized === undefined || normalized.length === 7) {
    return 100;
  }
  const alpha = Number.parseInt(normalized.slice(7, 9), 16) / 255;
  return Math.round(alpha * 100);
}

/**
 * Replaces one color's transparency while keeping its RGB channels. Fully
 * opaque colors omit the alpha byte so the document keeps the shorter form.
 */
export function withHexColorAlpha(
  value: string,
  alphaPercent: number,
): string | undefined {
  const normalized = normalizeHexColor(value);
  if (normalized === undefined) {
    return undefined;
  }
  const clamped = Math.min(100, Math.max(0, alphaPercent));
  if (clamped === 100) {
    return normalized.slice(0, 7);
  }
  const alpha = Math.round((clamped / 100) * 255);
  return `${normalized.slice(0, 7)}${alpha.toString(16).padStart(2, '0')}`;
}

/**
 * Appends a solid color layer. The document stores layers bottom to top, so
 * the new layer is the visually top-most one while the panel shows it first.
 * Additional layers are translucent so the lower layers show through.
 */
export function addSolidFillLayer(
  layers: readonly FillLayer[] | undefined,
): FillLayer[] {
  const existing = layers ?? [];
  return [
    ...existing,
    {
      type: 'color',
      color: DEFAULT_SOLID_FILL_COLOR,
      ...(existing.length > 0 ? { opacity: 0.2 } : {}),
    },
  ];
}

/** Removes one layer by its stored (bottom-to-top) index. */
export function removeFillLayer(
  layers: readonly FillLayer[],
  index: number,
): FillLayer[] {
  if (index < 0 || index >= layers.length) {
    return [...layers];
  }
  return layers.filter((_, current) => current !== index);
}

/** Moves one layer to another stored (bottom-to-top) index. */
export function moveFillLayer(
  layers: readonly FillLayer[],
  from: number,
  to: number,
): FillLayer[] {
  if (
    from < 0 ||
    from >= layers.length ||
    to < 0 ||
    to >= layers.length ||
    from === to
  ) {
    return [...layers];
  }
  const next = [...layers];
  const [layer] = next.splice(from, 1);
  if (layer !== undefined) {
    next.splice(to, 0, layer);
  }
  return next;
}

/** Replaces one layer through `update`; out-of-range indices stay untouched. */
function replaceFillLayer(
  layers: readonly FillLayer[],
  index: number,
  update: (layer: FillLayer) => FillLayer,
): FillLayer[] {
  const next = [...layers];
  const layer = layers[index];
  if (layer === undefined) {
    return next;
  }
  next[index] = update(layer);
  return next;
}

/**
 * Replaces one solid layer through `update`. Layers of other types stay
 * untouched.
 */
function replaceColorFillLayer(
  layers: readonly FillLayer[],
  index: number,
  update: (layer: ColorFillLayer) => ColorFillLayer,
): FillLayer[] {
  return replaceFillLayer(layers, index, (layer) =>
    layer.type === 'color' ? update(layer) : layer,
  );
}

function withOpacity(
  layer: FillLayer,
  opacity: FillLayer['opacity'],
): FillLayer {
  return opacity === undefined ? layer : { ...layer, opacity };
}

/**
 * Creates a gradient layer with valid default geometry. Callers may pass
 * existing stops and opacity so a subtype switch keeps them.
 */
export function createGradientFillLayer(
  gradientType: GradientType,
  options: {
    readonly opacity?: FillLayer['opacity'];
    readonly stops?: readonly GradientStop[];
  } = {},
): GradientFillLayer {
  const stops = (options.stops ?? DEFAULT_GRADIENT_STOPS).map((stop) => ({
    ...stop,
  }));
  const opacity =
    options.opacity === undefined ? {} : { opacity: options.opacity };
  switch (gradientType) {
    case 'linear':
      return {
        type: 'gradient',
        gradientType,
        start: { x: 0, y: 0.5 },
        end: { x: 1, y: 0.5 },
        stops,
        ...opacity,
      };
    case 'radial':
      return {
        type: 'gradient',
        gradientType,
        center: { x: 0.5, y: 0.5 },
        radius: DEFAULT_GRADIENT_RADIUS,
        stops,
        ...opacity,
      };
    case 'angular':
      return {
        type: 'gradient',
        gradientType,
        center: { x: 0.5, y: 0.5 },
        rotation: 0,
        stops,
        ...opacity,
      };
    case 'mesh':
      return {
        type: 'gradient',
        gradientType,
        points: DEFAULT_MESH_GRADIENT_POINTS.map((row) =>
          row.map((point) => ({ ...point })),
        ),
        ...opacity,
      };
  }
}

/**
 * Creates an image layer from a resource reference. Local image assets use a
 * path relative to the design document, while remote URLs are kept verbatim.
 */
export function createImageFillLayer(
  url: string,
  options: {
    readonly opacity?: FillLayer['opacity'];
    readonly mode?: ImageFitMode;
  } = {},
): ImageFillLayer {
  return {
    type: 'image',
    url,
    mode: options.mode ?? DEFAULT_IMAGE_FIT_MODE,
    ...(options.opacity === undefined ? {} : { opacity: options.opacity }),
  };
}

/** Replaces one image layer through `update`; other layer types stay intact. */
function replaceImageFillLayer(
  layers: readonly FillLayer[],
  index: number,
  update: (layer: ImageFillLayer) => ImageFillLayer,
): FillLayer[] {
  return replaceFillLayer(layers, index, (layer) =>
    layer.type === 'image' ? update(layer) : layer,
  );
}

/**
 * Replaces one image layer's resource reference while keeping its fit mode
 * and layer opacity.
 */
export function setFillLayerImageUrl(
  layers: readonly FillLayer[],
  index: number,
  url: string,
): FillLayer[] {
  return replaceImageFillLayer(layers, index, (layer) => ({
    ...layer,
    url,
  }));
}

/**
 * Replaces one image layer's fit mode. `undefined` removes the declaration so
 * the default fit applies again.
 */
export function setFillLayerImageMode(
  layers: readonly FillLayer[],
  index: number,
  mode: ImageFitMode | undefined,
): FillLayer[] {
  return replaceImageFillLayer(layers, index, (layer) => {
    if (mode !== undefined) {
      return { ...layer, mode };
    }
    const next = { ...layer };
    delete next.mode;
    return next;
  });
}

/**
 * Creates a shader layer from a GLSL source reference. An empty reference is
 * allowed while the inspector holds the layer as an uncommitted draft.
 */
export function createShaderFillLayer(
  url = '',
  options: {
    readonly opacity?: FillLayer['opacity'];
    readonly uniforms?: ShaderFillLayer['uniforms'];
  } = {},
): ShaderFillLayer {
  return {
    type: 'shader',
    url,
    ...(options.opacity === undefined ? {} : { opacity: options.opacity }),
    ...(options.uniforms === undefined
      ? {}
      : { uniforms: copyShaderUniforms(options.uniforms) }),
  };
}

function copyShaderUniforms(uniforms: ShaderUniforms): ShaderUniforms {
  return Object.fromEntries(
    Object.entries(uniforms).map(([name, value]) => [
      name,
      Array.isArray(value) ? [...value] : value,
    ]),
  ) as ShaderUniforms;
}

/** The value kind of one declared uniform, or undefined for invalid shapes. */
export function shaderUniformTypeOfValue(
  value: unknown,
): ShaderUniformType | undefined {
  if (typeof value === 'number') {
    return 'number';
  }
  if (typeof value === 'boolean') {
    return 'boolean';
  }
  if (Array.isArray(value)) {
    switch (value.length) {
      case 2:
        return 'vector2';
      case 3:
        return 'vector3';
      case 4:
        return 'vector4';
    }
  }
  return undefined;
}

/** Default value used when a uniform switches to another kind. */
export function defaultShaderUniformValue(
  type: ShaderUniformType,
): ShaderUniformValue {
  switch (type) {
    case 'number':
      return 0;
    case 'boolean':
      return false;
    case 'vector2':
      return [0, 0];
    case 'vector3':
      return [0, 0, 0];
    case 'vector4':
      return [0, 0, 0, 0];
  }
}

/** Replaces one shader layer through `update`; other types stay intact. */
function replaceShaderFillLayer(
  layers: readonly FillLayer[],
  index: number,
  update: (layer: ShaderFillLayer) => ShaderFillLayer,
): FillLayer[] {
  return replaceFillLayer(layers, index, (layer) =>
    layer.type === 'shader' ? update(layer) : layer,
  );
}

/** Rebuilds a shader layer's uniforms, dropping the field when empty. */
function withShaderUniforms(
  layer: ShaderFillLayer,
  entries: readonly (readonly [string, ShaderUniformValue])[],
): ShaderFillLayer {
  if (entries.length === 0) {
    const next = { ...layer };
    delete next.uniforms;
    return next;
  }
  return {
    ...layer,
    uniforms: Object.fromEntries(entries) as ShaderUniforms,
  };
}

/** Rebuilds one shader layer with one declared uniform's value replaced. */
function withShaderUniformValue(
  layer: ShaderFillLayer,
  name: string,
  value: ShaderUniformValue,
): ShaderFillLayer {
  return withShaderUniforms(
    layer,
    Object.entries(layer.uniforms ?? {}).map(([currentName, currentValue]) => [
      currentName,
      currentName === name ? value : currentValue,
    ]),
  );
}

/** First free `uniform`, `uniform-2` … name in one declaration. */
function nextShaderUniformName(uniforms: ShaderUniforms | undefined): string {
  const names = new Set(Object.keys(uniforms ?? {}));
  if (!names.has('uniform')) {
    return 'uniform';
  }
  for (let suffix = 2; ; suffix += 1) {
    const candidate = `uniform-${suffix}`;
    if (!names.has(candidate)) {
      return candidate;
    }
  }
}

/**
 * Replaces one shader layer's source reference while keeping its uniforms and
 * layer opacity.
 */
export function setFillLayerShaderUrl(
  layers: readonly FillLayer[],
  index: number,
  url: string,
): FillLayer[] {
  return replaceShaderFillLayer(layers, index, (layer) => ({
    ...layer,
    url,
  }));
}

/**
 * Adds one numeric uniform to a shader layer, using the first free generated
 * name such as `uniform` or `uniform-2`.
 */
export function addShaderUniform(
  layers: readonly FillLayer[],
  index: number,
): FillLayer[] {
  return replaceShaderFillLayer(layers, index, (layer) => {
    const uniforms = layer.uniforms ?? {};
    return withShaderUniforms(layer, [
      ...Object.entries(uniforms),
      [nextShaderUniformName(uniforms), 0],
    ]);
  });
}

/**
 * Renames one uniform, keeping its value and position. Empty names and names
 * already declared on the layer are rejected.
 */
export function renameShaderUniform(
  layers: readonly FillLayer[],
  index: number,
  from: string,
  to: string,
): FillLayer[] {
  const name = to.trim();
  return replaceShaderFillLayer(layers, index, (layer) => {
    const uniforms = layer.uniforms;
    if (
      uniforms === undefined ||
      from === name ||
      name === '' ||
      !Object.hasOwn(uniforms, from) ||
      Object.hasOwn(uniforms, name)
    ) {
      return layer;
    }
    return withShaderUniforms(
      layer,
      Object.entries(uniforms).map(([current, value]) => [
        current === from ? name : current,
        value,
      ]),
    );
  });
}

/** Removes one uniform; the optional declaration disappears when empty. */
export function removeShaderUniform(
  layers: readonly FillLayer[],
  index: number,
  name: string,
): FillLayer[] {
  return replaceShaderFillLayer(layers, index, (layer) => {
    const uniforms = layer.uniforms;
    if (uniforms === undefined || !Object.hasOwn(uniforms, name)) {
      return layer;
    }
    return withShaderUniforms(
      layer,
      Object.entries(uniforms).filter(([current]) => current !== name),
    );
  });
}

/**
 * Switches one uniform's value kind. The new kind starts from its default
 * value so the stored declaration stays valid.
 */
export function setShaderUniformType(
  layers: readonly FillLayer[],
  index: number,
  name: string,
  type: ShaderUniformType,
): FillLayer[] {
  return replaceShaderFillLayer(layers, index, (layer) => {
    const uniforms = layer.uniforms;
    if (uniforms === undefined || !Object.hasOwn(uniforms, name)) {
      return layer;
    }
    if (shaderUniformTypeOfValue(uniforms[name]) === type) {
      return layer;
    }
    return withShaderUniforms(
      layer,
      Object.entries(uniforms).map(([current, value]) => [
        current,
        current === name ? defaultShaderUniformValue(type) : value,
      ]),
    );
  });
}

/**
 * Replaces one uniform value component while keeping the other components,
 * name and position. Scalar uniforms only have component 0; a vector index
 * outside the declared length leaves the layer untouched.
 */
export function setShaderUniformComponent(
  layers: readonly FillLayer[],
  index: number,
  name: string,
  component: number,
  value: number | boolean,
): FillLayer[] {
  return replaceShaderFillLayer(layers, index, (layer) => {
    const uniforms = layer.uniforms;
    if (uniforms === undefined || !Object.hasOwn(uniforms, name)) {
      return layer;
    }
    const current = uniforms[name];
    if (Array.isArray(current)) {
      if (
        component < 0 ||
        component >= current.length ||
        typeof value !== 'number'
      ) {
        return layer;
      }
      // The bounds check keeps the declared tuple length.
      const next = [...current];
      next[component] = value;
      return withShaderUniformValue(layer, name, next as ShaderUniformValue);
    }
    if (component !== 0 || typeof value !== typeof current) {
      return layer;
    }
    return withShaderUniformValue(layer, name, value);
  });
}

/** Replaces one uniform's value while keeping its name and position. */
export function setShaderUniformValue(
  layers: readonly FillLayer[],
  index: number,
  name: string,
  value: ShaderUniformValue,
): FillLayer[] {
  return replaceShaderFillLayer(layers, index, (layer) => {
    const uniforms = layer.uniforms;
    if (uniforms === undefined || !Object.hasOwn(uniforms, name)) {
      return layer;
    }
    return withShaderUniformValue(layer, name, value);
  });
}

function resolveShaderUniformValue(
  value: ShaderUniformValue,
  variables: Readonly<DesignVariables>,
): ResolvedShaderUniformValue | undefined {
  if (Array.isArray(value)) {
    const numbers: number[] = [];
    for (const part of value) {
      const resolved = resolveVariableValue(part, variables);
      if (typeof resolved !== 'number' || !Number.isFinite(resolved)) {
        return undefined;
      }
      numbers.push(resolved);
    }
    return numbers;
  }
  const resolved = resolveVariableValue(value, variables);
  if (typeof resolved === 'boolean') {
    return resolved;
  }
  return typeof resolved === 'number' && Number.isFinite(resolved)
    ? resolved
    : undefined;
}

/**
 * Resolves every declared uniform of a shader layer. Missing or invalid
 * references make the whole layer unrenderable and return `undefined`.
 */
export function resolveShaderUniforms(
  uniforms: ShaderFillLayer['uniforms'],
  variables: Readonly<DesignVariables>,
): ResolvedShaderUniforms | undefined {
  const resolved: ResolvedShaderUniforms = {};
  for (const [name, value] of Object.entries(uniforms ?? {})) {
    const next = resolveShaderUniformValue(value, variables);
    if (next === undefined) {
      return undefined;
    }
    resolved[name] = next;
  }
  return resolved;
}

/**
 * Stable identity of one rendered shader fill. Uniform order is irrelevant,
 * while the element size participates because shaders may depend on it.
 */
export function shaderFillKey(request: ShaderFillSourceRequest): string {
  const uniforms = Object.keys(request.uniforms)
    .sort()
    .map((name) => [name, request.uniforms[name]]);
  return JSON.stringify([request.url, uniforms, request.width, request.height]);
}

/**
 * Replaces one solid layer's color while keeping its layer opacity. Layers of
 * other types are left untouched.
 */
export function setFillLayerColor(
  layers: readonly FillLayer[],
  index: number,
  color: string,
): FillLayer[] {
  return replaceColorFillLayer(layers, index, (layer) => ({
    ...layer,
    color,
  }));
}

/**
 * Replaces one layer's opacity for every fill type. `undefined` removes the
 * declaration so the fully opaque default applies again.
 */
export function setFillLayerOpacity(
  layers: readonly FillLayer[],
  index: number,
  opacity: number | undefined,
): FillLayer[] {
  return replaceFillLayer(layers, index, (layer) => {
    if (opacity !== undefined) {
      return withOpacity(layer, opacity);
    }
    const next = { ...layer };
    delete next.opacity;
    return next;
  });
}

/**
 * Switches one layer to a solid color, gradient, image or shader. The new type
 * starts from valid defaults and keeps the layer opacity; other layers stay
 * intact. An image or shader switch without a resource keeps an empty
 * reference, which the inspector treats as an uncommitted draft.
 */
export function setFillLayerType(
  layers: readonly FillLayer[],
  index: number,
  type: FillLayer['type'],
  options: {
    readonly url?: string;
    readonly mode?: ImageFitMode;
  } = {},
): FillLayer[] {
  return replaceFillLayer(layers, index, (layer) => {
    if (type === 'color') {
      return layer.type === 'color'
        ? layer
        : withOpacity(
            { type: 'color', color: DEFAULT_SOLID_FILL_COLOR },
            layer.opacity,
          );
    }
    if (type === 'image') {
      return layer.type === 'image'
        ? layer
        : withOpacity(
            createImageFillLayer(options.url ?? '', { mode: options.mode }),
            layer.opacity,
          );
    }
    if (type === 'shader') {
      return layer.type === 'shader'
        ? layer
        : withOpacity(createShaderFillLayer(options.url ?? ''), layer.opacity);
    }
    return layer.type === 'gradient'
      ? layer
      : createGradientFillLayer('linear', { opacity: layer.opacity });
  });
}

/**
 * Switches one gradient layer's geometry. Stops and layer opacity survive, so
 * only the fields that belong to the new geometry are replaced.
 */
export function setGradientFillType(
  layers: readonly FillLayer[],
  index: number,
  gradientType: GradientType,
): FillLayer[] {
  return replaceFillLayer(layers, index, (layer) =>
    layer.type === 'gradient' && layer.gradientType !== gradientType
      ? createGradientFillLayer(gradientType, {
          opacity: layer.opacity,
          ...(layer.gradientType === 'mesh' ? {} : { stops: layer.stops }),
        })
      : layer,
  );
}

function withPointAxis(
  point: GradientPoint,
  axis: 'x' | 'y',
  value: number,
): GradientPoint {
  return axis === 'x' ? { ...point, x: value } : { ...point, y: value };
}

/**
 * Moves one linear start/end point or a radial/angular center. Geometry that
 * does not belong to the layer subtype is left untouched.
 */
export function setGradientPoint(
  layers: readonly FillLayer[],
  index: number,
  key: 'start' | 'end' | 'center',
  axis: 'x' | 'y',
  value: number,
): FillLayer[] {
  return replaceFillLayer(layers, index, (layer) => {
    if (layer.type !== 'gradient') {
      return layer;
    }
    switch (layer.gradientType) {
      case 'linear':
        if (key === 'start') {
          return { ...layer, start: withPointAxis(layer.start, axis, value) };
        }
        if (key === 'end') {
          return { ...layer, end: withPointAxis(layer.end, axis, value) };
        }
        return layer;
      case 'radial':
      case 'angular':
        return key === 'center'
          ? { ...layer, center: withPointAxis(layer.center, axis, value) }
          : layer;
      case 'mesh':
        return layer;
    }
  });
}

/** Replaces a radial gradient's radius. */
export function setGradientRadius(
  layers: readonly FillLayer[],
  index: number,
  radius: number,
): FillLayer[] {
  return replaceFillLayer(layers, index, (layer) =>
    layer.type === 'gradient' && layer.gradientType === 'radial'
      ? { ...layer, radius }
      : layer,
  );
}

/** Replaces an angular gradient's rotation in degrees. */
export function setGradientRotation(
  layers: readonly FillLayer[],
  index: number,
  rotation: number,
): FillLayer[] {
  return replaceFillLayer(layers, index, (layer) =>
    layer.type === 'gradient' && layer.gradientType === 'angular'
      ? { ...layer, rotation }
      : layer,
  );
}

/** Replaces one stop's offset, color, or both. */
export function setGradientStop(
  layers: readonly FillLayer[],
  index: number,
  stopIndex: number,
  patch: { readonly offset?: number; readonly color?: string },
): FillLayer[] {
  return replaceFillLayer(layers, index, (layer) => {
    if (
      layer.type !== 'gradient' ||
      layer.gradientType === 'mesh' ||
      stopIndex < 0 ||
      stopIndex >= layer.stops.length
    ) {
      return layer;
    }
    return {
      ...layer,
      stops: layer.stops.map((stop, current) =>
        current === stopIndex
          ? {
              ...stop,
              ...(patch.offset === undefined ? {} : { offset: patch.offset }),
              ...(patch.color === undefined ? {} : { color: patch.color }),
            }
          : stop,
      ),
    };
  });
}

/** Mixes two colors at the midpoint using premultiplied alpha. */
function interpolateGradientStopColor(start: string, end: string): string {
  const alphaByte = (color: string) =>
    color.length === 9 ? Number.parseInt(color.slice(7, 9), 16) : 255;
  const startAlpha = alphaByte(start);
  const endAlpha = alphaByte(end);
  const totalAlpha = startAlpha + endAlpha;
  const rgb = [1, 3, 5].map((channel) => {
    const from = Number.parseInt(start.slice(channel, channel + 2), 16);
    const to = Number.parseInt(end.slice(channel, channel + 2), 16);
    const value =
      totalAlpha === 0
        ? (from + to) / 2
        : (from * startAlpha + to * endAlpha) / totalAlpha;
    return Math.round(value).toString(16).padStart(2, '0');
  });
  return (
    withHexColorAlpha(`#${rgb.join('')}`, (totalAlpha / (2 * 255)) * 100) ??
    start
  );
}

/** Samples one stop halfway between the stops flanking the insertion position. */
export function addGradientStop(
  layers: readonly FillLayer[],
  index: number,
  stopIndex: number,
  variables: Readonly<DesignVariables>,
): FillLayer[] {
  return replaceFillLayer(layers, index, (layer) => {
    if (
      layer.type !== 'gradient' ||
      layer.gradientType === 'mesh' ||
      layer.stops.length < 2 ||
      !Number.isInteger(stopIndex) ||
      stopIndex < 0 ||
      stopIndex > layer.stops.length
    ) {
      return layer;
    }
    const { stops } = layer;
    const before = stops[Math.max(0, stopIndex - 1)];
    const after = stops[Math.min(stopIndex, stops.length - 1)];
    const startOffset =
      stopIndex === 0 ? 0 : resolveVariableValue(before.offset, variables);
    const endOffset =
      stopIndex === stops.length
        ? 1
        : resolveVariableValue(after.offset, variables);
    const startColor = resolveVariableValue(before.color, variables);
    const endColor = resolveVariableValue(after.color, variables);
    if (
      typeof startOffset !== 'number' ||
      typeof endOffset !== 'number' ||
      startOffset > endOffset ||
      typeof startColor !== 'string' ||
      typeof endColor !== 'string'
    ) {
      return layer;
    }
    const startHex = normalizeHexColor(startColor);
    const endHex = normalizeHexColor(endColor);
    if (startHex === undefined || endHex === undefined) return layer;
    const stop: GradientStop = {
      offset: (startOffset + endOffset) / 2,
      color: interpolateGradientStopColor(startHex, endHex),
    };
    return {
      ...layer,
      stops: [...stops.slice(0, stopIndex), stop, ...stops.slice(stopIndex)],
    };
  });
}

/** Removes a stop from a gradient with at least three stops. */
export function removeGradientStop(
  layers: readonly FillLayer[],
  index: number,
  stopIndex: number,
): FillLayer[] {
  return replaceFillLayer(layers, index, (layer) =>
    layer.type === 'gradient' &&
    layer.gradientType !== 'mesh' &&
    layer.stops.length > 2 &&
    Number.isInteger(stopIndex) &&
    stopIndex >= 0 &&
    stopIndex < layer.stops.length
      ? { ...layer, stops: layer.stops.filter((_, i) => i !== stopIndex) }
      : layer,
  );
}

/** Replaces one mesh vertex's position, color, or both. */
export function setMeshPoint(
  layers: readonly FillLayer[],
  index: number,
  rowIndex: number,
  columnIndex: number,
  patch: { readonly x?: number; readonly y?: number; readonly color?: string },
): FillLayer[] {
  return replaceFillLayer(layers, index, (layer) => {
    if (layer.type !== 'gradient' || layer.gradientType !== 'mesh') {
      return layer;
    }
    const row = layer.points[rowIndex];
    if (row === undefined || columnIndex < 0 || columnIndex >= row.length) {
      return layer;
    }
    return {
      ...layer,
      points: layer.points.map((pointsRow, currentRow) =>
        currentRow === rowIndex
          ? pointsRow.map((point, currentColumn) =>
              currentColumn === columnIndex
                ? {
                    ...point,
                    ...(patch.x === undefined ? {} : { x: patch.x }),
                    ...(patch.y === undefined ? {} : { y: patch.y }),
                    ...(patch.color === undefined
                      ? {}
                      : { color: patch.color }),
                  }
                : point,
            )
          : pointsRow,
      ),
    };
  });
}
