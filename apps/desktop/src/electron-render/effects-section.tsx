import type {
  DesignDocument,
  DesignElement,
  EffectV2,
} from '@design-ai/design-schema';
import type { ElementPreview } from '@design-ai/editor-core';
import {
  CircleDashed,
  Eye,
  EyeOff,
  GripVertical,
  Minus,
  Plus,
} from 'lucide-react';
import { useRef, useState } from 'react';
import {
  RowDropIndicator,
  type RowDropPosition,
} from '@/components/row-drop-indicator';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import { BlurSettings } from './blur-settings';
import {
  EFFECT_MENU_CLASS,
  EFFECT_TYPES,
  EffectTypeOptions,
  EffectTypePicker,
} from './effect-type-picker';
import { ShadowSettings, type ShadowEffect } from './shadow-settings';

const SHADOW_DEFAULTS = {
  color: '#00000040',
  offsetX: 0,
  offsetY: 4,
  blurRadius: 4,
} satisfies Omit<ShadowEffect, 'type'>;

const ROW_ACTION =
  'flex size-[15px] shrink-0 items-center justify-center text-[#9A9AA0] enabled:cursor-pointer disabled:cursor-not-allowed focus-visible:outline-1 focus-visible:outline-ring';

interface EffectsSectionProps {
  document: DesignDocument;
  element: DesignElement;
  onPreview: (previews: readonly ElementPreview[]) => void;
  onCommit: () => void;
  onCancel: () => void;
}

function isShadowType(type: EffectV2['type']): type is ShadowEffect['type'] {
  return type === 'drop_shadow' || type === 'inner_shadow';
}

function defaultEffect(type: EffectV2['type']): EffectV2 {
  return isShadowType(type)
    ? { type, ...SHADOW_DEFAULTS }
    : { type, radius: 10 };
}

function dropPosition(row: HTMLElement, clientY: number): RowDropPosition {
  const { top, height } = row.getBoundingClientRect();
  return clientY < top + height / 2 ? 'before' : 'after';
}

export function EffectsSection({
  document,
  element,
  onPreview,
  onCommit,
  onCancel,
}: EffectsSectionProps) {
  const effects = element.effect ?? [];
  const draggedRow = useRef<{ index: number; effects: readonly EffectV2[] }>(
    null,
  );
  const [dropTarget, setDropTarget] = useState<{
    index: number;
    position: RowDropPosition;
  } | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [settings, setSettings] = useState<{
    index: number;
    count: number;
  } | null>(null);
  const openIndex = settings?.count === effects.length ? settings.index : null;
  if (settings !== null && openIndex === null) {
    setSettings(null);
  }

  const previewEffects = (next: EffectV2[]) => {
    onPreview([
      {
        elementId: element.id,
        patch: { effect: next.length > 0 ? next : undefined },
      },
    ]);
  };

  const commitEffects = (next: EffectV2[]) => {
    previewEffects(next);
    onCommit();
  };

  const canChoose = (type: EffectV2['type']) =>
    isShadowType(type) || !effects.some((effect) => effect.type === type);

  const addEffect = (type: EffectV2['type']) => {
    if (!canChoose(type)) return;
    commitEffects([...effects, defaultEffect(type)]);
    setMenuOpen(false);
    setSettings({ index: effects.length, count: effects.length + 1 });
  };

  const replaceEffect = (index: number, next: EffectV2) =>
    effects.map((effect, current) => (current === index ? next : effect));

  const changeEffect = (index: number, type: EffectV2['type']) => {
    if (effects[index]?.type === type || !canChoose(type)) return;
    commitEffects(replaceEffect(index, defaultEffect(type)));
  };

  const reorderEffects = (from: number, to: number) => {
    if (from === to || to < 0 || to >= effects.length) return;
    const next = [...effects];
    const [effect] = next.splice(from, 1);
    next.splice(to, 0, effect);
    setSettings(null);
    commitEffects(next);
  };

  return (
    <section
      data-testid="effects-section"
      className="flex shrink-0 flex-col gap-2.5 border-b border-[#E9E9E9] p-3.5"
    >
      <div className="flex h-[22px] items-center justify-between">
        <span className="text-[13px] font-medium text-[#1C1C1F]">效果</span>
        <Popover open={menuOpen} onOpenChange={setMenuOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              data-testid="effects-add"
              aria-label="添加效果"
              className="flex size-[15px] cursor-pointer items-center justify-center text-[#54545A]"
            >
              <Plus size={15} aria-hidden="true" />
            </button>
          </PopoverTrigger>
          <PopoverContent
            aria-label="添加效果类型"
            align="end"
            alignOffset={6}
            onCloseAutoFocus={(event) => {
              if (openIndex !== null) event.preventDefault();
            }}
            className={EFFECT_MENU_CLASS}
          >
            <EffectTypeOptions canChoose={canChoose} onChoose={addEffect} />
          </PopoverContent>
        </Popover>
      </div>

      {effects.length > 0 ? (
        <div className="flex flex-col gap-1.5">
          {effects
            .map((effect, index) => ({ effect, index }))
            .reverse()
            .map(({ effect, index }, row) => {
              const { label, icon: Icon } = EFFECT_TYPES[effect.type];
              const shadow = 'color' in effect ? effect : undefined;
              const visible = shadow?.enabled !== false;
              const VisibilityIcon = visible ? Eye : EyeOff;
              const settingsProps = {
                document,
                label,
                restoreFocus:
                  !menuOpen && (openIndex === null || openIndex === index),
                typePicker: (
                  <EffectTypePicker
                    key={effect.type}
                    currentType={effect.type}
                    icon={shadow === undefined ? CircleDashed : Icon}
                    canChoose={canChoose}
                    onChoose={(type) => changeEffect(index, type)}
                  />
                ),
                onCommit,
                onCancel,
              };
              const rowLabel = (
                <>
                  <Icon
                    size={15}
                    className="shrink-0 text-[#54545A]"
                    aria-hidden="true"
                  />
                  <span className="truncate">{label}</span>
                </>
              );
              const rowLabelClass =
                'flex min-w-0 flex-1 items-center gap-2 text-left text-[12px] text-[#1C1C1F]';
              return (
                <div
                  key={index}
                  data-testid={`effect-row-${row}`}
                  data-effect-row=""
                  className="group/effect relative flex h-8 items-center gap-2 rounded-lg px-2 hover:bg-[#EAF1FE]"
                  onDragOver={(event) => {
                    const source = draggedRow.current;
                    if (source?.effects !== effects) return;
                    if (source.index === index) {
                      setDropTarget(null);
                      return;
                    }
                    event.preventDefault();
                    event.dataTransfer.dropEffect = 'move';
                    const position = dropPosition(
                      event.currentTarget,
                      event.clientY,
                    );
                    setDropTarget((current) =>
                      current?.index === index && current.position === position
                        ? current
                        : { index, position },
                    );
                  }}
                  onDragLeave={(event) => {
                    if (
                      event.relatedTarget instanceof Node &&
                      event.currentTarget.contains(event.relatedTarget)
                    )
                      return;
                    setDropTarget((current) =>
                      current?.index === index ? null : current,
                    );
                  }}
                  onDrop={(event) => {
                    const source = draggedRow.current;
                    if (source?.effects !== effects) return;
                    event.preventDefault();
                    event.stopPropagation();
                    draggedRow.current = null;
                    setDropTarget(null);
                    if (source.index === index) return;
                    const position = dropPosition(
                      event.currentTarget,
                      event.clientY,
                    );
                    // The rows reverse the bottom-to-top order used by the canvas.
                    const boundary = index + (position === 'before' ? 1 : 0);
                    reorderEffects(
                      source.index,
                      boundary - (source.index < boundary ? 1 : 0),
                    );
                  }}
                >
                  {dropTarget?.index === index ? (
                    <RowDropIndicator
                      position={dropTarget.position}
                      testId={`effect-drop-${dropTarget.position}`}
                    />
                  ) : null}
                  <Popover
                    open={openIndex === index}
                    onOpenChange={(open) => {
                      setSettings((current) =>
                        open
                          ? { index, count: effects.length }
                          : current?.index === index
                            ? null
                            : current,
                      );
                    }}
                  >
                    <PopoverTrigger asChild>
                      <button
                        type="button"
                        className={`${rowLabelClass} h-full cursor-pointer`}
                      >
                        {rowLabel}
                      </button>
                    </PopoverTrigger>
                    {'color' in effect ? (
                      <ShadowSettings
                        {...settingsProps}
                        shadow={effect}
                        onPreview={(changes) =>
                          previewEffects(
                            replaceEffect(index, { ...effect, ...changes }),
                          )
                        }
                      />
                    ) : (
                      <BlurSettings
                        {...settingsProps}
                        effect={effect}
                        onPreview={(radius) =>
                          previewEffects(
                            replaceEffect(index, { ...effect, radius }),
                          )
                        }
                      />
                    )}
                  </Popover>
                  <button
                    type="button"
                    aria-label={`${visible ? '隐藏' : '显示'}${label}`}
                    disabled={shadow === undefined}
                    onClick={() => {
                      if (shadow !== undefined) {
                        commitEffects(
                          replaceEffect(index, {
                            ...shadow,
                            enabled: visible ? false : undefined,
                          }),
                        );
                      }
                    }}
                    className={ROW_ACTION}
                  >
                    <VisibilityIcon size={15} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    aria-label={`删除${label}`}
                    onClick={() => {
                      setSettings(null);
                      commitEffects(
                        effects.filter((_, current) => current !== index),
                      );
                    }}
                    className={ROW_ACTION}
                  >
                    <Minus size={15} aria-hidden="true" />
                  </button>
                  {effects.length > 1 ? (
                    <button
                      type="button"
                      draggable
                      aria-label={`排序第 ${row + 1} 项效果`}
                      aria-keyshortcuts="ArrowUp ArrowDown"
                      data-testid={`effect-grip-${row}`}
                      onDragStart={(event) => {
                        draggedRow.current = { index, effects };
                        event.dataTransfer.effectAllowed = 'move';
                        event.dataTransfer.setData(
                          'application/x-design-ai-effect',
                          String(index),
                        );
                      }}
                      onDragEnd={() => {
                        draggedRow.current = null;
                        setDropTarget(null);
                      }}
                      onKeyDown={(event) => {
                        if (
                          event.key !== 'ArrowUp' &&
                          event.key !== 'ArrowDown'
                        )
                          return;
                        event.preventDefault();
                        event.stopPropagation();
                        const row =
                          event.currentTarget.closest('[data-effect-row]');
                        const up = event.key === 'ArrowUp';
                        const sibling = up
                          ? row?.previousElementSibling
                          : row?.nextElementSibling;
                        sibling
                          ?.querySelector<HTMLButtonElement>(
                            'button[draggable="true"]',
                          )
                          ?.focus();
                        reorderEffects(index, index + (up ? 1 : -1));
                      }}
                      className="absolute -left-3 flex size-3 cursor-grab items-center justify-center text-[#8A8A90] opacity-0 group-hover/effect:opacity-100 focus-visible:opacity-100 active:cursor-grabbing"
                    >
                      <GripVertical size={12} aria-hidden="true" />
                    </button>
                  ) : null}
                </div>
              );
            })}
        </div>
      ) : null}
    </section>
  );
}
