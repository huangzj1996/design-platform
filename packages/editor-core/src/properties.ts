import {
  frameAlignItems,
  frameJustifyContent,
  frameLayouts,
  type ElementType,
} from '@design-ai/design-schema';
import type { ElementPatch } from './document/edit';

/** Group order and display names used by the property inspector. */
export type PropertyGroupId =
  'position' | 'layout' | 'appearance' | 'text' | 'shape';

/** Coarse value family declared by a property. */
export type PropertyValueKind =
  'string' | 'number' | 'boolean' | 'enum' | 'color' | 'fill';

/**
 * Display unit appended to a property input. `x` marks a multiple of the
 * font size, as used by line height.
 */
export type PropertyUnit = 'px' | 'deg' | '%' | 'x';

/**
 * A property's data path, either the same for every element type or resolved
 * per type. Text dimensions live inside `textStyle`, so they cannot share the
 * path used by sized elements.
 */
export type PropertyPath =
  | string
  | (Readonly<Partial<Record<ElementType, string>>> & {
      readonly default: string;
    });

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
  /** Data path relative to the current element, or one path per type. */
  readonly path: PropertyPath;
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
  'polygon',
  'text',
  'icon',
];

/** Elements that expose the shared fill and stroke controls. */
const SHAPE_STYLE_ELEMENT_TYPES: readonly ElementType[] = [
  'frame',
  'rectangle',
  'ellipse',
  'polygon',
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
    id: 'width',
    group: 'layout',
    path: { default: 'width', text: 'textStyle.width' },
    label: '宽度',
    valueKind: 'number',
    nodeType: ALL_ELEMENT_TYPES,
    unit: 'px',
    optional: true,
    enumValues: undefined,
  },
  {
    id: 'height',
    group: 'layout',
    path: { default: 'height', text: 'textStyle.height' },
    label: '高度',
    valueKind: 'number',
    nodeType: ALL_ELEMENT_TYPES,
    unit: 'px',
    optional: true,
    enumValues: undefined,
  },
  {
    id: 'gap',
    group: 'layout',
    path: 'gap',
    label: '间距',
    valueKind: 'number',
    nodeType: ALL_ELEMENT_TYPES,
    unit: 'px',
    optional: true,
    enumValues: undefined,
  },
  {
    id: 'padding',
    group: 'layout',
    path: 'padding',
    label: '内边距',
    valueKind: 'number',
    nodeType: ALL_ELEMENT_TYPES,
    unit: 'px',
    optional: true,
    enumValues: undefined,
  },
  {
    id: 'clip',
    group: 'appearance',
    path: 'clip',
    label: '裁剪内容',
    valueKind: 'boolean',
    nodeType: ['frame', 'rectangle', 'text', 'icon'],
    unit: undefined,
    optional: true,
    enumValues: undefined,
  },
  {
    id: 'justify',
    group: 'layout',
    path: 'justifyContent',
    label: '主轴对齐',
    valueKind: 'enum',
    nodeType: ALL_ELEMENT_TYPES,
    unit: undefined,
    optional: true,
    enumValues: frameJustifyContent,
  },
  {
    id: 'align',
    group: 'layout',
    path: 'alignItems',
    label: '交叉轴对齐',
    valueKind: 'enum',
    nodeType: ALL_ELEMENT_TYPES,
    unit: undefined,
    optional: true,
    enumValues: [...frameAlignItems, 'stretch'],
  },
  {
    id: 'layout',
    group: 'layout',
    path: 'layout',
    label: '布局',
    valueKind: 'enum',
    nodeType: ['frame'],
    unit: undefined,
    optional: true,
    enumValues: frameLayouts,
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
    nodeType: SHAPE_STYLE_ELEMENT_TYPES,
    unit: 'px',
    optional: true,
    enumValues: undefined,
  },
  {
    id: 'enabled',
    group: 'appearance',
    path: 'enabled',
    label: '元素可见',
    valueKind: 'boolean',
    nodeType: ALL_ELEMENT_TYPES,
    unit: undefined,
    optional: true,
    enumValues: undefined,
  },
  {
    id: 'startAngle',
    group: 'appearance',
    path: 'startAngle',
    label: '起始角',
    valueKind: 'number',
    nodeType: ['ellipse'],
    unit: 'deg',
    optional: true,
    enumValues: undefined,
  },
  {
    id: 'endAngle',
    group: 'appearance',
    path: 'endAngle',
    label: '结束角',
    valueKind: 'number',
    nodeType: ['ellipse'],
    unit: 'deg',
    optional: true,
    enumValues: undefined,
  },
  {
    id: 'innerRadius',
    group: 'appearance',
    path: 'innerRadius',
    label: '内半径',
    valueKind: 'number',
    nodeType: ['ellipse'],
    unit: '%',
    optional: true,
    enumValues: undefined,
  },
  {
    id: 'content',
    group: 'text',
    path: 'textStyle.content',
    label: '文案',
    valueKind: 'string',
    nodeType: ['text'],
    unit: undefined,
    // Content is part of the text element contract, not an optional style.
    optional: false,
    enumValues: undefined,
  },
  {
    id: 'fontFamily',
    group: 'text',
    path: 'textStyle.fontFamily',
    label: '字体',
    valueKind: 'string',
    nodeType: ['text'],
    unit: undefined,
    optional: true,
    enumValues: undefined,
  },
  {
    id: 'fontSize',
    group: 'text',
    path: 'textStyle.fontSize',
    label: '字号',
    valueKind: 'number',
    nodeType: ['text'],
    unit: 'px',
    optional: true,
    enumValues: undefined,
  },
  {
    id: 'fontWeight',
    group: 'text',
    path: 'textStyle.fontWeight',
    label: '字重',
    valueKind: 'number',
    nodeType: ['text'],
    unit: undefined,
    optional: true,
    enumValues: undefined,
  },
  {
    id: 'lineHeight',
    group: 'text',
    path: 'textStyle.lineHeight',
    label: '行高',
    valueKind: 'number',
    nodeType: ['text'],
    // Stored and displayed as a multiple of the font size.
    unit: 'x',
    optional: true,
    enumValues: undefined,
  },
  {
    id: 'letterSpacing',
    group: 'text',
    path: 'textStyle.letterSpacing',
    label: '字间距',
    valueKind: 'number',
    nodeType: ['text'],
    unit: 'px',
    optional: true,
    enumValues: undefined,
  },
  {
    id: 'textAlign',
    group: 'text',
    path: 'textStyle.textAlign',
    label: '水平对齐',
    valueKind: 'enum',
    nodeType: ['text'],
    unit: undefined,
    optional: true,
    enumValues: ['left', 'center', 'right', 'justify'],
  },
  {
    id: 'verticalAlign',
    group: 'text',
    path: 'textStyle.verticalAlign',
    label: '垂直对齐',
    valueKind: 'enum',
    nodeType: ['text'],
    unit: undefined,
    optional: true,
    enumValues: ['top', 'middle', 'bottom'],
  },
  {
    id: 'textGrowth',
    group: 'text',
    path: 'textStyle.textGrowth',
    label: '文本自适应',
    valueKind: 'enum',
    nodeType: ['text'],
    unit: undefined,
    optional: true,
    enumValues: ['auto', 'fixed-width', 'fixed-width-height'],
  },
  {
    id: 'sides',
    group: 'appearance',
    path: 'sides',
    label: '边数',
    valueKind: 'number',
    nodeType: ['polygon'],
    unit: undefined,
    optional: true,
    enumValues: undefined,
  },
  {
    id: 'fill',
    group: 'shape',
    path: 'fill',
    label: '填充',
    valueKind: 'fill',
    // Icons use their fill as the painted icon color rather than a stack of
    // background layers, so the multi-layer fill control does not apply.
    nodeType: SHAPE_STYLE_ELEMENT_TYPES,
    unit: undefined,
    optional: true,
    enumValues: undefined,
  },
  {
    id: 'strokeColor',
    group: 'shape',
    path: 'stroke.fill',
    label: '描边颜色',
    valueKind: 'color',
    nodeType: SHAPE_STYLE_ELEMENT_TYPES,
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
    nodeType: SHAPE_STYLE_ELEMENT_TYPES,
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
    nodeType: SHAPE_STYLE_ELEMENT_TYPES,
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
    nodeType: SHAPE_STYLE_ELEMENT_TYPES,
    unit: undefined,
    optional: true,
    enumValues: ['solid', 'dashed', 'dotted', 'custom'],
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
 * Resolves one configured property path for an element type. String paths are
 * shared; path tables fall back to their `default` entry.
 */
export function resolvePropertyPath(
  property: PropertyDefinition,
  type: ElementType,
): string {
  return typeof property.path === 'string'
    ? property.path
    : (property.path[type] ?? property.path.default);
}

/**
 * Properties that apply to every supplied element type, in configuration
 * order. A multi-selection shows only this common subset.
 */
export function commonPropertiesForElements(
  types: readonly ElementType[],
): PropertyDefinition[] {
  if (types.length === 0) {
    return [];
  }
  return PROPERTY_CONFIG.filter((property) =>
    types.every((type) => property.nodeType.includes(type)),
  );
}

/**
 * Builds a patch for one element-relative property path. Dotted paths nest
 * into objects, so applying the patch touches only the named leaf and keeps
 * the sibling subfields of a composite value.
 */
export function createPropertyPatch(
  path: string,
  value: unknown,
): ElementPatch {
  return propertyPatch(path, value);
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
 * Builds a nested patch for one dotted property path. Element updates merge
 * nested objects, so the patch only carries the edited leaf and keeps the
 * sibling fields of its intermediate object untouched.
 */
export function propertyPatch(path: string, value: unknown): ElementPatch {
  const segments = path.split('.');
  let patch: unknown = value;
  for (let index = segments.length - 1; index >= 0; index -= 1) {
    const segment = segments[index];
    if (segment !== undefined) {
      patch = { [segment]: patch };
    }
  }
  return patch as ElementPatch;
}
