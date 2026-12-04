import {
  shaderUniformTypeOfValue,
  type ShaderUniforms,
} from '@design-ai/editor-core';
import {
  resolveVariableValue,
  type DesignVariables,
} from '@design-ai/design-schema';
import { displayNumber } from './lib/format';
import { useDraftInput, type DraftParseResult } from './use-draft-input';

const VECTOR_COMPONENTS = ['X', 'Y', 'Z', 'W'] as const;

function parseUniformNumber(text: string): DraftParseResult<number> {
  const value = Number(text);
  return text.trim() !== '' && Number.isFinite(value)
    ? { status: 'valid', value }
    : { status: 'invalid' };
}

interface ShaderNumberFieldProps {
  label: string;
  component?: string;
  value: number | undefined;
  mixed: boolean;
  resetKey: unknown;
  onPreview: (value: number) => void;
  onCommit: () => void;
  onCancel: () => void;
}

function ShaderNumberField({
  label,
  component,
  value,
  mixed,
  resetKey,
  onPreview,
  onCommit,
  onCancel,
}: ShaderNumberFieldProps) {
  const { draft, invalid, handleChange, handleKeyDown, handleBlur } =
    useDraftInput({
      resetKey,
      parse: parseUniformNumber,
      onPreview,
      onCommit,
      onCancel,
    });

  return (
    <label className="flex h-8 min-w-0 flex-1 items-center gap-1 rounded-lg bg-[#F4F4F5] px-2 text-[11.5px]">
      {component === undefined ? null : (
        <span className="text-[#75757C]" aria-hidden="true">
          {component}
        </span>
      )}
      <input
        type="number"
        aria-label={label}
        aria-invalid={invalid || undefined}
        step="any"
        placeholder={mixed ? '混合' : undefined}
        value={
          draft ?? (mixed || value === undefined ? '' : displayNumber(value))
        }
        onChange={handleChange}
        onKeyDown={handleKeyDown}
        onBlur={handleBlur}
        className="min-w-0 flex-1 appearance-none [&::-webkit-inner-spin-button]:appearance-none"
      />
    </label>
  );
}

interface ShaderUniformFieldsProps {
  labelPrefix: string;
  uniforms: readonly (ShaderUniforms | undefined)[];
  variables: Readonly<DesignVariables>;
  resetKey: unknown;
  onPreview: (
    name: string,
    component: number | undefined,
    value: number | boolean,
  ) => void;
  onCommit: () => void;
  onCancel: () => void;
}

export function ShaderUniformFields({
  labelPrefix,
  uniforms,
  variables,
  resetKey,
  onPreview,
  onCommit,
  onCancel,
}: ShaderUniformFieldsProps) {
  const uniformType = (value: unknown) =>
    shaderUniformTypeOfValue(resolveVariableValue(value, variables));

  return (
    <>
      {Object.entries(uniforms[0] ?? {}).map(([name, value]) => {
        const type = uniformType(value);
        if (
          type === undefined ||
          !uniforms.every((entry) => uniformType(entry?.[name]) === type)
        )
          return null;

        const values = uniforms.map((entry) =>
          resolveVariableValue(entry?.[name], variables),
        );
        const label = `${labelPrefix} ${name}`;
        const components = Array.isArray(value)
          ? VECTOR_COMPONENTS.slice(0, value.length)
          : [undefined];

        return (
          <div key={name} className="flex flex-col gap-1 text-[#1C1C1F]">
            <div className="truncate text-[11.5px]" title={name}>
              {name}
            </div>
            {type === 'boolean' ? (
              <input
                type="checkbox"
                aria-label={label}
                ref={(input) => {
                  if (input !== null)
                    input.indeterminate = values.some(
                      (current) => current !== values[0],
                    );
                }}
                checked={values.every((current) => current === true)}
                onChange={(event) => {
                  const checked = event.currentTarget.checked;
                  onPreview(name, undefined, checked);
                  onCommit();
                }}
                className="size-3.5"
              />
            ) : (
              <div className="flex gap-1">
                {components.map((component, index) => {
                  const numbers = values.map((current) =>
                    Array.isArray(current)
                      ? resolveVariableValue(current[index], variables)
                      : current,
                  );
                  const first = numbers[0];
                  return (
                    <ShaderNumberField
                      key={component ?? name}
                      label={
                        component === undefined
                          ? label
                          : `${label} ${component}`
                      }
                      component={component}
                      value={typeof first === 'number' ? first : undefined}
                      mixed={numbers.some((current) => current !== first)}
                      resetKey={resetKey}
                      onPreview={(next) =>
                        onPreview(
                          name,
                          component === undefined ? undefined : index,
                          next,
                        )
                      }
                      onCommit={onCommit}
                      onCancel={onCancel}
                    />
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </>
  );
}
