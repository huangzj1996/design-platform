import { execFile } from 'node:child_process';
import { setTimeout } from 'node:timers/promises';
import { promisify } from 'node:util';

// cspell:ignore pgid sess lstart
const exec = promisify(execFile);
const terminateGraceMs = 250;

function signalProcess(
  target: { pid: number } | { group: number },
  signal: NodeJS.Signals,
) {
  try {
    process.kill('pid' in target ? target.pid : -target.group, signal);
  } catch (error) {
    if (
      typeof error !== 'object' ||
      error === null ||
      !('code' in error) ||
      error.code !== 'ESRCH'
    ) {
      throw error;
    }
  }
}

interface ProcessEntry {
  pid: number;
  parent: number;
  group: number;
  session: string;
  status: string;
  started: string;
}

async function listUnixProcesses(): Promise<ProcessEntry[]> {
  const { stdout } = await exec('ps', [
    '-ax',
    '-o',
    'pid=',
    '-o',
    'ppid=',
    '-o',
    'pgid=',
    '-o',
    'sess=',
    '-o',
    'stat=',
    '-o',
    'lstart=',
  ]);
  return stdout
    .trim()
    .split('\n')
    .flatMap((line) => {
      const [pid, parent, group, session, status, ...started] = line
        .trim()
        .split(/\s+/);
      if (!status || !started.length) return [];
      return [
        {
          pid: Number(pid),
          parent: Number(parent),
          group: Number(group),
          session,
          status,
          started: started.join(' '),
        },
      ];
    });
}

async function terminateWindowsTree(
  pid: number,
  launchedAt: number,
): Promise<void> {
  // Open process handles before terminating the tree so the same processes
  // can be waited on even after they disappear from the process table.
  const script = `
    $ErrorActionPreference = 'Stop'
    $launched = [DateTimeOffset]::FromUnixTimeMilliseconds(${launchedAt}).LocalDateTime
    $known = @{}
    $known[${pid}] = $launched
    do {
      $snapshot = Get-CimInstance Win32_Process
      $processes = [System.Collections.Generic.List[System.Diagnostics.Process]]::new()
      $pending = [System.Collections.Generic.Queue[int]]::new()
      $seen = [System.Collections.Generic.HashSet[int]]::new()
      foreach ($id in $known.Keys) { $pending.Enqueue($id) }
      while ($pending.Count -gt 0) {
        $id = $pending.Dequeue()
        if (!$seen.Add($id)) { continue }
        $started = $known[$id]
        $entry = $snapshot | Where-Object { $_.ProcessId -eq $id -and $_.CreationDate -ge $started }
        if ($entry -and $started -eq $launched) {
          $started = $entry.CreationDate
          $known[$id] = $started
        }
        if ($entry -and $entry.CreationDate -eq $started) {
          try {
            $process = [System.Diagnostics.Process]::GetProcessById($id)
            $null = $process.Handle
            if ([Math]::Abs(($process.StartTime - $entry.CreationDate).TotalMilliseconds) -lt 1) {
              $processes.Add($process)
            }
          } catch [System.ArgumentException], [System.InvalidOperationException] {
            # The process exited before its handle could be opened.
          }
        }
        $snapshot | Where-Object { $_.ParentProcessId -eq $id -and $_.CreationDate -ge $started } | ForEach-Object {
          $childId = [int]$_.ProcessId
          if (!$known.ContainsKey($childId)) { $known[$childId] = $_.CreationDate }
          $pending.Enqueue($childId)
        }
      }
      foreach ($process in $processes) {
        try { $process.Kill() } catch { if (!$process.HasExited) { throw } }
      }
      foreach ($process in $processes) {
        $process.WaitForExit()
        $process.Dispose()
      }
    } while ($processes.Count -gt 0)
  `;
  await exec(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', script],
    {
      windowsHide: true,
    },
  );
}

export async function terminateCodexTree(
  pid: number,
  launchedAt: number,
): Promise<void> {
  if (process.platform === 'win32') {
    await terminateWindowsTree(pid, launchedAt);
    return;
  }

  // Codex can launch tools in their own process groups. Discover them before
  // signalling the CLI, and track them by start time after their parent exits.
  const known = new Map<number, string>();
  let session: string | undefined;
  let signal: NodeJS.Signals = 'SIGTERM';
  for (;;) {
    const processes = await listUnixProcesses();
    const groupSession = processes.find(
      (entry) => entry.group === pid,
    )?.session;
    if (session === undefined && groupSession && !/^0+$/.test(groupSession)) {
      session = groupSession;
    }
    const children = new Map<number, ProcessEntry[]>();
    const tree = processes.filter(
      (entry) =>
        entry.group === pid ||
        entry.session === session ||
        known.get(entry.pid) === entry.started,
    );
    for (const entry of processes) {
      const siblings = children.get(entry.parent);
      if (siblings) siblings.push(entry);
      else children.set(entry.parent, [entry]);
    }

    const members = new Map<number, ProcessEntry>();
    for (const entry of tree) {
      if (members.has(entry.pid)) continue;
      members.set(entry.pid, entry);
      known.set(entry.pid, entry.started);
      tree.push(...(children.get(entry.pid) ?? []));
    }

    // A zombie has exited. Only its parent can reap its process table entry.
    const running = [...members.values()].filter(
      (entry) => !entry.status.startsWith('Z'),
    );
    if (!running.length) return;
    if (running.some((entry) => entry.group === pid)) {
      signalProcess({ group: pid }, signal);
    }
    for (const entry of running) {
      if (entry.group !== pid) signalProcess(entry, signal);
    }

    await setTimeout(signal === 'SIGTERM' ? terminateGraceMs : 25);
    signal = 'SIGKILL';
  }
}
