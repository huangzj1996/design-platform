import { describe, expect, it } from 'vitest';
import {
  PROPERTY_CONFIG,
  PROPERTY_GROUPS,
  getPropertyValue,
  propertiesForElement,
  propertyDefinitionById,
  propertyPatch,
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
const STROKE_NODE_TYPES = ['frame', 'rectangle', 'ellipse', 'text'];

describe('property configuration', () => {
  it('declares every shipped property with the fixed nine fields', () => {
    expect(PROPERTY_CONFIG.map((property) => property.id)).toEqual([
      'x',
      'y',
      'rotation',
      'opacity',
      'cornerRadius',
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
      expect(property.path.startsWith('.')).toBe(false);
      expect(property.path.startsWith('$')).toBe(false);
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
    for (const id of [
      'x',
      'y',
      'rotation',
      'opacity',
      'cornerRadius',
      'strokeColor',
      'strokeWidth',
    ]) {
      expect(propertyDefinitionById(id)?.enumValues).toBeUndefined();
    }
  });

  it('filters the applicable properties by element type', () => {
    expect(
      propertiesForElement('rectangle').map((property) => property.id),
    ).toEqual([
      'x',
      'y',
      'rotation',
      'opacity',
      'cornerRadius',
      'strokeColor',
      'strokeWidth',
      'strokeAlignment',
      'strokeStyle',
    ]);
    for (const type of STROKE_NODE_TYPES) {
      expect(propertiesForElement(type)).toEqual(
        propertiesForElement('rectangle'),
      );
    }
    expect(propertiesForElement('icon').map((property) => property.id)).toEqual(
      ['x', 'y', 'rotation', 'opacity', 'cornerRadius'],
    );
  });

  it('declares the shape stroke fields and their stored enum values', () => {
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
      enumValues: ['solid', 'dashed', 'dotted'],
      nodeType: STROKE_NODE_TYPES,
    });
    for (const id of ['x', 'y', 'rotation', 'opacity', 'cornerRadius']) {
      expect(propertyDefinitionById(id)?.nodeType).toEqual(ALL_NODE_TYPES);
      expect(propertyDefinitionById(id)?.optional).toBe(true);
    }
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
});
