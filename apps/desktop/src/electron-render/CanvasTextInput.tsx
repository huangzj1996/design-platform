import { useRef, type KeyboardEvent, type Ref } from 'react';

interface CanvasTextInputProps {
  inputRef: Ref<HTMLTextAreaElement>;
  initialValue: string;
  onFinish: (value: string | null) => void;
}

/** Native multiline input keeps the caret, clipboard and IME tied to the draft. */
export function CanvasTextInput({
  inputRef,
  initialValue,
  onFinish,
}: CanvasTextInputProps) {
  const finished = useRef(false);

  function finish(value: string | null): void {
    if (!finished.current) {
      finished.current = true;
      onFinish(value);
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>): void {
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) {
      event.stopPropagation();
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      finish(null);
    } else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      event.stopPropagation();
      finish(event.currentTarget.value);
    }
  }

  return (
    <textarea
      ref={inputRef}
      aria-label="画布文字输入区"
      className="canvas-text-input"
      data-testid="canvas-text-input"
      cols={1}
      rows={1}
      defaultValue={initialValue}
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={handleKeyDown}
      onBlur={(event) => finish(event.currentTarget.value)}
    />
  );
}
