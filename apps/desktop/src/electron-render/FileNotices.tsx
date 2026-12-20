import type { Diagnostic } from '@design-ai/design-schema';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { fileErrorSummary } from './file-error-summary';

export function DiagnosticList({ diagnostics }: { diagnostics: Diagnostic[] }) {
  return (
    <ul>
      {diagnostics.map((diagnostic, index) => (
        <li key={`${diagnostic.code}-${diagnostic.path}-${index}`}>
          <code className="diagnostic-code">{diagnostic.code}</code>
          <code className="diagnostic-path">{diagnostic.path}</code>
          <span className="diagnostic-message">{diagnostic.message}</span>
        </li>
      ))}
    </ul>
  );
}

function FileErrorDetails({ errors }: { errors: Diagnostic[] }) {
  return (
    <details className="mt-1">
      <summary className="cursor-pointer">查看详情</summary>
      <div className="mt-1 max-h-[30vh] select-text overflow-auto text-xs [&_li]:flex [&_li]:flex-wrap [&_li]:gap-x-2">
        <DiagnosticList diagnostics={errors} />
      </div>
    </details>
  );
}

export function SaveErrorNotice({
  errors,
  closing,
  onRetry,
  onCancel,
  onDiscard,
}: {
  errors: Diagnostic[];
  closing: boolean;
  onRetry: () => void;
  onCancel: () => void;
  onDiscard: () => void;
}) {
  const [target, setTarget] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    const id = toast.error(<div ref={setTarget} />, {
      position: 'bottom-center',
      duration: Infinity,
      closeButton: false,
      dismissible: false,
      // Keep the bottom row of zoom and selection controls accessible.
      style: { height: 'auto', marginBottom: 40 },
    });
    return () => {
      toast.dismiss(id);
    };
  }, []);

  // Keep the controls owned by the active editor. They disappear immediately
  // when it changes, even while Sonner is animating the old toast out.
  if (!target) return null;
  return createPortal(
    <section data-testid="save-error" role="alert">
      <h2>保存失败</h2>
      <p className="mt-1 font-normal">{fileErrorSummary(errors[0])}</p>
      <p className="font-normal">修改仍在编辑器中，上次保存的文件未变。</p>
      <FileErrorDetails errors={errors} />
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button type="button" size="xs" onClick={onRetry}>
          重试保存
        </Button>
        {closing ? (
          <>
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={onCancel}
            >
              取消关闭
            </Button>
            <Button type="button" size="xs" variant="ghost" onClick={onDiscard}>
              放弃修改并关闭
            </Button>
          </>
        ) : null}
      </div>
    </section>,
    target,
  );
}

export function HomeErrorNotice({
  title,
  errors,
}: {
  title: string;
  errors: Diagnostic[];
}) {
  useEffect(() => {
    if (!errors.length) return;
    const id = toast.error(title, {
      description: (
        <>
          {fileErrorSummary(errors[0])}
          <FileErrorDetails errors={errors} />
        </>
      ),
      // The details can expand after Sonner has measured the toast.
      style: { height: 'auto' },
    });
    return () => {
      toast.dismiss(id);
    };
  }, [errors, title]);
  return null;
}
