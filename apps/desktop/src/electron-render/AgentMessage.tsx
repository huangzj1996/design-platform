import { Check, Copy } from 'lucide-react';
import { memo, useState } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export const AgentMessage = memo(function AgentMessage({
  text,
  user = false,
}: {
  text: string;
  user?: boolean;
}) {
  const [feedback, setFeedback] = useState<'copied' | 'failed'>();
  const label = user ? '复制需求' : '复制回复';
  return (
    <div
      className={cn(
        'group relative flex min-w-0 items-start gap-1',
        user && 'flex-row-reverse',
      )}
      onMouseLeave={() => setFeedback(undefined)}
      onBlur={() => setFeedback(undefined)}
    >
      {user ? (
        <p className="min-w-0 rounded-xl bg-[#23272F] px-3 py-1.5 whitespace-pre-wrap text-white">
          {text}
        </p>
      ) : (
        <div className="min-w-0 flex-1 space-y-1.5 [&_:is(h1,h2,h3,h4,h5,h6)]:text-[13px] [&_:is(h1,h2,h3,h4,h5,h6)]:font-semibold [&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_code]:text-[11px] [&_ol]:list-decimal [&_ol]:pl-4 [&_pre]:overflow-auto [&_pre]:rounded-md [&_pre]:bg-muted [&_pre]:p-2 [&_pre_code]:p-0 [&_table]:w-full [&_table]:text-left [&_td]:border [&_td]:border-input [&_td]:px-1.5 [&_th]:border [&_th]:border-input [&_th]:bg-muted [&_th]:px-1.5 [&_ul]:list-disc [&_ul]:pl-4">
          <Markdown
            skipHtml
            remarkPlugins={[remarkGfm]}
            components={{
              a: ({ children }) => <span>{children}</span>,
              img: ({ alt }) => <span>{alt}</span>,
              table: ({ children }) => (
                <div className="overflow-x-auto">
                  <table>{children}</table>
                </div>
              ),
            }}
          >
            {text}
          </Markdown>
        </div>
      )}
      <Button
        type="button"
        aria-label={label}
        title={label}
        size="icon-xs"
        variant="ghost"
        className="cursor-pointer text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(text);
            setFeedback('copied');
          } catch {
            setFeedback('failed');
          }
        }}
      >
        {feedback === 'copied' ? (
          <Check className="size-3.5" />
        ) : (
          <Copy className="size-3.5" />
        )}
      </Button>
      {feedback === 'failed' && (
        <span
          role="alert"
          className="absolute bottom-full rounded-md bg-destructive px-2 py-1 text-white"
        >
          复制失败，请手动复制
        </span>
      )}
    </div>
  );
});
