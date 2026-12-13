import {
  findLayoutNode,
  layoutAllDesignElements,
  type DesignDocument,
  type DesignElement,
  type DesignLayout,
} from '@design-ai/design-schema';
import {
  LAYER_EXPORT_FORMATS,
  LAYER_EXPORT_SCALES,
  PROPERTY_GROUPS,
  findElement,
  findElementParent,
  isLayerExportFormat,
  type ElementAlignment,
  type ElementPatch,
  type ElementPreview,
  type ElementTransform,
} from '@design-ai/editor-core';
import {
  AlignHorizontalJustifyCenter,
  AlignHorizontalJustifyEnd,
  AlignHorizontalJustifyStart,
  AlignVerticalJustifyCenter,
  AlignVerticalJustifyEnd,
  AlignVerticalJustifyStart,
  ChevronDown,
  Circle,
  DiamondPlus,
  Download,
  Frame,
  Layers,
  PanelRightClose,
  PanelRightOpen,
  Sparkles,
  Square,
  Triangle,
  Type,
  type LucideIcon,
} from 'lucide-react';
import { lazy, Suspense, useId } from 'react';
import { ControlTooltip } from '@/components/control-tooltip';
import { Button } from '@/components/ui/button';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible';
import { cn } from '@/lib/utils';
import type { SaveLayerExportInput } from '../electron-preload/contract';
import { EffectsSection } from './effects-section';
import { selectionLabel } from './element-labels';
import type { FillAssetControlProps } from './fill-control';
import { InspectorSelect } from './inspector-select';
import { SECTION_CLASS, TITLE_CLASS } from './inspector-styles';
import { ScrollArea } from './ScrollArea';
import { PropertyFields } from './property-fields';

const IconSection = lazy(() => import('./icon-section'));

interface InspectorFieldsProps extends FillAssetControlProps {
  document: DesignDocument;
  layout: DesignLayout;
  previewDocument: DesignDocument | null;
  /** Selected elements in selection order. */
  elements: readonly DesignElement[];
  layerExport: LayerExportControls;
  onUpdate: (patch: ElementPatch) => void;
  /** Publishes uncommitted property previews to the canvas. */
  onPreviewProperties: (previews: readonly ElementPreview[]) => void;
  /** Commits the accumulated property preview as one history step. */
  onCommitProperty: () => void;
  /** Discards the property preview. */
  onCancelProperty: () => void;
  onAlign: (alignment: ElementAlignment) => void;
  onTransform: (operation: ElementTransform) => void;
}

interface PropertiesPanelProps extends InspectorFieldsProps {
  writeLocked?: boolean;
  expanded: boolean;
  onToggle: () => void;
}

type LayerExportOptions = Pick<SaveLayerExportInput, 'format' | 'scale'>;

export interface LayerExportControls {
  options: LayerExportOptions;
  disabled: boolean;
  exporting: boolean;
  onOptionsChange: (options: LayerExportOptions) => void;
  onExport: () => void;
}

const ALIGNMENT_GROUPS: ReadonlyArray<{
  label: string;
  buttons: ReadonlyArray<{
    alignment: ElementAlignment;
    label: string;
    icon: LucideIcon;
  }>;
}> = [
  {
    label: '水平对齐',
    buttons: [
      { alignment: 'left', label: '左对齐', icon: AlignHorizontalJustifyStart },
      {
        alignment: 'center',
        label: '水平居中',
        icon: AlignHorizontalJustifyCenter,
      },
      { alignment: 'right', label: '右对齐', icon: AlignHorizontalJustifyEnd },
    ],
  },
  {
    label: '垂直对齐',
    buttons: [
      { alignment: 'top', label: '顶部对齐', icon: AlignVerticalJustifyStart },
      {
        alignment: 'middle',
        label: '垂直居中',
        icon: AlignVerticalJustifyCenter,
      },
      { alignment: 'bottom', label: '底部对齐', icon: AlignVerticalJustifyEnd },
    ],
  },
];

function ElementTypeIcon({ element }: { element: DesignElement }) {
  const props = { size: 14, strokeWidth: 2 } as const;
  switch (element.type) {
    case 'frame':
      return <Frame {...props} />;
    case 'rectangle':
      return <Square {...props} />;
    case 'ellipse':
      return <Circle {...props} />;
    case 'polygon':
      return <Triangle {...props} />;
    case 'text':
      return <Type {...props} />;
    case 'icon':
      return <Sparkles {...props} />;
  }
}

function AlignmentSection({
  enabled,
  onAlign,
}: {
  enabled: boolean;
  onAlign: (alignment: ElementAlignment) => void;
}) {
  return (
    <section
      data-testid="alignment-section"
      className={cn(SECTION_CLASS, 'gap-2.5 p-3.5')}
    >
      <div className="flex h-[22px] items-center text-[13px] font-medium text-[#1C1C1F]">
        对齐
      </div>
      <div className="grid grid-cols-2 gap-3">
        {ALIGNMENT_GROUPS.map(({ label, buttons }) => (
          <div
            key={label}
            role="group"
            aria-label={label}
            className="grid h-[30px] grid-cols-3 gap-0.5 rounded-[7px] bg-[#F1F1F2] p-[3px]"
          >
            {buttons.map(({ alignment, label: buttonLabel, icon: Icon }) => (
              <ControlTooltip content={buttonLabel} key={alignment}>
                <button
                  type="button"
                  data-testid={`align-${alignment}`}
                  aria-label={buttonLabel}
                  disabled={!enabled}
                  onClick={() => onAlign(alignment)}
                  className="flex min-w-0 cursor-pointer items-center justify-center rounded-md text-[#54545A] enabled:hover:bg-[#E4E4E7] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Icon size={15} aria-hidden="true" />
                </button>
              </ControlTooltip>
            ))}
          </div>
        ))}
      </div>
    </section>
  );
}

function ExportSection({
  options,
  disabled,
  exporting,
  onOptionsChange,
  onExport,
}: LayerExportControls) {
  return (
    <section
      data-testid="export-section"
      className={SECTION_CLASS}
      aria-busy={exporting}
    >
      <div className="flex h-[18px] items-center">
        <span className={TITLE_CLASS}>导出</span>
      </div>
      <div className="flex gap-2">
        <InspectorSelect
          label="导出倍率"
          testId="export-scale"
          value={String(options.scale)}
          onChange={(value) => {
            const scale = LAYER_EXPORT_SCALES.find(
              (option) => String(option) === value,
            );
            if (scale !== undefined) onOptionsChange({ ...options, scale });
          }}
          disabled={disabled}
          className="flex-1"
        >
          {LAYER_EXPORT_SCALES.map((scale) => (
            <option key={scale} value={scale}>
              {scale}×
            </option>
          ))}
        </InspectorSelect>
        <InspectorSelect
          label="导出格式"
          testId="export-format"
          value={options.format}
          onChange={(value) => {
            if (isLayerExportFormat(value))
              onOptionsChange({ ...options, format: value });
          }}
          disabled={disabled}
          className="flex-1"
        >
          {Object.entries(LAYER_EXPORT_FORMATS).map(([format, { name }]) => (
            <option key={format} value={format}>
              {name}
            </option>
          ))}
        </InspectorSelect>
      </div>
      <Button
        type="button"
        size="sm"
        data-testid="export-layer"
        disabled={disabled}
        onMouseDown={(event) => {
          // An invalid draft is reverted on blur. Let export validate it first.
          if (
            event.button === 0 &&
            event.currentTarget.ownerDocument.activeElement?.matches(
              '[aria-invalid="true"]',
            )
          ) {
            event.preventDefault();
          }
        }}
        onClick={onExport}
        className="w-full rounded-lg enabled:cursor-pointer"
      >
        <Download aria-hidden="true" data-icon="inline-start" />
        {exporting ? '正在导出…' : '导出图层'}
      </Button>
    </section>
  );
}

function ContextSection({
  element,
  previewDocument,
  onPreviewProperties,
  onCommitProperty,
  onCancelProperty,
}: Pick<
  InspectorFieldsProps,
  | 'previewDocument'
  | 'onPreviewProperties'
  | 'onCommitProperty'
  | 'onCancelProperty'
> & {
  element: DesignElement;
}) {
  const previewElement =
    previewDocument === null
      ? element
      : findElement(previewDocument, element.id);

  return (
    <Collapsible
      className="border-b border-border"
      onOpenChange={(open) => {
        if (!open) onCommitProperty();
      }}
    >
      <CollapsibleTrigger
        data-testid="context-row"
        className="group flex h-11 w-full cursor-pointer items-center justify-between px-3.5 text-xs font-medium text-foreground"
      >
        <span>Context</span>
        <ChevronDown
          size={14}
          aria-hidden="true"
          className="group-data-[state=open]:rotate-180"
        />
      </CollapsibleTrigger>
      <CollapsibleContent className="px-3.5 pb-3">
        <textarea
          key={element.id}
          aria-label="Context"
          className="block min-h-20 w-full resize-y rounded-md border border-input bg-background px-2 py-1.5 text-xs text-foreground focus-visible:outline-ring"
          value={previewElement?.context ?? ''}
          onChange={(event) => {
            onPreviewProperties([
              {
                elementId: element.id,
                patch: { context: event.currentTarget.value || undefined },
              },
            ]);
          }}
          onBlur={onCommitProperty}
          onKeyDown={(event) => {
            if (event.key !== 'Escape' || event.nativeEvent.isComposing) return;
            event.preventDefault();
            event.stopPropagation();
            onCancelProperty();
            event.currentTarget.blur();
          }}
        />
      </CollapsibleContent>
    </Collapsible>
  );
}

function InspectorFields({
  document,
  layout,
  previewDocument,
  elements,
  layerExport,
  onUpdate,
  onPreviewProperties,
  onCommitProperty,
  onCancelProperty,
  onAlign,
  onTransform,
  imageErrors,
  shaderErrors,
  onRetryImage,
  onRetryShader,
  onChooseImage,
}: InspectorFieldsProps) {
  let authoredLayout: typeof layout | undefined;
  const propertyElements = elements.map((element) => {
    const layoutNode =
      findLayoutNode(layout, element.id) ??
      findLayoutNode(
        (authoredLayout ??= layoutAllDesignElements(document)),
        element.id,
      );
    const parentFrame = findElementParent(document, element.id);
    return {
      element,
      parent: parentFrame,
      computed:
        parentFrame !== null && (parentFrame.layout ?? 'horizontal') !== 'none',
      layoutX: layoutNode?.box.x ?? 0,
      layoutY: layoutNode?.box.y ?? 0,
      resolvedWidth: layoutNode?.box.width,
      resolvedHeight: layoutNode?.box.height,
    };
  });
  const element = elements.length === 1 ? elements[0] : undefined;
  const parentFrame =
    element === undefined ? null : findElementParent(document, element.id);
  const canAlign =
    parentFrame !== null && (parentFrame.layout ?? 'horizontal') === 'none';
  // Every selected element feeds the same configured property transaction.
  const propertyFieldsProps = {
    document,
    elements: propertyElements,
    onPreview: onPreviewProperties,
    onCommit: onCommitProperty,
    onCancel: onCancelProperty,
    onTransform,
    imageErrors,
    shaderErrors,
    onRetryImage,
    onRetryShader,
    onChooseImage,
  };

  return (
    <>
      <button
        type="button"
        data-testid="create-component"
        disabled
        className="flex h-10 w-full shrink-0 cursor-not-allowed items-start gap-1.5 border-b border-[#E8E8E8] px-3.5 pt-2 text-[12px] font-medium text-[#171717]"
      >
        <DiamondPlus size={15} strokeWidth={2} />
        创建组件
      </button>

      {element === undefined ? null : (
        <ContextSection
          element={element}
          previewDocument={previewDocument}
          onPreviewProperties={onPreviewProperties}
          onCommitProperty={onCommitProperty}
          onCancelProperty={onCancelProperty}
        />
      )}

      {element === undefined ? (
        <>
          {PROPERTY_GROUPS.map((group) => (
            <PropertyFields
              key={group.id}
              {...propertyFieldsProps}
              groupId={group.id}
            />
          ))}
        </>
      ) : (
        <>
          <AlignmentSection enabled={canAlign} onAlign={onAlign} />

          {PROPERTY_GROUPS.map((group) => (
            <PropertyFields
              key={group.id}
              {...propertyFieldsProps}
              groupId={group.id}
            />
          ))}

          {element.type === 'icon' ? (
            <Suspense fallback={null}>
              <IconSection
                element={element}
                variables={document.variables}
                onUpdate={onUpdate}
              />
            </Suspense>
          ) : null}

          <EffectsSection
            key={`effects-${element.id}`}
            document={document}
            element={element}
            onPreview={onPreviewProperties}
            onCommit={onCommitProperty}
            onCancel={onCancelProperty}
          />
          <ExportSection
            {...layerExport}
            disabled={
              layerExport.disabled ||
              findLayoutNode(layout, element.id) === undefined
            }
          />
        </>
      )}
    </>
  );
}

export function PropertiesPanel({
  writeLocked,
  expanded,
  onToggle,
  ...fields
}: PropertiesPanelProps) {
  const contentId = useId();
  const { elements } = fields;
  const single = elements.length === 1 ? elements[0] : undefined;
  const label = selectionLabel(elements);
  const toggleLabel = expanded ? '折叠属性面板' : '展开属性面板';
  const ToggleIcon = expanded ? PanelRightClose : PanelRightOpen;

  return (
    <aside
      aria-label="属性面板"
      className={`pointer-events-auto absolute top-1 right-2 z-20 flex w-[var(--inspector-width)] flex-col overflow-hidden rounded-lg border border-[#ECEDEF] ${expanded ? 'bottom-2 bg-white shadow-[0_4px_18px_#00000014]' : 'bg-[#FAFAFA]'}`}
      data-testid="property-panel"
    >
      <div className="flex shrink-0 items-center justify-between gap-2 py-2 pr-2 pl-3.5">
        <div className="flex min-w-0 items-center gap-1.5 text-[#111111] [&>svg]:shrink-0">
          {single === undefined ? (
            <Layers size={14} strokeWidth={2} aria-hidden="true" />
          ) : (
            <ElementTypeIcon element={single} />
          )}
          <ControlTooltip content={label}>
            <span
              data-testid="inspector-label"
              tabIndex={0}
              className="truncate text-[13px] font-semibold"
            >
              {label}
            </span>
          </ControlTooltip>
        </div>
        <ControlTooltip content={toggleLabel}>
          <button
            type="button"
            data-testid="inspector-toggle"
            aria-label={toggleLabel}
            aria-expanded={expanded}
            aria-controls={expanded ? contentId : undefined}
            onClick={onToggle}
            className="flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-[#6B7280] transition-colors hover:bg-[#ECEDEF]"
          >
            <ToggleIcon size={18} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </ControlTooltip>
      </div>
      {expanded ? (
        <ScrollArea id={contentId} label="属性内容">
          <fieldset disabled={writeLocked} className="min-w-0">
            <InspectorFields {...fields} />
          </fieldset>
        </ScrollArea>
      ) : null}
    </aside>
  );
}
