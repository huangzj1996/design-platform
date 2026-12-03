import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
} from 'react';

/** Result of parsing one keystroke into a value that may be previewed. */
export type DraftParseResult<T> =
  | { readonly status: 'valid'; readonly value: T }
  | { readonly status: 'invalid' };

interface DraftInputOptions<T> {
  /** Committed element identity; a new object discards the local draft. */
  readonly resetKey: unknown;
  /** Keep Enter for newlines and complete the draft on Ctrl+Enter. */
  readonly multiline?: boolean;
  /** Parses one input value; invalid text restores the committed preview. */
  readonly parse: (text: string) => DraftParseResult<T>;
  /** Publishes a valid, uncommitted value. */
  readonly onPreview: (value: T) => void;
  /** Commits the accumulated preview as one history step. */
  readonly onCommit: () => void;
  /** Discards the preview and restores the committed values. */
  readonly onCancel: () => void;
}

type DraftField = HTMLInputElement | HTMLTextAreaElement;

export interface DraftInput {
  /** Text being edited, or `null` while the committed value shows. */
  readonly draft: string | null;
  readonly invalid: boolean;
  readonly handleChange: (event: ChangeEvent<DraftField>) => void;
  readonly handleKeyDown: (event: KeyboardEvent<DraftField>) => void;
  readonly handleBlur: () => void;
}

/**
 * Editing session shared by the inspector's text inputs: valid keystrokes
 * preview immediately, Enter or blur commits exactly one edit, Escape restores
 * the committed value, and a new `resetKey` discards the local draft.
 */
export function useDraftInput<T>({
  resetKey,
  multiline = false,
  parse,
  onPreview,
  onCommit,
  onCancel,
}: DraftInputOptions<T>): DraftInput {
  const [draft, setDraftState] = useState<string | null>(null);
  const [invalid, setInvalidState] = useState(false);
  const draftRef = useRef<string | null>(null);
  const invalidRef = useRef(false);
  const cancelledRef = useRef(false);

  // Switching tabs or selecting an element with the same id must not carry
  // the previous element's draft into the new inspector.
  useEffect(() => {
    draftRef.current = null;
    invalidRef.current = false;
    cancelledRef.current = false;
    setDraftState(null);
    setInvalidState(false);
  }, [resetKey]);

  const setDraft = (next: string | null) => {
    draftRef.current = next;
    setDraftState(next);
  };

  const setInvalid = (next: boolean) => {
    invalidRef.current = next;
    setInvalidState(next);
  };

  const cancel = () => {
    cancelledRef.current = true;
    setDraft(null);
    setInvalid(false);
    onCancel();
  };

  const commit = () => {
    if (draftRef.current === null) {
      return;
    }
    if (invalidRef.current) {
      cancel();
      return;
    }
    onCommit();
    setDraft(null);
  };

  const handleChange = (event: ChangeEvent<DraftField>) => {
    cancelledRef.current = false;
    const text = event.target.value;
    setDraft(text);
    const parsed = parse(text);
    if (parsed.status === 'invalid') {
      setInvalid(true);
      // An invalid value restores the committed preview immediately; a later
      // valid keystroke starts a fresh preview.
      onCancel();
      return;
    }
    setInvalid(false);
    onPreview(parsed.value);
  };

  const handleKeyDown = (event: KeyboardEvent<DraftField>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Enter') {
      if (multiline && !event.ctrlKey) return;
      event.preventDefault();
      if (!invalidRef.current) {
        commit();
        event.currentTarget.blur();
      }
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      cancel();
      event.currentTarget.blur();
    }
  };

  const handleBlur = () => {
    if (cancelledRef.current) {
      cancelledRef.current = false;
      return;
    }
    commit();
  };

  return { draft, invalid, handleChange, handleKeyDown, handleBlur };
}
