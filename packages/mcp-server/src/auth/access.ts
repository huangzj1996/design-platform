import {
  createHash,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';
import {
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

const directorySchema = z.object({
  id: z.uuid(),
  path: z.string().refine((value) => path.isAbsolute(value)),
  permission: z.enum(['read', 'read-write']),
});
const settingsSchema = z.object({
  preferredPort: z.int().min(1).max(65535).default(17890),
  enabled: z.boolean().default(false),
  clients: z
    .array(
      z.object({
        id: z.uuid(),
        name: z.string().trim().min(1).max(80),
        directories: z.array(directorySchema),
        digest: z.string().regex(/^[0-9a-f]{64}$/),
        credentialId: z.uuid(),
      }),
    )
    .default([]),
});
type Settings = z.infer<typeof settingsSchema>;
export type McpDirectory = z.infer<typeof directorySchema>;

export interface McpIdentity {
  kind: 'internal' | 'external';
  id: string;
  name: string;
  credentialId: string;
}

function digest(token: string) {
  return createHash('sha256').update(token).digest();
}

function credential(token: string) {
  return { digest: digest(token).toString('hex'), credentialId: randomUUID() };
}

function clientById(settings: Settings, id: string) {
  const client = settings.clients.find((client) => client.id === id);
  if (!client) throw new Error('客户端不存在');
  return client;
}

function directoryRoot(folder: string) {
  const root = realpathSync.native(folder);
  if (!statSync(root).isDirectory()) throw new Error('无效目录');
  return root;
}

export class McpAccess {
  private projectRoot?: string;
  private state = settingsSchema.parse({});
  private readonly listeners = new Set<(clientId?: string) => void>();
  constructor(
    private readonly file?: string,
    private readonly project?: string,
  ) {
    if (file) {
      try {
        this.state = settingsSchema.parse(
          JSON.parse(readFileSync(file, 'utf8')),
        );
      } catch {
        // Never enable external access on missing or invalid preferences.
      }
    }
  }

  settings() {
    const { enabled, preferredPort, clients } = this.state;
    return {
      enabled,
      preferredPort,
      clients: clients.map(({ id, name, directories }) => ({
        id,
        name,
        directories: structuredClone(directories),
      })),
    };
  }

  onChange(listener: (clientId?: string) => void) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private update(edit: (next: Settings) => void, clientId?: string) {
    const next = structuredClone(this.state);
    edit(next);
    const valid = settingsSchema.parse(next);
    if (this.file) {
      const temp = this.file + '.' + randomUUID();
      writeFileSync(temp, JSON.stringify(valid), { flag: 'wx', mode: 0o600 });
      renameSync(temp, this.file);
    }
    this.state = valid;
    for (const listener of this.listeners) listener(clientId);
  }

  setEnabled(enabled: boolean) {
    this.update((next) => {
      next.enabled = enabled;
    });
  }

  createClient(name: string) {
    const id = randomUUID();
    const token = randomBytes(32).toString('base64url');
    this.update((next) => {
      next.clients.push({ id, name, directories: [], ...credential(token) });
    }, id);
    return { id, token };
  }

  rotate(id: string) {
    const token = randomBytes(32).toString('base64url');
    this.update((next) => {
      Object.assign(clientById(next, id), credential(token));
    }, id);
    return { id, token };
  }

  revoke(id: string) {
    this.update((next) => {
      next.clients = next.clients.filter((client) => client.id !== id);
    }, id);
  }

  grant(id: string, folder: string, permission: McpDirectory['permission']) {
    const root = directoryRoot(folder);
    this.update((next) => {
      const { directories } = clientById(next, id);
      const existing = directories.find(
        (entry) => path.relative(entry.path, root) === '',
      );
      if (existing) existing.permission = permission;
      else directories.push({ id: randomUUID(), path: root, permission });
    }, id);
  }

  authenticate(token: string): McpIdentity | undefined {
    if (!this.state.enabled) return;
    const hash = digest(token);
    const client = this.state.clients.find((client) =>
      timingSafeEqual(hash, Buffer.from(client.digest, 'hex')),
    );
    if (client)
      return {
        kind: 'external',
        id: client.id,
        name: client.name,
        credentialId: client.credentialId,
      };
  }

  setPermission(
    id: string,
    directoryId: string,
    permission: McpDirectory['permission'],
  ) {
    this.update((next) => {
      const grant = clientById(next, id).directories.find(
        (entry) => entry.id === directoryId,
      );
      if (!grant) throw new Error('目录未授权');
      grant.permission = permission;
    }, id);
  }

  removeDirectory(id: string, directoryId: string) {
    this.update((next) => {
      const client = clientById(next, id);
      client.directories = client.directories.filter(
        (entry) => entry.id !== directoryId,
      );
    }, id);
  }

  /** Check existing targets (the parent directory for a new file) on each access. */
  directoryFor(identity: McpIdentity, target: string) {
    let actual;
    try {
      actual = realpathSync.native(target);
    } catch {
      return undefined;
    }
    let best: McpDirectory | undefined;
    for (const grant of this.directories(identity)) {
      const relative = path.relative(grant.path, actual);
      if (
        relative === '..' ||
        relative.startsWith('..' + path.sep) ||
        path.isAbsolute(relative)
      )
        continue;
      if (!best || grant.path.length > best.path.length) best = grant;
    }
    return best;
  }

  directories(identity: McpIdentity): McpDirectory[] {
    if (identity.kind === 'internal') {
      if (!this.project) return [];
      // Leave the path untouched at startup. Pin the first real directory
      // so redirecting a junction later cannot expand this grant.
      if (!this.projectRoot) {
        try {
          mkdirSync(this.project, { recursive: true });
          this.projectRoot = directoryRoot(this.project);
        } catch {
          return [];
        }
      }
      return [
        { id: 'project', path: this.projectRoot, permission: 'read-write' },
      ];
    }
    if (!this.state.enabled) return [];
    const client = this.state.clients.find(
      (client) => client.credentialId === identity.credentialId,
    );
    return structuredClone(client?.directories ?? []);
  }
}
