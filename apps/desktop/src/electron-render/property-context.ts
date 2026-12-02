import {
  resolveVariableValue,
  type DesignElement,
  type DesignVariables,
} from '@design-ai/design-schema';
import type { ElementPatch, ElementPreview } from '@design-ai/editor-core';

export type FrameElement = Extract<DesignElement, { type: 'frame' }>;

/** One selected element plus the layout facts its controls need. */
export interface PropertyElementContext {
  readonly element: DesignElement;
  /** Direct frame parent, or `null` for a root element. */
  readonly parent: FrameElement | null;
  /** Whether the parent auto layout computes this element's x and y. */
  readonly computed: boolean;
  readonly layoutX: number;
  readonly layoutY: number;
  readonly resolvedWidth: number | undefined;
  readonly resolvedHeight: number | undefined;
}

export interface PropertyRuleContext extends PropertyElementContext {
  readonly variables: Readonly<DesignVariables>;
}

/** Identity of the current selection, used to reset per-selection drafts. */
export function selectionKeyOf(
  contexts: readonly PropertyElementContext[],
): string {
  return contexts.map(({ element }) => element.id).join('\n');
}

/** One preview per selected element, built from the element's own state. */
export function previewsFor<T extends PropertyElementContext>(
  contexts: readonly T[],
  patchFor: (context: T) => ElementPatch,
): ElementPreview[] {
  return contexts.map((context) => ({
    elementId: context.element.id,
    patch: patchFor(context),
  }));
}

export function resolvedNumber(
  value: unknown,
  variables: Readonly<DesignVariables>,
): number | undefined {
  const resolved = resolveVariableValue(value, variables);
  return typeof resolved === 'number' ? resolved : undefined;
}

/** Rounds a resolved layout metric for a fixed text dimension declaration. */
export function roundDimension(value: number | undefined): number {
  return Math.round((value ?? 0) * 100) / 100;
}
