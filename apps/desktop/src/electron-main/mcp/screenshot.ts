import { randomUUID } from 'node:crypto';
import { MessageChannelMain } from 'electron';
import type { RenderScreenshot, Screenshot } from '@design-ai/mcp-server';
import {
  SCREENSHOT_REQUEST,
  type ScreenshotRequest,
  type ScreenshotResponse,
} from '../../electron-preload/screenshot';

// A screenshot owns a committed snapshot, even for files without a tab.
// A dedicated reply port binds the request to the receiving renderer.
export function screenshotRenderer(
  contents: Electron.WebContents,
): RenderScreenshot {
  return (payload) =>
    new Promise<Screenshot>((resolve, reject) => {
      const request: ScreenshotRequest = {
        requestId: randomUUID(),
        command: 'screenshot',
        payload,
      };
      const { port1, port2 } = new MessageChannelMain();
      const fail = () => finish();
      const timer = setTimeout(fail, 45_000);
      function finish(result?: Screenshot) {
        clearTimeout(timer);
        port1.removeAllListeners();
        port1.close();
        if (result) resolve(result);
        else reject(new Error('无法生成截图，请检查目标是否可见且尺寸有效'));
      }
      port1.on('message', ({ data }: { data: ScreenshotResponse }) => {
        if (
          data?.requestId === request.requestId &&
          data.command === request.command
        )
          finish('result' in data ? data.result : undefined);
      });
      port1.once('close', fail);
      port1.start();
      try {
        contents.postMessage(SCREENSHOT_REQUEST, request, [port2]);
      } catch {
        port2.close();
        fail();
      }
    });
}
