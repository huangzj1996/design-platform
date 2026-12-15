import { ArrowUp, ChevronDown, Square, Zap } from 'lucide-react';
import { useState } from 'react';

export function PromptDock({
  onStop,
  blocked,
  onSend,
}: {
  onStop?: () => void;
  blocked?: string;
  onSend?: (requirement: string) => string | undefined;
}) {
  const [requirement, setRequirement] = useState('');
  const [error, setError] = useState<string>();
  const notice = onStop ? undefined : (blocked ?? error);
  return (
    <section
      aria-label="提示词面板"
      className="flex min-h-[105px] shrink-0 flex-col justify-between rounded-2xl border border-[#ECECEE] bg-white p-2.5 shadow-[0_6px_24px_#00000012]"
    >
      <textarea
        aria-label="设计提示词"
        value={requirement}
        onChange={(event) => {
          setRequirement(event.target.value);
          setError(undefined);
        }}
        placeholder="Design anything..."
        className="min-h-9 w-full flex-1 resize-none rounded-sm bg-transparent text-sm text-[#1A1A1A] placeholder:text-[#6C6C72]"
      />
      <div className="mt-2 flex h-6 shrink-0 items-center justify-between">
        <button
          type="button"
          disabled
          aria-label="加速 6 倍"
          className="inline-flex items-center gap-1 text-sm font-medium text-[#FF8B1F]"
        >
          <Zap size={14} strokeWidth={1.5} aria-hidden="true" />
          6x
        </button>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled
            aria-label="使用本地 Codex 配置"
            className="inline-flex items-center gap-1.5 text-xs font-light text-[#5E5F67]"
          >
            本地 Codex
            <ChevronDown size={14} aria-hidden="true" />
          </button>
          <button
            type="button"
            disabled={!onStop && (!!blocked || !onSend)}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              if (onStop) return onStop();
              const message = onSend?.(requirement);
              setError(message);
              if (!message) setRequirement('');
            }}
            aria-label={onStop ? '停止' : '发送提示词'}
            className="flex size-[22px] items-center justify-center rounded-full bg-[#23272F] text-white disabled:bg-[#F1F2F4] disabled:text-[#B7B8BF]"
          >
            {onStop ? (
              <Square size={10} className="fill-current" aria-hidden="true" />
            ) : (
              <ArrowUp size={14} aria-hidden="true" />
            )}
          </button>
        </div>
      </div>
      {notice ? (
        <p role="alert" className="mt-2 text-xs leading-relaxed text-red-600">
          {notice}
        </p>
      ) : null}
    </section>
  );
}
