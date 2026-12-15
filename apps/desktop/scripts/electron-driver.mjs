import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTestProfile } from './test-profile.mjs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';

const desktop = path.resolve(import.meta.dirname, '..');
const main = path.join(desktop, 'out/playwright/build/main.cjs');
const driver = new Client({ name: 'design-ai-desktop', version: '1' });
await driver.connect(
  new StdioClientTransport({
    command: process.execPath,
    args: [fileURLToPath(import.meta.resolve('electron-driver'))],
    cwd: desktop,
  }),
);

const server = new Server(
  { name: 'electron-driver', version: '1' },
  { capabilities: { tools: {} } },
);

// The upstream driver recursively clears screenshotsDir on start. Only pass
// paths allocated here, never a caller-supplied directory or launch command.
server.setRequestHandler(ListToolsRequestSchema, async () => {
  const { tools } = await driver.listTools();
  return {
    tools: tools.map((tool) =>
      tool.name === 'start_app'
        ? {
            name: tool.name,
            description:
              'Launch the isolated design editor. Run pnpm build:driver from the repository root after source changes.',
            inputSchema: {
              type: 'object',
              properties: {},
              additionalProperties: false,
            },
          }
        : tool,
    ),
  };
});

let session;
const failure = (text) => ({
  isError: true,
  content: [{ type: 'text', text }],
});

async function stop() {
  const result = await driver.callTool({ name: 'stop_app', arguments: {} });
  if (session && !result.isError) {
    await rm(session, { recursive: true, force: true, maxRetries: 5 });
    session = undefined;
  }
  return result;
}

async function call({ name, arguments: args }) {
  if (name === 'stop_app') return stop();
  if (name === 'screenshot' && args?.name && /[\\/:]/.test(args.name)) {
    return failure('Use a screenshot name without a path.');
  }
  if (name !== 'start_app') return driver.callTool({ name, arguments: args });
  if (session) return failure('Call stop_app before starting another session.');
  if (!existsSync(main)) return failure('Run pnpm build:driver first.');
  session = await mkdtemp(path.join(tmpdir(), 'design-ai-driver-'));
  const profile = path.join(session, 'profile');
  try {
    await createTestProfile(profile);
  } catch (error) {
    await rm(session, { recursive: true, force: true });
    session = undefined;
    throw error;
  }
  const result = await driver.callTool({
    name,
    arguments: {
      main,
      cwd: desktop,
      args: [`--user-data-dir=${profile}`, '--force-device-scale-factor=1'],
      env: { DESIGN_AI_PROJECT_DIR: path.join(session, 'projects') },
      screenshotsDir: path.join(
        desktop,
        '.electron-driver',
        path.basename(session),
        'screenshots',
      ),
    },
  });
  if (result.isError) await stop();
  return result;
}

// Serialize lifecycle and UI operations, including disconnect during launch.
let pending = Promise.resolve();
server.setRequestHandler(CallToolRequestSchema, ({ params }) => {
  const result = pending.then(() => call(params));
  pending = result.catch(() => {});
  return result;
});

async function shutdown() {
  await pending;
  try {
    if (session) await stop();
  } finally {
    await driver.close();
    await server.close();
  }
}
process.stdin.once('end', shutdown);
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
await server.connect(new StdioServerTransport());
