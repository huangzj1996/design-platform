import type { Page } from '@playwright/test';

export function decodePng(page: Page, data: string) {
  return page.evaluateHandle(async (base64) => {
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const bitmap = await createImageBitmap(
      new Blob([bytes], { type: 'image/png' }),
    );
    const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext(
      '2d',
    )!;
    context.drawImage(bitmap, 0, 0);
    bitmap.close();
    return context;
  }, data);
}
