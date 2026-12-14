import type { ScreenshotInput, Screenshot } from '@design-ai/mcp-server';

export const SCREENSHOT_REQUEST = 'design-ai:screenshot';

export interface ScreenshotRequest {
  requestId: string;
  command: 'screenshot';
  payload: ScreenshotInput;
}

export type ScreenshotResponse = Pick<
  ScreenshotRequest,
  'requestId' | 'command'
> &
  ({ result: Screenshot } | { error: 'RENDER_FAILED' });
