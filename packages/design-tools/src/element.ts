import {
  elementPropertyFields,
  type DesignElement,
} from '@design-ai/design-schema';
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
  .refine((path) => optionalPaths.has(path), '只能清除 v2 元素的可选字段');
