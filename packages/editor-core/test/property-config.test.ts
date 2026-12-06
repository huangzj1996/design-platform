import { describe, expect, it } from 'vitest';
import {
  PROPERTY_CONFIG,
  PROPERTY_GROUPS,
  commonPropertiesForElements,
  createPropertyPatch,
  getPropertyValue,
  propertiesForElement,
  propertyDefinitionById,
  propertyPatch,
  resolvePropertyPath,
} from '../src/properties';

const CONFIG_FIELDS = [
  'id',
  'group',
  'path',
  'label',
  'valueKind',
  'nodeType',
  'unit',
  'optional',
  'enumValues',
].sort();

const ALL_NODE_TYPES = [
  'frame',
  'rectangle',
  'ellipse',
  'polygon',
  'text',
  'icon',
];
const STROKE_NODE_TYPES = ['frame', 'rectangle', 'ellipse', 'polygon', 'text'];
const FILL_NODE_TYPES = STROKE_NODE_TYPES;

const LAYOUT_IDS = [
  'width',
  'height',
  'gap',
  'padding',
  'clip',
  'justify',
  'align',
  'layout',
];

const TEXT_IDS = [
  'content',
  'fontFamily',
  'fontSize',
  'fontWeight',
  'lineHeight',
  'letterSpacing',
  'textAlign',
  'verticalAlign',
  'textGrowth',
];
const ELLIPSE_IDS = ['startAngle', 'endAngle', 'innerRadius'];

describe('property configuration', () => {
  it('declares every shipped property with the fixed nine fields', () => {
    expect(PROPERTY_CONFIG.map((property) => property.id)).toEqual([
      'x',
      'y',
      'rotation',
      'width',
      'height',
      'gap',
      'padding',
      'clip',
      'justify',
      'align',
      'layout',
      'opacity',
      'cornerRadius',
      'enabled',
      ...ELLIPSE_IDS,
      ...TEXT_IDS,
      'sides',
      'fill',
      'strokeColor',
      'strokeWidth',
      'strokeAlignment',
      'strokeStyle',
    ]);
    expect(new Set(PROPERTY_CONFIG.map((property) => property.id)).size).toBe(
      PROPERTY_CONFIG.length,
    );

    for (const property of PROPERTY_CONFIG) {
      expect(Object.keys(property).sort()).toEqual(CONFIG_FIELDS);
      expect(property.nodeType.length).toBeGreaterThan(0);
      const paths =
        typeof property.path === 'string'
          ? [property.path]
          : Object.values(property.path).filter(
              (path): path is string => path !== undefined,
            );
      for (const path of paths) {
        expect(path.startsWith('.')).toBe(false);
        expect(path.startsWith('$')).toBe(false);
      }
    }
  });

  it('orders groups by position, layout, appearance, text and shape', () => {
    expect(PROPERTY_GROUPS.map((group) => group.id)).toEqual([
      'position',
      'layout',
      'appearance',
      'text',
      'shape',
    ]);
  });

  it('uses display units and raw storage values', () => {
    expect(propertyDefinitionById('x')).toMatchObject({
      group: 'position',
      path: 'x',
      valueKind: 'number',
      unit: 'px',
    });
    expect(propertyDefinitionById('rotation')).toMatchObject({
      group: 'position',
      path: 'rotation',
      valueKind: 'number',
      unit: 'deg',
    });
    expect(propertyDefinitionById('opacity')).toMatchObject({
      group: 'appearance',
      path: 'opacity',
      valueKind: 'number',
      unit: '%',
    });
    expect(propertyDefinitionById('cornerRadius')).toMatchObject({
      group: 'appearance',
      path: 'cornerRadius',
      valueKind: 'number',
      unit: 'px',
      nodeType: STROKE_NODE_TYPES,
    });
    expect(propertyDefinitionById('width')).toMatchObject({
      group: 'layout',
      valueKind: 'number',
      unit: 'px',
      nodeType: ALL_NODE_TYPES,
    });
    expect(propertyDefinitionById('padding')).toMatchObject({
      group: 'layout',
      valueKind: 'number',
      unit: 'px',
      nodeType: ALL_NODE_TYPES,
    });
    expect(propertyDefinitionById('clip')).toMatchObject({
      group: 'appearance',
      valueKind: 'boolean',
      unit: undefined,
      nodeType: ['frame', 'rectangle', 'text', 'icon'],
    });
    expect(propertyDefinitionById('justify')).toMatchObject({
      group: 'layout',
      path: 'justifyContent',
      valueKind: 'enum',
      enumValues: ['start', 'center', 'end', 'space_between', 'space_around'],
      nodeType: ALL_NODE_TYPES,
    });
    expect(propertyDefinitionById('align')).toMatchObject({
      group: 'layout',
      path: 'alignItems',
      valueKind: 'enum',
      enumValues: ['start', 'center', 'end', 'stretch'],
      nodeType: ALL_NODE_TYPES,
    });
    expect(propertyDefinitionById('layout')).toMatchObject({
      group: 'layout',
      path: 'layout',
      valueKind: 'enum',
      enumValues: ['none', 'horizontal', 'vertical'],
      nodeType: ['frame'],
    });
    expect(propertyDefinitionById('fill')).toMatchObject({
      group: 'shape',
      path: 'fill',
      label: '填充',
      valueKind: 'fill',
      nodeType: FILL_NODE_TYPES,
      unit: undefined,
      optional: true,
      enumValues: undefined,
    });
    for (const property of PROPERTY_CONFIG) {
      if (property.valueKind !== 'enum') {
        expect(property.enumValues).toBeUndefined();
      }
    }
  });

  it('filters the applicable properties by element type', () => {
    const strokeIds = [
      'strokeColor',
      'strokeWidth',
      'strokeAlignment',
      'strokeStyle',
    ];
    expect(
      propertiesForElement('frame').map((property) => property.id),
    ).toEqual([
      'x',
      'y',
      'rotation',
      ...LAYOUT_IDS,
      'opacity',
      'cornerRadius',
      'enabled',
      'fill',
      ...strokeIds,
    ]);
    for (const type of ['rectangle', 'ellipse'] as const) {
      expect(propertiesForElement(type).map((property) => property.id)).toEqual(
        [
          'x',
          'y',
          'rotation',
          ...LAYOUT_IDS.filter(
            (id) => id !== 'layout' && (type !== 'ellipse' || id !== 'clip'),
          ),
          'opacity',
          'cornerRadius',
          'enabled',
          ...(type === 'ellipse' ? ELLIPSE_IDS : []),
          'fill',
          ...strokeIds,
        ],
      );
    }
    expect(propertiesForElement('text').map((property) => property.id)).toEqual(
      [
        'x',
        'y',
        'rotation',
        ...LAYOUT_IDS.filter((id) => id !== 'layout'),
        'opacity',
        'cornerRadius',
        'enabled',
        ...TEXT_IDS,
        'fill',
        ...strokeIds,
      ],
    );
    expect(propertiesForElement('icon').map((property) => property.id)).toEqual(
      [
        'x',
        'y',
        'rotation',
        ...LAYOUT_IDS.filter((id) => id !== 'layout'),
        'opacity',
        'enabled',
      ],
    );
  });

  it('declares polygon sides in appearance and the stored stroke fields', () => {
    expect(propertyDefinitionById('sides')).toMatchObject({
      group: 'appearance',
      path: 'sides',
      valueKind: 'number',
      nodeType: ['polygon'],
      optional: true,
    });
    expect(propertyDefinitionById('strokeColor')).toMatchObject({
      group: 'shape',
      path: 'stroke.fill',
      valueKind: 'color',
      unit: undefined,
      optional: false,
      enumValues: undefined,
      nodeType: STROKE_NODE_TYPES,
    });
    expect(propertyDefinitionById('strokeWidth')).toMatchObject({
      group: 'shape',
      path: 'stroke.width',
      valueKind: 'number',
      unit: 'px',
      optional: true,
      enumValues: undefined,
      nodeType: STROKE_NODE_TYPES,
    });
    expect(propertyDefinitionById('strokeAlignment')).toMatchObject({
      group: 'shape',
      path: 'stroke.alignment',
      valueKind: 'enum',
      unit: undefined,
      optional: true,
      enumValues: ['inner', 'center', 'outer'],
      nodeType: STROKE_NODE_TYPES,
    });
    expect(propertyDefinitionById('strokeStyle')).toMatchObject({
      group: 'shape',
      path: 'stroke.style',
      valueKind: 'enum',
      unit: undefined,
      optional: true,
      enumValues: ['solid', 'dashed', 'dotted', 'custom'],
      nodeType: STROKE_NODE_TYPES,
    });
    for (const id of ['x', 'y', 'rotation', 'opacity', 'enabled']) {
      expect(propertyDefinitionById(id)?.nodeType).toEqual(ALL_NODE_TYPES);
      expect(propertyDefinitionById(id)?.optional).toBe(true);
    }
  });

  it('declares text typography only for text elements', () => {
    expect(propertyDefinitionById('content')).toMatchObject({
      group: 'text',
      path: 'textStyle.content',
      label: '文案',
      valueKind: 'string',
      nodeType: ['text'],
      unit: undefined,
      optional: false,
      enumValues: undefined,
    });
    expect(propertyDefinitionById('fontFamily')).toMatchObject({
      group: 'text',
      path: 'textStyle.fontFamily',
      valueKind: 'string',
      unit: undefined,
      optional: true,
    });
    expect(propertyDefinitionById('fontSize')).toMatchObject({
      group: 'text',
      path: 'textStyle.fontSize',
      valueKind: 'number',
      unit: 'px',
      optional: true,
    });
    expect(propertyDefinitionById('fontWeight')).toMatchObject({
      group: 'text',
      path: 'textStyle.fontWeight',
      valueKind: 'number',
      unit: undefined,
      optional: true,
    });
    expect(propertyDefinitionById('lineHeight')).toMatchObject({
      group: 'text',
      path: 'textStyle.lineHeight',
      valueKind: 'number',
      unit: 'x',
      optional: true,
    });
    expect(propertyDefinitionById('textAlign')).toMatchObject({
      group: 'text',
      path: 'textStyle.textAlign',
      valueKind: 'enum',
      nodeType: ['text'],
      optional: true,
      enumValues: ['left', 'center', 'right', 'justify'],
    });
    expect(propertyDefinitionById('letterSpacing')).toMatchObject({
      path: 'textStyle.letterSpacing',
      valueKind: 'number',
      unit: 'px',
    });
    expect(propertyDefinitionById('verticalAlign')).toMatchObject({
      path: 'textStyle.verticalAlign',
      valueKind: 'enum',
      enumValues: ['top', 'middle', 'bottom'],
    });
    expect(propertyDefinitionById('textGrowth')).toMatchObject({
      group: 'text',
      path: 'textStyle.textGrowth',
      valueKind: 'enum',
      nodeType: ['text'],
      optional: true,
      enumValues: ['auto', 'fixed-width', 'fixed-width-height'],
    });

    for (const id of TEXT_IDS) {
      const property = propertyDefinitionById(id);
      expect(property?.group).toBe('text');
      expect(property?.nodeType).toEqual(['text']);
      expect(
        resolvePropertyPath(property!, 'text').startsWith('textStyle.'),
      ).toBe(true);
    }
    for (const type of ['frame', 'rectangle', 'ellipse', 'icon'] as const) {
      expect(
        propertiesForElement(type).map((property) => property.id),
      ).not.toEqual(expect.arrayContaining(TEXT_IDS));
    }
  });

  it('resolves text dimensions to their text style paths', () => {
    const width = propertyDefinitionById('width');
    const height = propertyDefinitionById('height');
    expect(width).toBeDefined();
    expect(height).toBeDefined();

    expect(resolvePropertyPath(width!, 'rectangle')).toBe('width');
    expect(resolvePropertyPath(width!, 'text')).toBe('textStyle.width');
    expect(resolvePropertyPath(height!, 'icon')).toBe('height');
    expect(resolvePropertyPath(height!, 'text')).toBe('textStyle.height');
    expect(resolvePropertyPath(propertyDefinitionById('gap')!, 'text')).toBe(
      'gap',
    );
  });

  it('keeps only the properties common to every selected type', () => {
    expect(
      commonPropertiesForElements([
        'frame',
        'rectangle',
        'ellipse',
        'text',
        'icon',
      ]).map((property) => property.id),
    ).toEqual([
      'x',
      'y',
      'rotation',
      'width',
      'height',
      'gap',
      'padding',
      'justify',
      'align',
      'opacity',
      'enabled',
    ]);
    expect(commonPropertiesForElements([])).toEqual([]);
  });

  it('builds nested patches for element-relative paths', () => {
    expect(createPropertyPatch('rotation', 45)).toEqual({ rotation: 45 });
    expect(createPropertyPatch('textStyle.fontSize', 20)).toEqual({
      textStyle: { fontSize: 20 },
    });
    expect(createPropertyPatch('textStyle.fontSize', undefined)).toEqual({
      textStyle: { fontSize: undefined },
    });
  });

  it('reads a property path relative to the element', () => {
    const element = {
      id: 'item',
      type: 'rectangle' as const,
      width: 10,
      height: 10,
      textStyle: { content: '文案', fontSize: 14 },
      stroke: {
        fill: [{ type: 'color' as const, color: '#123456' }],
        width: 2,
      },
    };

    expect(getPropertyValue(element, 'width')).toBe(10);
    expect(getPropertyValue(element, 'textStyle.fontSize')).toBe(14);
    expect(getPropertyValue(element, 'stroke.width')).toBe(2);
    expect(getPropertyValue(element, 'rotation')).toBeUndefined();
    expect(getPropertyValue(element, 'stroke.style')).toBeUndefined();
  });

  it('turns a dotted property path into a nested element patch', () => {
    expect(propertyPatch('x', 12)).toEqual({ x: 12 });
    expect(propertyPatch('stroke.width', 2)).toEqual({
      stroke: { width: 2 },
    });
    expect(propertyPatch('stroke.width', undefined)).toEqual({
      stroke: { width: undefined },
    });
  });

  it('builds sparse nested patches for dotted paths', () => {
    expect(propertyPatch('textStyle.width', 120)).toEqual({
      textStyle: { width: 120 },
    });
    expect(propertyPatch('textStyle.fontSize', undefined)).toEqual({
      textStyle: { fontSize: undefined },
    });
    expect(propertyPatch('width', 10)).toEqual({ width: 10 });
    expect(propertyPatch('width', undefined)).toEqual({ width: undefined });
  });
});
