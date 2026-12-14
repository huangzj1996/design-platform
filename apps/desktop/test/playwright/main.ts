import { app } from 'electron';
import '../../src/electron-main/main';
import { internalMcpToken } from '../../src/electron-main/mcp/service';

// Only the Playwright main process exposes this to app.evaluate().
Object.assign(app, { internalMcpToken });
