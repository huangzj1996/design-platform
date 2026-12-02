import {
  useContext,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
} from 'react';
import { PropertyDraftContext } from './property-drafts';

/** Rounds floating-point display artifacts such as 0.8 * 100. */
function displayNumber(value: number): string {
  return String(Number(value.toFixed(10)));
}

export interface NumberDraftOptions {
  label: string;
  testId: string;
  /** `undefined` displays an empty input, used for mixed values. */
  value: number | undefined;
  min?: number;
  max?: number;
  step?: number | 'any';
  integer?: boolean;
  disabled?: boolean;
  /** Shown while the selected elements hold different values. */
  placeholder?: string;
  /** Resets the local draft whenever this identity changes. */
  observedKey: unknown;
  /** Resets the draft after a committed edit, such as Ctrl+S or undo. */
  committedKey: unknown;
  onPreviewValue: (value: number | undefined) => void;
  onCommit: () => void;
  onCancel: () => void;
}

/**
 * Numeric editor shared by the config-driven controls. Valid keystrokes
 * preview immediately, Enter or blur commits exactly one edit, and Escape
 * restores the committed value.
 */
export function useNumberDraft({
  label,
  testId,
  value,
  min,
  max,
  step,
  integer = false,
  disabled = false,
  placeholder,
  observedKey,
  committedKey,
  onPreviewValue,
  onCommit,
  onCancel,
}: NumberDraftOptions) {
  const [draft, setDraftState] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);
  const draftRef = useRef<string | null>(null);
  const invalidRef = useRef(false);
  const cancelledRef = useRef(false);
  const draftRegistry = useContext(PropertyDraftContext);

  // Switching tabs or selecting different elements must not carry the
  // previous selection's draft into the new inspector. Cleanup also stops an
  // unmounted input from protecting its invalid draft from a save.
  useEffect(() => {
    draftRef.current = null;
    invalidRef.current = false;
    cancelledRef.current = false;
    setDraftState(null);
    setInvalid(false);
    return () => {
      draftRegistry?.clear(testId);
    };
  }, [draftRegistry, observedKey, committedKey, testId]);

  const setDraft = (next: string | null) => {
    draftRef.current = next;
    setDraftState(next);
  };

  const setInvalidValue = (next: boolean) => {
    invalidRef.current = next;
    setInvalid(next);
    if (next) {
      draftRegistry?.markInvalid(testId, label);
    } else {
      draftRegistry?.clear(testId);
    }
  };

  const promptInvalid = () => {
    draftRegistry?.promptInvalid(label);
  };

  const preview = (text: string) => {
    if (text === '') {
      setInvalidValue(false);
      onPreviewValue(undefined);
      return true;
    }
    const parsed = Number(text);
    if (
      !Number.isFinite(parsed) ||
      (integer && !Number.isInteger(parsed)) ||
      (min !== undefined && parsed < min) ||
      (max !== undefined && parsed > max)
    ) {
      setInvalidValue(true);
      // An invalid value restores the committed preview immediately; a later
      // valid keystroke starts a fresh preview.
      onCancel();
      return false;
    }
    setInvalidValue(false);
    onPreviewValue(parsed);
    return true;
  };

  const cancel = () => {
    cancelledRef.current = true;
    setDraft(null);
    setInvalidValue(false);
    onCancel();
  };

  const commit = () => {
    if (draftRef.current === null) {
      return;
    }
    if (invalidRef.current) {
      // Leaving an invalid draft restores the committed value, then tells the
      // user why the edit was discarded.
      cancel();
      promptInvalid();
      return;
    }
    onCommit();
    setDraft(null);
  };

  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    const text = event.target.value;
    setDraft(text);
    preview(text);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      if (invalidRef.current) {
        promptInvalid();
        return;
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
  };

  const handleBlur = () => {
    if (cancelledRef.current) {
      cancelledRef.current = false;
      return;
    }
    commit();
  };

  return {
    invalid,
    inputProps: {
      type: 'number',
      'aria-label': label,
      'aria-invalid': invalid || undefined,
      'data-testid': testId,
      min,
      max,
      step,
      disabled,
      value: draft ?? (value === undefined ? '' : displayNumber(value)),
      placeholder,
      onChange: handleChange,
      onKeyDown: handleKeyDown,
      onBlur: handleBlur,
    },
  };
}
