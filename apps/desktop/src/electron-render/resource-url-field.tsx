import { useEffect, useRef, useState } from 'react';

export interface ResourceUrlFieldProps {
  label: string;
  testId: string;
  /** Stored reference; empty while the layer is still a draft. */
  url: string;
  /** Whether the selected elements hold different references. */
  mixed?: boolean;
  /** Committed element identity; a new object discards the local draft. */
  resetKey: unknown;
  onPreview: (url: string) => void;
  onCommit: () => void;
  /** Clears the local draft and the session preview. */
  onCancel: () => void;
  /** Drops the session preview but keeps the uncommitted resource draft. */
  onEmpty: () => void;
  /** Placeholder shown while the resource reference is empty. */
  placeholder?: string;
  error?: string;
  onRetry?: () => void;
}

/**
 * Local asset reference editor shared by image and shader layers. A non-empty
 * reference previews as it is typed and commits on Enter or blur; an empty
 * field keeps the layer as a draft without writing it to the design.
 */
export function ResourceUrlField({
  label,
  testId,
  url,
  mixed = false,
  resetKey,
  onPreview,
  onCommit,
  onCancel,
  onEmpty,
  placeholder,
  error,
  onRetry,
}: ResourceUrlFieldProps) {
  const [draft, setDraftState] = useState<string | null>(null);
  const draftRef = useRef<string | null>(null);
  const cancelledRef = useRef(false);

  useEffect(() => {
    draftRef.current = null;
    cancelledRef.current = false;
    setDraftState(null);
  }, [resetKey]);

  const setDraft = (next: string | null) => {
    draftRef.current = next;
    setDraftState(next);
  };

  const preview = (text: string) => {
    cancelledRef.current = false;
    setDraft(text);
    const trimmed = text.trim();
    if (trimmed === '') {
      onEmpty();
    } else {
      onPreview(trimmed);
    }
  };

  const commit = () => {
    if (draftRef.current === null) {
      return;
    }
    const trimmed = draftRef.current.trim();
    // Without a resource the layer stays an uncommitted draft.
    if (trimmed === '') {
      onEmpty();
      return;
    }
    onPreview(trimmed);
    onCommit();
    setDraft(null);
  };

  const cancel = () => {
    cancelledRef.current = true;
    setDraft(null);
    onCancel();
  };

  const description = error && onRetry ? `${error}（按 Enter 重试）` : error;
  return (
    <input
      type="text"
      aria-label={label}
      aria-invalid={error === undefined ? undefined : true}
      aria-description={description}
      title={description}
      data-testid={testId}
      value={draft ?? (mixed ? '' : url)}
      placeholder={mixed ? '混合' : placeholder}
      spellCheck={false}
      onChange={(event) => preview(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          if (draftRef.current === null && error !== undefined) {
            onRetry?.();
          }
          commit();
          event.currentTarget.blur();
          return;
        }
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          cancel();
          event.currentTarget.blur();
        }
      }}
      onBlur={() => {
        if (cancelledRef.current) {
          cancelledRef.current = false;
          return;
        }
        commit();
      }}
      className="h-8 min-w-0 flex-1 rounded-lg bg-[#F4F4F5] px-2.5 text-[11.5px] text-[#1C1C1F] placeholder:text-[#A5A5AB]"
    />
  );
}
