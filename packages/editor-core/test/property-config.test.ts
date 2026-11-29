import { describe, expect, it } from 'vitest';
import {
  PROPERTY_CONFIG,
  PROPERTY_GROUPS,
  getPropertyValue,
  propertiesForElement,
  propertyDefinitionById,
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
const FILL_NODE_TYPES = ['frame', 'rectangle', 'ellipse', 'text'];

describe('property configuration', () => {
  it('declares every shipped property with the fixed nine fields', () => {
    expect(PROPERTY_CONFIG.map((property) => property.id)).toEqual([
      'x',
      'y',
      'rotation',
      'opacity',
      'cornerRadius',
      'fill',
    ]);
    expect(new Set(PROPERTY_CONFIG.map((property) => property.id)).size).toBe(
      PROPERTY_CONFIG.length,
    );

    for (const property of PROPERTY_CONFIG) {
      expect(Object.keys(property).sort()).toEqual(CONFIG_FIELDS);
      expect(property.nodeType).toEqual(
        property.id === 'fill' ? FILL_NODE_TYPES : ALL_NODE_TYPES,
      );
      expect(property.optional).toBe(true);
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
      expect(property.enumValues).toBeUndefined();
    }
  });

  it('filters the applicable properties by element type', () => {
    for (const type of ALL_NODE_TYPES) {
      expect(propertiesForElement(type).map((property) => property.id)).toEqual(
        type === 'icon'
          ? ['x', 'y', 'rotation', 'opacity', 'cornerRadius']
          : ['x', 'y', 'rotation', 'opacity', 'cornerRadius', 'fill'],
      );
    }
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
});
