export {
  alignElement,
  findElementParent,
  frameAlignmentCell,
  frameAlignmentProps,
  type ElementAlignment,
  type FrameAlignmentCell,
} from './document/alignment';
export {
  DEFAULT_STROKE_COLOR,
  addElement,
  createBlankDocument,
  createDefaultElement,
  createElementId,
  deleteElement,
  findElement,
  mergeElementPatches,
  updateElement,
  type ElementPatch,
} from './document/edit';
export {
  applyCanvasPlacement,
  autoLayoutInsertion,
  containsElement,
  declarationPosition,
  dragMoveTarget,
  isContainerElement,
  isFreeLayoutContainer,
  moveElement,
  moveElementTo,
  placeElement,
  resolveCanvasPlacement,
  resolveDropTarget,
  type AutoLayoutChildBox,
  type AutoLayoutDirection,
  type AutoLayoutInsertion,
  type CanvasPlacement,
  type DropTarget,
  type ElementPlacement,
  type ElementPosition,
} from './document/move';
export {
  PencilDiagnosticCodes,
  type PencilDiagnosticCode,
} from './pencil/diagnostics';
export {
  PROPERTY_CONFIG,
  PROPERTY_GROUPS,
  commonPropertiesForElements,
  createPropertyPatch,
  getPropertyValue,
  propertiesForElement,
  propertyDefinitionById,
  propertyPatch,
  resolvePropertyPath,
  type PropertyDefinition,
  type PropertyGroupDefinition,
  type PropertyGroupId,
  type PropertyPath,
  type PropertyUnit,
  type PropertyValueKind,
} from './properties';
export {
  importPencilDocument,
  type PencilImportFailure,
  type PencilImportResult,
  type PencilImportSuccess,
} from './pencil/import-document';
export { stripJsonComments } from './pencil/json-comments';
export {
  createEditorSession,
  EDIT_HISTORY_LIMIT,
  type EditorCommand,
  type EditorCommandResult,
  type EditorSelectors,
  type ElementPreview,
  type EditorSession,
  type EditorSnapshot,
} from './session/editor-session';
