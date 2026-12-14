import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { expect } from '@playwright/test';

const client = new Client({ name: 'design-ai-smoke', version: '1' });
await client.connect(
  new StdioClientTransport({
    command: process.execPath,
    args: [path.join(import.meta.dirname, 'electron-driver.mjs')],
  }),
);

async function call(name, args = {}) {
  const result = await client.callTool({ name, arguments: args });
  const text = result.content[0].text;
  assert(!result.isError, `${name}: ${text}`);
  return JSON.parse(text);
}

try {
  const { tools } = await client.listTools();
  assert(tools.some((tool) => tool.name === 'start_app'));
  const { title } = await call('start_app');
  console.log('Connected:', tools.length, 'tools,', title);
  const {
    value: { profile, projects },
  } = await call('eval_main', {
    js: `const [win] = electron.BrowserWindow.getAllWindows();
      win.setContentSize(1200, 720);
      win.focus();
      return {profile: electron.app.getPath('userData'), projects: process.env.DESIGN_AI_PROJECT_DIR}`,
  });
  assert.equal(path.basename(profile), 'profile');
  assert.equal(path.join(path.dirname(profile), 'projects'), projects);
  await call('wait_for_selector', { selector: '[data-testid="home-empty"]' });
  const { snapshot } = await call('snapshot');
  assert.match(snapshot, /新建设计稿/);
  for (const id of ['home-create', 'sidebar-tab-layers', 'tool-frame']) {
    await call('click', { selector: `[data-testid="${id}"]` });
  }
  await call('wait_for_selector', {
    selector: '.canvas-creating [data-testid="canvas-stage"] canvas',
  });
  await call('wait_for', {
    js: `return innerWidth === 1200 && innerHeight === 720 &&
      Boolean(document.elementFromPoint(500, 280)?.closest('[data-testid="canvas"]'))`,
  });
  const drag = await call('drag', {
    from: { x: 500, y: 280 },
    to: { x: 700, y: 420 },
    fiberFallback: false,
  });
  assert.equal(drag.strategy, 'pointer-capture');
  const selector = '[data-layer-container="true"][data-selected="true"]';
  await call('wait_for_selector', { selector });
  const { value: id } = await call('get_attribute', {
    selector,
    name: 'data-layer-id',
  });
  assert(id);
  const file = path.join(projects, '未命名.json');
  await expect
    .poll(async () => JSON.parse(await readFile(file, 'utf8')), {
      timeout: 10000,
    })
    .toMatchObject({
      children: [{ id, type: 'frame', width: 200, height: 140 }],
    });
  const shot = await call('screenshot', { name: 'frame' });
  assert.equal((await readFile(shot.path)).subarray(1, 4).toString(), 'PNG');
  console.log('PASS: selected and saved 200 × 140 frame', id, shot.path);
  await call('stop_app');
  assert(!existsSync(path.dirname(profile)));
  console.log('PASS: closed app and removed temporary workspace');
} catch (error) {
  const shot = await call('screenshot', { name: 'failure' }).catch(() => null);
  if (shot) console.error('Failure screenshot:', shot.path);
  throw error;
} finally {
  await client.close();
}
