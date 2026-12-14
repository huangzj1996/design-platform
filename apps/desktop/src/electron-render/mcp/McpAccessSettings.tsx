import { useState } from 'react';
import { Button } from '@/components/ui/button';
import type {
  McpAccessAction,
  McpAccessResult,
  McpAccessSettings,
} from '../../electron-preload/contract';

export function AccessSettings({
  address,
  settings,
  onChange,
}: {
  address: string;
  settings: McpAccessSettings;
  onChange(settings: McpAccessSettings): void;
}) {
  const [issued, setIssued] = useState<McpAccessResult['issued']>();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');

  async function update(action: McpAccessAction) {
    if (!window.designAi) return;
    setBusy(true);
    setNotice('');
    try {
      const result = await window.designAi.updateMcpAccess(action);
      if (result.issued || action.type === 'revoke') setIssued(result.issued);
      if (action.type === 'create') setName('');
      onChange(result.settings);
    } catch {
      setNotice('未能保存授权设置，请重试。');
    } finally {
      setBusy(false);
    }
  }

  async function copyConfig(token = '<TOKEN>') {
    try {
      await navigator.clipboard.writeText(
        JSON.stringify(
          { url: address, headers: { Authorization: 'Bearer ' + token } },
          null,
          2,
        ),
      );
      setNotice('已复制连接配置');
    } catch {
      setNotice('复制失败，请重试。');
    }
  }

  return (
    <fieldset disabled={busy} className="min-w-0 space-y-3 border-t pt-4">
      <label className="flex items-center justify-between font-medium">
        {settings.enabled ? '外部访问已开启' : '外部访问已关闭'}
        <input
          type="checkbox"
          role="switch"
          checked={settings.enabled}
          onChange={(event) =>
            update({ type: 'enable', enabled: event.target.checked })
          }
          className="size-4 accent-zinc-900"
        />
      </label>
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (name.trim()) void update({ type: 'create', name: name.trim() });
        }}
      >
        <input
          aria-label="客户端名称"
          placeholder="客户端名称"
          maxLength={80}
          value={name}
          onChange={(event) => setName(event.target.value)}
          className="min-w-0 flex-1 rounded-md border px-2 text-sm"
        />
        <Button type="submit" size="sm" disabled={!name.trim()}>
          添加客户端
        </Button>
      </form>
      {notice && (
        <p role="status" className="text-xs text-zinc-600">
          {notice}
        </p>
      )}
      {settings.clients.map((client) => {
        const token = issued?.id === client.id ? issued.token : undefined;
        return (
          <section
            key={client.id}
            aria-label={client.name}
            className="space-y-3 rounded-lg border p-3"
          >
            <h3 className="font-medium break-all">{client.name}</h3>
            {token && (
              <div className="space-y-2 rounded-md bg-amber-50 p-2 text-xs text-amber-950">
                <p>令牌仅显示一次，请立即保存。</p>
                <code className="block select-all break-all">{token}</code>
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => setIssued(undefined)}
                >
                  我已保存
                </Button>
              </div>
            )}
            <div className="space-y-2 text-xs">
              {client.directories.map((folder) => (
                <div key={folder.id} className="flex items-center gap-2">
                  <span className="flex-1 break-all">{folder.path}</span>
                  <select
                    aria-label={folder.path + ' 权限'}
                    className="rounded-md border p-1"
                    value={folder.permission}
                    onChange={(event) =>
                      update({
                        type: 'permission',
                        id: client.id,
                        directoryId: folder.id,
                        permission:
                          event.target.value === 'read-write'
                            ? 'read-write'
                            : 'read',
                      })
                    }
                  >
                    <option value="read">只读</option>
                    <option value="read-write">读写</option>
                  </select>
                  <Button
                    size="xs"
                    variant="ghost"
                    aria-label={'移除 ' + folder.path}
                    onClick={() =>
                      update({
                        type: 'remove',
                        id: client.id,
                        directoryId: folder.id,
                      })
                    }
                  >
                    移除
                  </Button>
                </div>
              ))}
              <div className="flex gap-2">
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() =>
                    update({ type: 'grant', id: client.id, project: true })
                  }
                >
                  添加项目目录
                </Button>
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() =>
                    update({ type: 'grant', id: client.id, project: false })
                  }
                >
                  添加目录
                </Button>
              </div>
            </div>
            <div className="flex flex-wrap gap-1">
              <Button
                size="xs"
                variant="outline"
                onClick={() => copyConfig(token)}
              >
                复制连接配置
              </Button>
              <Button
                size="xs"
                variant="ghost"
                onClick={() => update({ type: 'rotate', id: client.id })}
              >
                重新生成令牌
              </Button>
              <Button
                size="xs"
                variant="ghost"
                className="text-red-700"
                onClick={() => update({ type: 'revoke', id: client.id })}
              >
                撤销授权
              </Button>
            </div>
          </section>
        );
      })}
    </fieldset>
  );
}
