import { ArrowUp, ChevronDown, MessageSquare, Square, Zap } from 'lucide-react';
import { useRef, useState } from 'react';
import type { AgentControls } from './use-agent';

export function PromptDock({
  agent,
  layers,
  blocked,
  onSent,
}: {
  agent?: AgentControls;
  layers: boolean;
  blocked?: string;
  onSent(): void;
}) {
  const composing = useRef(false);
  const [error, setError] = useState<string>();
  const { stop, current } = agent ?? {};
  const notice = agent?.error ?? (stop ? undefined : (blocked ?? error));
  const disabled = !current?.id || !!blocked || !!agent?.runningId;

  function send() {
    if (disabled || !agent || composing.current) return;
    const reason = current.draft.trim()
      ? agent.send(current.draft, onSent)
      : '请输入设计需求';
    setError(reason);
  }
  return (
    <section
      aria-label="提示词面板"
      className="flex min-h-[105px] shrink-0 flex-col justify-between rounded-2xl border border-[#ECECEE] bg-white p-2.5 shadow-[0_6px_24px_#00000012]"
    >
      {layers && current && (
        <p className="mb-1.5 flex items-center gap-1.5 text-xs text-muted-foreground">
          <MessageSquare size={12} className="shrink-0" aria-hidden />
          <span className="truncate" title={current.title}>
            {current.title}
          </span>
        </p>
      )}
      <textarea
        aria-label="设计提示词"
        value={current?.draft ?? ''}
        readOnly={!current?.id}
        onChange={(event) => {
          agent?.setDraft(event.target.value);
          setError(undefined);
        }}
        onCompositionStart={() => {
          composing.current = true;
        }}
        onCompositionEnd={() => {
          composing.current = false;
        }}
        onKeyDown={(event) => {
          if (
            event.key !== 'Enter' ||
            event.shiftKey ||
            event.nativeEvent.isComposing ||
            event.nativeEvent.keyCode === 229 ||
            composing.current
          )
            return;
          event.preventDefault();
          if (!event.repeat) send();
        }}
        placeholder="Design anything..."
        className="field-sizing-content max-h-[8lh] min-h-10 w-full resize-none overflow-y-auto overscroll-contain rounded-sm bg-transparent text-sm leading-5 text-[#1A1A1A] placeholder:text-[#6C6C72]"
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
            disabled={!stop && disabled}
            onMouseDown={(event) => event.preventDefault()}
            onClick={stop ?? send}
            aria-label={stop ? '停止' : '发送提示词'}
            className="flex size-[22px] cursor-pointer items-center justify-center rounded-full bg-[#23272F] text-white hover:bg-[#39404B] disabled:cursor-default disabled:bg-[#F1F2F4] disabled:text-[#B7B8BF]"
          >
            {stop ? (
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
