export {
  alignElement,
  findElementParent,
  frameAlignmentCell,
  frameAlignmentProps,
  type ElementAlignment,
  type FrameAlignmentCell,
} from './document/alignment';
export {
  addElement,
  createBlankDocument,
  createDefaultElement,
  createElementId,
  deleteElement,
  findElement,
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
  DEFAULT_SOLID_FILL_COLOR,
  addSolidFillLayer,
  hexColorAlphaPercent,
  hexColorRgb,
  isValidHexColor,
  moveFillLayer,
  normalizeHexColor,
  removeFillLayer,
  setFillLayerColor,
  setFillLayerOpacity,
  withHexColorAlpha,
  withHexColorRgb,
  type ColorFillLayer,
  type FillLayer,
} from './fill-layers';
export {
  PROPERTY_CONFIG,
  PROPERTY_GROUPS,
  getPropertyValue,
  propertiesForElement,
  propertyDefinitionById,
  type PropertyDefinition,
  type PropertyGroupDefinition,
  type PropertyGroupId,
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
  type EditorSession,
  type EditorSnapshot,
} from './session/editor-session';
