import { randomUUID } from 'node:crypto';
import { MessageChannelMain } from 'electron';
import {
  RENDER_REQUEST,
  type RenderCommand,
  type RenderInput,
  type RenderResult,
  type RenderResponse,
} from '../../electron-preload/render';

// Both commands use a committed snapshot, even for files without a tab.
// A dedicated reply port binds the request to the receiving renderer.
export function requestRender<C extends RenderCommand>(
  contents: Electron.WebContents | undefined,
  command: C,
  payload: RenderInput<C>,
) {
  if (!contents) throw new Error('编辑器尚未就绪');
  return new Promise<RenderResult<C>>((resolve, reject) => {
    const request = { requestId: randomUUID(), command, payload };
    const { port1, port2 } = new MessageChannelMain();
    const fail = () => finish();
    const timer = setTimeout(fail, 45_000);
    function finish(result?: RenderResult<C>) {
      clearTimeout(timer);
      port1.removeAllListeners();
      port1.close();
      if (result) resolve(result);
      else
        reject(
          new Error(
            command === 'layout'
              ? '无法计算设计稿布局'
              : '无法生成截图，请检查目标是否可见且尺寸有效',
          ),
        );
    }
    port1.on('message', ({ data }: { data: RenderResponse<C> }) => {
      if (
        data?.requestId === request.requestId &&
        data.command === request.command
      )
        finish('result' in data ? data.result : undefined);
    });
    port1.once('close', fail);
    port1.start();
    try {
      contents.postMessage(RENDER_REQUEST, request, [port2]);
    } catch {
      port2.close();
      fail();
    }
  });
}
