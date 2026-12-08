import {
  access,
  appendFile,
  mkdtemp,
  readFile,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { setTimeout } from 'node:timers/promises';

const rootDirectory = process.env.DESIGN_AI_FAKE_CODEX_DIRECTORY;
const directory = process.env.DESIGN_AI_FAKE_CODEX_ISOLATE
  ? await mkdtemp(path.join(rootDirectory, 'run-'))
  : rootDirectory;
const args = process.argv.slice(2);
let prompt = '';
for await (const chunk of process.stdin) prompt += chunk;
await writeFile(
  path.join(rootDirectory, 'request.json'),
  JSON.stringify({
    prompt,
    args,
    pid: process.pid,
    cwd: process.cwd(),
    directory,
  }),
);
await appendFile(
  path.join(rootDirectory, 'requests.jsonl'),
  JSON.stringify({
    prompt,
    args,
    pid: process.pid,
    cwd: process.cwd(),
    directory,
  }) + '\n',
);
process.stdout.write('{"type":"thread.started"}\n');
if (prompt.includes('取消验收')) {
  const output = args[args.indexOf('--output-last-message') + 1];
  await writeFile(output, await readFile(path.join(directory, 'reply.json')));
  process.stdout.write('{"type":"turn.completed"}\n');
}
while (true) {
  try {
    await access(path.join(directory, 'release'));
    break;
  } catch {
    await setTimeout(10);
  }
}
if (prompt.includes('模拟调用失败')) {
  process.stderr.write('本地 Codex 调用失败');
  process.exitCode = 1;
} else {
  const output = args[args.indexOf('--output-last-message') + 1];
  await writeFile(output, await readFile(path.join(directory, 'reply.json')));
  process.stdout.write('{"type":"turn.completed"}\n');
}
