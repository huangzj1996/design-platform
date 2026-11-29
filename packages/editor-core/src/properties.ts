import type { ElementType } from '@design-ai/design-schema';

/** Group order and display names used by the property inspector. */
export type PropertyGroupId =
  'position' | 'layout' | 'appearance' | 'text' | 'shape';

/** Coarse value family declared by a property. */
export type PropertyValueKind =
  'string' | 'number' | 'boolean' | 'enum' | 'color' | 'fill';

/** Display unit appended to a property input. */
export type PropertyUnit = 'px' | 'deg' | '%';

export interface PropertyGroupDefinition {
  readonly id: PropertyGroupId;
  readonly label: string;
}

/**
 * One developer-maintained inspector property. Paths are relative to the
 * selected element, enum values are stored values rather than display labels,
 * and every property declares all nine configuration fields.
 */
export interface PropertyDefinition {
  /** Stable, unique identifier also used to register display rules. */
  readonly id: string;
  readonly group: PropertyGroupId;
  /** Data path relative to the current element. */
  readonly path: string;
  readonly label: string;
  readonly valueKind: PropertyValueKind;
  /** Element types this property applies to. */
  readonly nodeType: readonly ElementType[];
  /** Display unit; numbers are always stored in the design document unit. */
  readonly unit: PropertyUnit | undefined;
  /** Whether clearing the property restores the document default. */
  readonly optional: boolean;
  /** Raw stored values offered by an enum property. */
  readonly enumValues: readonly string[] | undefined;
}

const ALL_ELEMENT_TYPES: readonly ElementType[] = [
  'frame',
  'rectangle',
  'ellipse',
  'text',
  'icon',
];

/** Shape appearances that share the same stroke contract; icons draw paints. */
const STROKE_ELEMENT_TYPES: readonly ElementType[] = [
  'frame',
  'rectangle',
  'ellipse',
  'text',
];

/** Groups rendered in this order; groups without applicable fields hide. */
export const PROPERTY_GROUPS: readonly PropertyGroupDefinition[] = [
  { id: 'position', label: '位置' },
  { id: 'layout', label: '布局' },
  { id: 'appearance', label: '外观' },
  { id: 'text', label: '文本排版' },
  { id: 'shape', label: '形状样式' },
];

/**
 * The fixed property configuration shipped with the application. Later
 * properties extend this array; the inspector itself reads the configuration
 * instead of hard-coding fields.
 */
export const PROPERTY_CONFIG: readonly PropertyDefinition[] = [
  {
    id: 'x',
    group: 'position',
    path: 'x',
    label: 'X',
    valueKind: 'number',
    nodeType: ALL_ELEMENT_TYPES,
    unit: 'px',
    optional: true,
    enumValues: undefined,
  },
  {
    id: 'y',
    group: 'position',
    path: 'y',
    label: 'Y',
    valueKind: 'number',
    nodeType: ALL_ELEMENT_TYPES,
    unit: 'px',
    optional: true,
    enumValues: undefined,
  },
  {
    id: 'rotation',
    group: 'position',
    path: 'rotation',
    label: '旋转',
    valueKind: 'number',
    nodeType: ALL_ELEMENT_TYPES,
    unit: 'deg',
    optional: true,
    enumValues: undefined,
  },
  {
    id: 'opacity',
    group: 'appearance',
    path: 'opacity',
    label: '不透明度',
    valueKind: 'number',
    nodeType: ALL_ELEMENT_TYPES,
    unit: '%',
    optional: true,
    enumValues: undefined,
  },
  {
    id: 'cornerRadius',
    group: 'appearance',
    path: 'cornerRadius',
    label: '圆角',
    valueKind: 'number',
    nodeType: ALL_ELEMENT_TYPES,
    unit: 'px',
    optional: true,
    enumValues: undefined,
  },
  {
    id: 'strokeColor',
    group: 'shape',
    path: 'stroke.fill',
    label: '描边颜色',
    valueKind: 'color',
    nodeType: STROKE_ELEMENT_TYPES,
    unit: undefined,
    // A stroke always declares paint; clearing it would remove the stroke.
    optional: false,
    enumValues: undefined,
  },
  {
    id: 'strokeWidth',
    group: 'shape',
    path: 'stroke.width',
    label: '描边宽度',
    valueKind: 'number',
    nodeType: STROKE_ELEMENT_TYPES,
    unit: 'px',
    optional: true,
    enumValues: undefined,
  },
  {
    id: 'strokeAlignment',
    group: 'shape',
    path: 'stroke.alignment',
    label: '描边位置',
    valueKind: 'enum',
    nodeType: STROKE_ELEMENT_TYPES,
    unit: undefined,
    optional: true,
    enumValues: ['inner', 'center', 'outer'],
  },
  {
    id: 'strokeStyle',
    group: 'shape',
    path: 'stroke.style',
    label: '描边线型',
    valueKind: 'enum',
    nodeType: STROKE_ELEMENT_TYPES,
    unit: undefined,
    optional: true,
    enumValues: ['solid', 'dashed', 'dotted'],
  },
];

const byId = new Map(
  PROPERTY_CONFIG.map((property) => [property.id, property]),
);

/** Looks up one configured property by its stable id. */
export function propertyDefinitionById(
  id: string,
): PropertyDefinition | undefined {
  return byId.get(id);
}

/** Properties that apply to one element type, in configuration order. */
export function propertiesForElement(type: ElementType): PropertyDefinition[] {
  return PROPERTY_CONFIG.filter((property) => property.nodeType.includes(type));
}

/**
 * Reads a dotted property path relative to one element. Missing intermediate
 * objects and missing leaves both read as `undefined`.
 */
export function getPropertyValue(element: object, path: string): unknown {
  let current: unknown = element;
  for (const segment of path.split('.')) {
    if (current === null || typeof current !== 'object') {
      return undefined;
    }
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}

/**
 * Builds a nested element patch for one relative property path. A missing
 * value removes the declared leaf, and the surrounding object is kept.
 */
export function propertyPatch(
  path: string,
  value: unknown,
): Record<string, unknown> {
  const segments = path.split('.');
  const patch: Record<string, unknown> = {};
  let target = patch;
  for (const segment of segments.slice(0, -1)) {
    const nested: Record<string, unknown> = {};
    target[segment] = nested;
    target = nested;
  }
  target[segments.at(-1) ?? ''] = value;
  return patch;
}
