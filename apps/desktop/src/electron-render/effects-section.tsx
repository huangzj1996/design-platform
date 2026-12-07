import type {
  DesignDocument,
  DesignElement,
  EffectV2,
} from '@design-ai/design-schema';
import type { ElementPreview } from '@design-ai/editor-core';
import {
  Activity,
  Blend,
  CircleDashed,
  Copy,
  Eye,
  EyeOff,
  Minus,
  Plus,
  SquareDot,
} from 'lucide-react';
import { useState } from 'react';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import { BlurSettings } from './blur-settings';
import { ShadowSettings, type ShadowEffect } from './shadow-settings';

const EFFECT_TYPES = {
  drop_shadow: { label: '外阴影', icon: Copy },
  inner_shadow: { label: '内阴影', icon: SquareDot },
  layer_blur: { label: '图层模糊', icon: CircleDashed },
  background_blur: { label: '背景模糊', icon: Blend },
  shader: { label: '着色器', icon: Activity },
} as const;
const ADD_EFFECT_TYPES = [
  'drop_shadow',
  'inner_shadow',
  'layer_blur',
  'background_blur',
  'shader',
] as const;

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

export function EffectsSection({
  document,
  element,
  onPreview,
  onCommit,
  onCancel,
}: EffectsSectionProps) {
  const effects = element.effect ?? [];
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

  const addEffect = (type: EffectV2['type']) => {
    const effect = isShadowType(type)
      ? { type, ...SHADOW_DEFAULTS }
      : { type, radius: 10 };
    commitEffects([...effects, effect]);
    setMenuOpen(false);
    setSettings({ index: effects.length, count: effects.length + 1 });
  };

  const replaceEffect = (index: number, next: EffectV2) =>
    effects.map((effect, current) => (current === index ? next : effect));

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
            className="flex w-[148px] flex-col gap-0.5 rounded-xl border-0 bg-white p-1.5 shadow-[0_8px_24px_#0000001A] inset-ring inset-ring-[#ECECEE]"
          >
            {ADD_EFFECT_TYPES.map((type) => {
              const { label, icon: Icon } = EFFECT_TYPES[type];
              return (
                <button
                  key={type}
                  type="button"
                  disabled={type === 'shader'}
                  onClick={() => {
                    if (type !== 'shader') addEffect(type);
                  }}
                  className="flex h-[30px] items-center gap-2 rounded-md px-2 text-left text-[12px] text-[#1C1C1F] enabled:cursor-pointer disabled:cursor-not-allowed focus-visible:outline-1 focus-visible:outline-ring"
                >
                  <Icon
                    size={14}
                    className="text-[#54545A]"
                    aria-hidden="true"
                  />
                  {label}
                </button>
              );
            })}
          </PopoverContent>
        </Popover>
      </div>

      {effects.length > 0 ? (
        <div className="flex flex-col gap-1.5">
          {effects.map((effect, index) => {
            const { label, icon: Icon } = EFFECT_TYPES[effect.type];
            const shadow = 'color' in effect ? effect : undefined;
            const visible = shadow?.enabled !== false;
            const VisibilityIcon = visible ? Eye : EyeOff;
            const settingsProps = {
              document,
              label,
              restoreFocus:
                !menuOpen && (openIndex === null || openIndex === index),
              onClose: () => setSettings(null),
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
                data-testid={`effect-row-${index}`}
                className="flex h-8 items-center gap-2 rounded-lg px-2"
              >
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
                      icon={Icon}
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
              </div>
            );
          })}
        </div>
      ) : null}
    </section>
  );
}
