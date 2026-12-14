import type { MeasureLayout, RenderScreenshot } from '@design-ai/mcp-server';

export const RENDER_REQUEST = 'design-ai:render';

export interface RenderHandlers {
  screenshot: RenderScreenshot;
  layout: MeasureLayout;
}

export type RenderCommand = keyof RenderHandlers;
export type RenderInput<C extends RenderCommand> = Parameters<
  RenderHandlers[C]
>[0];
export type RenderResult<C extends RenderCommand> = Awaited<
  ReturnType<RenderHandlers[C]>
>;
export type RenderRequest = {
  [C in RenderCommand]: {
    requestId: string;
    command: C;
    payload: RenderInput<C>;
  };
}[RenderCommand];

export type RenderResponse<C extends RenderCommand = RenderCommand> = {
  requestId: string;
  command: C;
} & ({ result: RenderResult<C> } | { error: 'RENDER_FAILED' });
