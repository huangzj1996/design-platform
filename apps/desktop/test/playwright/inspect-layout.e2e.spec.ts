import { parseDesignDocument, type LayoutBox } from '@design-ai/design-schema';
import type { LayoutFinding } from '@design-ai/editor-core';
import type { Client } from '@modelcontextprotocol/client';
import type { Page, TestInfo } from '@playwright/test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { evidence } from './agent-ui';
import { expect, test } from './desktop';
import { m5Sample } from './m5-sample';
import { connectReader } from './mcp-client';
import { decodePng } from './png-canvas';

const logo = JSON.stringify({
  version: 2,
  children: [
    {
      type: 'frame',
      id: 'badge',
      layout: 'none',
      width: 40,
      height: 40,
      clip: true,
      children: [
        {
          type: 'rectangle',
          id: 'red',
          x: 10,
          y: 10,
          width: 40,
          height: 20,
          fill: [{ type: 'color', color: '#ff0000' }],
        },
      ],
    },
    {
      type: 'frame',
      id: 'foreground',
      layout: 'none',
      x: 20,
      width: 20,
      height: 40,
      flipHorizontal: true,
      children: [
        {
          type: 'rectangle',
          id: 'blue',
          x: 10,
          y: 10,
          width: 10,
          height: 20,
          fill: [{ type: 'color', color: '#0000ff' }],
        },
      ],
    },
    {
      type: 'text',
      id: 'title',
      clip: true,
      x: 60,
      textStyle: {
        content: 'A\nB',
        fontSize: 16,
        lineHeight: 1.5,
        width: 24,
        height: 24,
        textGrowth: 'fixed-width-height',
      },
    },
  ],
});

async function query(client: Client, name: string, args: object) {
  const response = await client.callTool({ name, arguments: { ...args } });
  expect(response.isError, name).toBeFalsy();
  return response;
}

async function capture(
  client: Client,
  page: Page,
  info: TestInfo,
  label: string,
  documentId: string,
  region: LayoutBox,
  inspection: { version: string },
) {
  const result = await query(client, 'get_screenshot', {
    documentId,
    region,
    scale: 2,
  });
  expect(result.structuredContent).toMatchObject({
    version: inspection.version,
    bounds: region,
    width: region.width * 2,
    height: region.height * 2,
  });
  const image = result.content.find((block) => block.type === 'image')!;
  const png = Buffer.from(image.data, 'base64');
  const report = JSON.stringify(
    { inspection, screenshot: result.structuredContent },
    null,
    2,
  );
  await info.attach(label, { body: png, contentType: 'image/png' });
  await info.attach(label + '-inspection', {
    body: report,
    contentType: 'application/json',
  });
  const dir = process.env.DESIGN_AI_EVIDENCE;
  if (dir) {
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, label + '.png'), png);
    await writeFile(path.join(dir, label + '.json'), report);
    await evidence(page, label + '-window', dir);
  }
  await using canvas = await decodePng(page, image.data);
  return await canvas.evaluate((context, region) => {
    const pixel = (x: number, y: number) =>
      Array.from(
        context.getImageData((x - region.x) * 2, (y - region.y) * 2, 1, 1).data,
      );
    function ink(x: number, y: number, width: number, height: number) {
      const data = context.getImageData(
        (x - region.x) * 2,
        (y - region.y) * 2,
        width * 2,
        height * 2,
      ).data;
      for (let i = 0; i < data.length; i += 4) {
        if (
          data[i + 3] > 128 &&
          data[i] < 160 &&
          data[i + 1] < 160 &&
          data[i + 2] < 160
        )
          return true;
      }
      return false;
    }
    if (region.y === 1000) return { belowPage: ink(248, 1034, 67, 15) };
    if (region.y === 640)
      return {
        rows: Array.from({ length: 8 }, (_, i) =>
          ink(178, 672 + i * 19.6, 55, 15),
        ),
      };
    return {
      badge: [15, 25, 35, 45].map((x) => pixel(x, 20)),
      title: [ink(60, 0, 24, 24), ink(60, 24, 24, 24)],
    };
  }, region);
}

for (const sample of ['crm', 'mobile', 'logo'] as const) {
  test(`只读检查和真实画布截图核实 ${sample}，缩放、选择与原稿保持独立`, async ({
    desktop: { app, page, projectDir },
  }, info) => {
    const client = await connectReader(page);
    try {
      const raw = sample === 'logo' ? logo : await m5Sample(sample);
      const file = path.join(projectDir, sample + '.json');
      await writeFile(file, raw);
      await app.evaluate(({ dialog }, filePath) => {
        dialog.showOpenDialog = async () => ({
          canceled: false,
          filePaths: [filePath],
        });
      }, file);
      const window = await app.browserWindow(page);
      await window.evaluate((w) => w.setContentSize(2100, 1420));
      await page.getByTestId('home-empty').getByTestId('home-open').click();
      await page.getByTestId('sidebar-tab-layers').click();
      const elementId =
        sample === 'crm' ? 'text-33' : sample === 'mobile' ? 'text-20' : 'red';
      const layer = page.locator(`[data-layer-id="${elementId}"]`);
      await layer.locator('.layer-row').first().click();
      await expect(layer).toHaveAttribute('data-selected', 'true');
      const search = await query(client, 'search_documents', { query: sample });
      const { documents } = search.structuredContent as {
        documents: { documentId: string }[];
      };
      const { documentId } = documents[0];
      const state = async () =>
        (await query(client, 'get_editor_state', { documentId }))
          .structuredContent;
      const before = await state();
      expect(before).toMatchObject({ isOpen: true, selection: [elementId] });
      const inspect = async () =>
        (
          await query(client, 'inspect_layout', {
            documentId,
            elementId: sample === 'logo' ? undefined : elementId,
          })
        ).structuredContent as { version: string; findings: LayoutFinding[] };
      const inspection = await inspect();
      const layout = (
        await query(client, 'snapshot_layout', { documentId, elementId })
      ).structuredContent;
      const shot = (region: LayoutBox) =>
        capture(
          client,
          page,
          info,
          'inspect-' + sample,
          documentId,
          region,
          inspection,
        );
      if (sample === 'crm') {
        expect(layout).toMatchObject({
          layout: { absoluteY: 1028.7, height: 19.6 },
        });
        expect(inspection.findings).toContainEqual(
          expect.objectContaining({
            type: 'overflow',
            elementId,
            containerId: 'frame-1',
            overflow: { left: 0, right: 0, top: 0, bottom: 14.3 },
            containerBounds: { x: 0, y: 0, width: 1440, height: 1034 },
          }),
        );
        expect(await shot({ x: 220, y: 1000, width: 280, height: 64 })).toEqual(
          { belowPage: true },
        );
      } else if (sample === 'mobile') {
        expect(layout).toMatchObject({
          layout: { width: 56, height: 156.8, absoluteY: 670 },
        });
        expect(inspection).toMatchObject({
          coveredIds: [elementId],
          total: 0,
          findings: [],
        });
        expect(await shot({ x: 80, y: 640, width: 230, height: 320 })).toEqual({
          rows: Array(8).fill(true),
        });
      } else {
        expect(inspection.findings).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              type: 'overlap',
              elementId: 'red',
              relatedIds: ['blue'],
              area: 200,
            }),
            expect.objectContaining({
              type: 'clipping',
              elementId: 'red',
              containerId: 'badge',
              source: 'ancestor',
              visibleArea: 600,
            }),
            expect.objectContaining({
              type: 'text_overflow',
              elementId: 'title',
              lineCount: 2,
              estimated: true,
            }),
            expect.objectContaining({
              type: 'clipping',
              elementId: 'title',
              source: 'self',
              visibility: 'partial',
            }),
          ]),
        );
        expect(await shot({ x: 0, y: 0, width: 100, height: 60 })).toEqual({
          badge: [
            [255, 0, 0, 255],
            [0, 0, 255, 255],
            [255, 0, 0, 255],
            [0, 0, 0, 0],
          ],
          title: [true, false],
        });
      }
      const zoom = page.getByTestId('zoom-percentage');
      const initial = await zoom.innerText();
      await page.getByTestId('zoom-out').click();
      await expect(zoom).not.toHaveText(initial);
      expect(await inspect()).toEqual(inspection);
      expect(await state()).toEqual(before);
      await expect(page.getByTestId('tab-unsaved')).toHaveCount(0);
      expect(await readFile(file, 'utf8')).toBe(raw);
      if (sample === 'logo') {
        await page.keyboard.press('Control+s');
        await expect(page.getByTestId('tab-unsaved')).toHaveCount(0);
        expect(parseDesignDocument(await readFile(file, 'utf8'))).toEqual(
          parseDesignDocument(raw),
        );
      }
    } finally {
      await client.close();
    }
  });
}
