import {
  elementPropertyFields,
  isPlainObject,
  type DesignElement,
} from '@design-ai/design-schema';
import {
  applyElementPatch,
  getPropertyValue,
  type ElementPatch,
} from '@design-ai/editor-core';
import { z } from 'zod';

type PropertiesOf<T> = T extends DesignElement
  ? {
      [K in Exclude<keyof T, 'type' | 'id' | 'children'>]?: K extends
        'stroke' | 'textStyle' | 'layoutOffset'
        ? Partial<NonNullable<T[K]>>
        : T[K];
    }
  : never;
export type ElementProperties = PropertiesOf<DesignElement>;

// The target type is unknown until execution. Only object fields merge;
// arrays such as fill and effect keep their complete v2 item schemas.
const optionalPaths = new Set<string>();

function partialFields(fields: Record<string, z.ZodType>, prefix = '') {
  const properties: Record<string, z.ZodType> = {};
  for (const [name, field] of Object.entries(fields)) {
    const path = prefix + name;
    if (field.isOptional()) optionalPaths.add(path);
    const value = field instanceof z.ZodOptional ? field.unwrap() : field;
    properties[name] =
      value instanceof z.ZodObject
        ? partialFields(value.shape, path + '.').exactOptional()
        : z.exactOptional(value);
  }
  return z.strictObject(properties);
}

export const propertiesSchema: z.ZodType<ElementProperties> = partialFields(
  elementPropertyFields(),
);
export const unsetPathSchema = z
  .string()
  .refine((path) => optionalPaths.has(path), '只能清除 v2 元素的可选字段')
  .meta({ enum: [...optionalPaths] });

/** Apply parsed properties or copy overrides once the target type is known. */
export function editElementProperties(
  element: DesignElement,
  properties: ElementProperties = {},
  unset: string[] = [],
): { element: DesignElement } | { property: string } | { unsetIndex: number } {
  // The request schema already checked nested fields, paths and values.
  // Only the available top-level fields vary between v2 element types.
  const fields = elementPropertyFields(element.type);
  const patch: ElementPatch = {};
  for (const [property, value] of Object.entries(properties)) {
    if (!Object.hasOwn(fields, property)) return { property };
    if (isPlainObject(value) && !Object.keys(value).length) continue;
    patch[property] = value;
  }
  for (const [unsetIndex, path] of unset.entries()) {
    const [field, nested] = path.split('.');
    if (!Object.hasOwn(fields, field)) return { unsetIndex };
    if (getPropertyValue(element, path) === undefined) continue;
    if (nested === undefined) {
      patch[field] = undefined;
    } else {
      const value = patch[field];
      // Clearing the whole object subsumes all of its nested paths.
      if (Object.hasOwn(patch, field) && value === undefined) continue;
      patch[field] = {
        ...(isPlainObject(value) && value),
        [nested]: undefined,
      };
    }
  }
  return { element: applyElementPatch(element, patch) };
}
