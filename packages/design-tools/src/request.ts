import {
  designJsonSchema,
  elementIdSchema as id,
  elementInputSchema,
  elementInputStructure,
  formatJsonPath,
  isPlainObject,
} from '@design-ai/design-schema';
import { z } from 'zod';
import { propertiesSchema, unsetPathSchema } from './element';
import type { DesignOperationError } from './response';

// Only check spelling here. Resolution of @refs and @@ escapes needs a batch.
const destination = {
  parentId: id.nullable(),
  index: z.int().nonnegative().exactOptional(),
};
const ref = z
  .string()
  .refine((name) => name.trim().length > 0, 'ref 不能为空')
  .meta({ pattern: '\\S' })
  .exactOptional();

const update = z
  .strictObject({
    type: z.literal('update'),
    id,
    properties: propertiesSchema.exactOptional(),
    unset: z.array(unsetPathSchema).exactOptional(),
  })
  .superRefine(({ properties = {}, unset = [] }, context) => {
    const writes = new Set<string>();
    for (const [key, value] of Object.entries(properties)) {
      if (isPlainObject(value)) {
        const nested = Object.keys(value);
        if (!nested.length) continue;
        for (const name of nested) writes.add(`${key}.${name}`);
      }
      writes.add(key);
    }
    if (!writes.size && !unset.length) {
      context.addIssue({
        code: 'custom',
        message: 'update 至少需要写入或清除一个字段',
      });
    }
    for (const [index, path] of unset.entries()) {
      if (writes.has(path)) {
        context.addIssue({
          code: 'custom',
          path: ['unset', index],
          message: '同一操作不能同时写入和清除该字段',
        });
      }
    }
  });

const operation = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('insert'),
    ...destination,
    ref,
    element: elementInputSchema,
  }),
  update,
  z.strictObject({
    type: z.literal('copy'),
    id,
    ...destination,
    ref,
    overrides: propertiesSchema.exactOptional(),
  }),
  z.strictObject({
    type: z.literal('replace'),
    id,
    element: elementInputSchema,
  }),
  z.strictObject({ type: z.literal('move'), id, ...destination }),
  z.strictObject({ type: z.literal('delete'), id }),
]);
const request = z.strictObject({
  operations: z.array(operation).min(1, 'operations 至少需要一项操作'),
});

export type DesignOperation = z.infer<typeof operation>;

/** Describe one operation before target, reference and scope resolution. */
export function describeDesignOperation(type: DesignOperation['type']) {
  const schema = operation.options.find(
    (option) => option.shape.type.value === type,
  )!;
  if (schema === update) {
    // Preserve the non-empty write requirement imposed by superRefine.
    return designJsonSchema(
      update.meta({
        anyOf: [
          {
            required: ['properties'],
            properties: { properties: { type: 'object', minProperties: 1 } },
          },
          {
            required: ['unset'],
            properties: { unset: { type: 'array', minItems: 1 } },
          },
        ],
      }),
    );
  }
  return designJsonSchema(
    'element' in schema.shape
      ? z.strictObject({ ...schema.shape, element: elementInputStructure })
      : schema,
  );
}

export type DesignOperationRequest = z.infer<typeof request>;
export type DesignOperationParseResult =
  | { ok: true; request: DesignOperationRequest }
  | { ok: false; error: DesignOperationError };

function requestError(issue: z.core.$ZodIssue): DesignOperationError {
  const path = [...issue.path];
  const [, index, field] = path;
  let code: DesignOperationError['code'] = 'INVALID_OPERATION';
  let message = issue.message;
  if (issue.code === 'unrecognized_keys') {
    path.push(issue.keys[0]);
    message = `不支持的字段 "${issue.keys[0]}"`;
  } else if (path.length === 3 && field === 'index') {
    code = 'INVALID_INDEX';
    message = 'index 必须是从 0 开始的整数';
  } else if (path.length === 3 && field === 'parentId') {
    message = 'parentId 必须是非空画框标识或表示顶层的 null';
  } else if (issue.code === 'invalid_union') {
    message =
      issue.discriminator && 'options' in issue && issue.options
        ? `${issue.discriminator} 必须是 ${issue.options.join('、')} 之一`
        : `字段 ${String(path.at(-1))} 的值不符合 v2 格式`;
  } else if (issue.code === 'invalid_type') {
    message = `${String(path.at(-1) ?? '请求')} 必须是 ${issue.expected} 类型`;
  }
  return {
    code,
    message,
    path: formatJsonPath(path),
    ...(typeof index === 'number' && { operationIndex: index }),
  };
}

/** Validate an already decoded JSON value without consulting a design session. */
export function validateDesignOperationRequest(
  input: unknown,
): DesignOperationParseResult {
  const result = request.safeParse(input);
  return result.success
    ? { ok: true, request: result.data }
    : { ok: false, error: requestError(result.error.issues[0]) };
}

export function parseDesignOperationRequest(
  text: string,
): DesignOperationParseResult {
  let input: unknown;
  try {
    input = JSON.parse(text);
  } catch {
    return {
      ok: false,
      error: {
        code: 'INVALID_OPERATION',
        path: '$',
        message: '请求不是合法的 JSON',
      },
    };
  }
  return validateDesignOperationRequest(input);
}
