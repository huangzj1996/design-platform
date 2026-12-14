import type { DesignLayout as Layout, LayoutNode as Node } from './layout';
import type { DesignElement } from './validation';

export * from './diagnostics';
export { isHexColor, isOneOf, isPlainObject } from './fields';
export {
  frameAlignItems,
  frameJustifyContent,
  frameLayouts,
  frameStretchAxis,
} from './layout-values';
export {
  findLayoutNode,
  layoutIssueToDiagnostic,
  measureText,
  type ElementSize,
  type LayoutBox,
  type LayoutIssue,
  type TextMeasurement,
  type TextMeasurementStyle,
} from './layout';
export {
  exportVisibleDesignDocument,
  layoutAllDesignElements,
  layoutDesignDocumentV2 as layoutDesignDocument,
  layoutDesignDocumentV2,
  rememberDeletionLayout,
  rememberVisibilityLayout,
  resolveVisibilityLayout,
} from './layout-v2';
export * from './path';
export type {
  DesignVariable,
  DesignVariables,
  VariableType,
  VariableValue,
} from './types';
export {
  DESIGN_DOCUMENT_VERSION,
  MAX_POLYGON_SIDES,
  MIN_POLYGON_SIDES,
  describeDesignElement,
  describeDesignDocument,
  designJsonSchema,
  elementInputStructure,
  describeElementProperties,
  parseDesignDocument,
  validateDesignDocument,
  type DesignDocument,
  type DesignElement,
  type ValidationResult,
} from './validation';
export {
  isVariableName,
  resolveVariableValue,
  unescapeVariableReference,
  variableReferenceName,
} from './variables';
export * from './v2';

export type ElementType = DesignElement['type'];
export type DesignLayout<Element = DesignElement> = Layout<Element>;
export type LayoutNode<Element = DesignElement> = Node<Element>;
