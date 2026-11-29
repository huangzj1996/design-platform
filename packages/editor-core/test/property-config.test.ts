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

const ALL_NODE_TYPES = ['frame', 'rectangle', 'ellipse', 'text', 'icon'];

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
    ]);
    expect(new Set(PROPERTY_CONFIG.map((property) => property.id)).size).toBe(
      PROPERTY_CONFIG.length,
    );

    for (const property of PROPERTY_CONFIG) {
      expect(Object.keys(property).sort()).toEqual(CONFIG_FIELDS);
      expect(property.optional).toBe(true);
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
      group: 'layout',
      valueKind: 'boolean',
      unit: undefined,
      nodeType: ALL_NODE_TYPES,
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
    for (const property of PROPERTY_CONFIG) {
      if (property.valueKind !== 'enum') {
        expect(property.enumValues).toBeUndefined();
      }
    }
  });

  it('filters the applicable properties by element type', () => {
    expect(
      propertiesForElement('frame').map((property) => property.id),
    ).toEqual(['x', 'y', 'rotation', ...LAYOUT_IDS, 'opacity', 'cornerRadius']);
    for (const type of ['rectangle', 'ellipse', 'text', 'icon'] as const) {
      expect(propertiesForElement(type).map((property) => property.id)).toEqual(
        [
          'x',
          'y',
          'rotation',
          ...LAYOUT_IDS.filter((id) => id !== 'layout'),
          'opacity',
          'cornerRadius',
        ],
      );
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
      'clip',
      'justify',
      'align',
      'opacity',
      'cornerRadius',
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
    };

    expect(getPropertyValue(element, 'width')).toBe(10);
    expect(getPropertyValue(element, 'textStyle.fontSize')).toBe(14);
    expect(getPropertyValue(element, 'rotation')).toBeUndefined();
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
