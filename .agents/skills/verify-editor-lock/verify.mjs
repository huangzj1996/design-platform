import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync,
  rmSync, writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';

const skill = import.meta.dirname;
const root = path.resolve(skill, '../../..');
const cache = path.join(homedir(), '.cache', 'verify-editor-lock');
const sha = '936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88';
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const read = (file) => readFileSync(file, 'utf8');
const sessionFile = 'packages/editor-core/src/session/editor-session.ts';
const mutations = {
  path: ['apps/desktop/src/electron-main/design-path.ts',
    'await realpath(path.dirname(filePath))', 'path.dirname(filePath)'],
  writer: [sessionFile, 'writer: Symbol(),', "writer: Symbol.for('reused'),"],
  finish: [sessionFile, 'if (historyGroup === start) stopWriteTask();', 'stopWriteTask();'],
};

async function toolsJar() {
  const file = process.env.TLA2TOOLS
    ? path.resolve(process.env.TLA2TOOLS) : path.join(cache, 'tla2tools-1.7.4.jar');
  if (!existsSync(file) && !process.env.TLA2TOOLS) {
    mkdirSync(cache, { recursive: true });
    for (const url of [
      'https://api.github.com/repos/tlaplus/tlaplus/releases/assets/184694200',
      'https://github.com/tlaplus/tlaplus/releases/download/v1.7.4/tla2tools.jar',
    ]) {
      try {
        const res = await fetch(url, {
          headers: { Accept: 'application/octet-stream' },
          signal: AbortSignal.timeout(90000),
        });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const bytes = Buffer.from(await res.arrayBuffer());
        if (hash(bytes) !== sha) throw new Error('SHA-256 不符');
        writeFileSync(file, bytes, { flag: 'wx' });
        break;
      } catch (error) {
        console.warn(url, error.message);
      }
    }
  }
  if (!existsSync(file) || hash(readFileSync(file)) !== sha)
    throw new Error('请通过 TLA2TOOLS 指向校验通过的 tla2tools.jar 1.7.4，检查 ' + file);
  return file;
}

function javaBinary() {
  if (process.env.JAVA) return process.env.JAVA;
  if (process.env.JAVA_HOME) return path.join(process.env.JAVA_HOME, 'bin', 'java');
  const file = path.join(cache, 'java.txt');
  return existsSync(file) ? read(file).trim() : 'java';
}

function probe(out, mutation) {
  const env = { ...process.env, LOCK_OUTPUT: out, LOCK_SOURCE: '', LOCK_COPY: '' };
  if (mutation) {
    const [file, from, to] = mutations[mutation];
    env.LOCK_SOURCE = path.join(root, file);
    env.LOCK_COPY = path.join(out, 'scratch.ts');
    const original = read(env.LOCK_SOURCE);
    if (original.split(from).length !== 2) throw new Error('变异位置不唯一，请复核 ' + file);
    writeFileSync(env.LOCK_COPY, original.replace(from, to), { flag: 'wx' });
    console.log('仅加载临时副本', file, from, '→', to);
  }
  try {
    const run = spawnSync(process.execPath, [
      'node_modules/vitest/vitest.mjs', 'run', '--config', path.join(skill, 'vitest.config.mts'),
    ], { cwd: root, env, stdio: 'inherit' });
    if (run.status !== 0) throw run.error ?? new Error('源码回放未完成');
  } finally {
    if (env.LOCK_COPY) rmSync(env.LOCK_COPY, { force: true });
  }
  const result = (name) => JSON.parse(read(path.join(out, name + '.json')));
  return { session: result('session'), routes: result('routes'), revoke: result('revoke') };
}

function check(out, jar, session, name, split, invariants) {
  const cfg = name + '.cfg';
  const bool = (v) => {
    if (typeof v !== 'boolean') throw new Error('缺少源码观测值');
    return String(v).toUpperCase();
  };
  // 共享会话覆盖两任务的全部角色排列。分离会话与撤权重现 MCP 1 + Agent 2。
  writeFileSync(path.join(out, cfg), [
    'INIT Init', 'NEXT Next', 'CONSTANTS',
    '  Split = ' + bool(split),
    '  WriterReused = ' + bool(session.writerReused),
    '  Recheck = ' + bool(session.checkedAfterRevoke),
    '  ForeignFinish = ' + bool(session.foreignFinish),
    '  Roles = ' + (name === 'shared' ? '{{}, {1}, {2}, {1, 2}}' : '{{2}}'),
    'INVARIANTS ' + invariants.join(' '), '',
  ].join('\n'));
  const run = spawnSync(javaBinary(), [
    '-Xmx512m', '-XX:+UseParallelGC', '-Djava.io.tmpdir=' + out,
    '-cp', jar, 'tlc2.TLC', '-workers', '1', '-fp', '0', '-seed', '1',
    '-metadir', 'meta-' + name, '-config', cfg, 'EditorLock',
  ], { cwd: out, encoding: 'utf8' });
  if (run.error) throw run.error;
  const log = run.stdout + run.stderr;
  writeFileSync(path.join(out, name + '.out'), log);
  const states = log.match(/([\d,]+) distinct states found/)?.[1];
  const broken = log.match(/Error: Invariant (\w+) is violated/)?.[1];
  if (!states || !(run.status === 0 && log.includes('No error has been found') ||
      run.status === 12 && invariants.includes(broken))) {
    throw new Error(name + ' 检查中断\n' + log.slice(-2000));
  }
  console.log(name, states, '个不同状态', broken ? '违反 ' + broken : '通过');
  return { states, broken };
}

async function verify() {
  const [, , option, mutation] = process.argv;
  if (process.argv.length !== 2 &&
      !(process.argv.length === 4 && option === '--mutate' && Object.hasOwn(mutations, mutation)))
    throw new Error('可选参数 --mutate path|writer|finish');
  const jar = await toolsJar();
  const out = mkdtempSync(path.join(tmpdir(), 'verify-editor-lock-'));
  console.log('证据目录', out);
  copyFileSync(path.join(skill, 'EditorLock.tla'), path.join(out, 'EditorLock.tla'));
  const { session, routes, revoke } = probe(out, mutation);
  session.checkedAfterRevoke = revoke.checkedAfterRevoke;
  const rules = ['OneEffectiveWriter', 'NoStalePublish', 'NoForeignRelease'];
  const results = { shared: check(out, jar, session, 'shared', false, rules) };
  const paths = Object.entries(routes);
  for (const [name, route] of paths)
    console.log(name, route.split ? '分离会话' : '共享会话', route.bothPublished ? '双方提交成功' : '第二个任务被拒绝');
  if (!routes.case) console.log('当前文件系统未复测文件名大小写别名');
  if (paths.some(([, route]) => route.split))
    results.separate = check(out, jar, session, 'separate', true, rules);
  results.revoke = check(out, jar, session, 'revoke', false, ['NoPublishAfterRevoke']);
  writeFileSync(path.join(out, 'summary.json'), JSON.stringify({
    mutation: mutation ?? null, session, routes, revoke, results,
  }, null, 2));

  // 任一反例均为失败。观测结果与模型不同也不能显示通过。
  const violations = Object.values(results).map((r) => r.broken).filter(Boolean);
  const mismatch =
    paths.some(([, route]) => route.bothPublished !== route.split) ||
    session.staleWrite !== violations.includes('NoStalePublish') ||
    session.foreignFinish !== violations.includes('NoForeignRelease') ||
    (revoke.revision > 0) !== violations.includes('NoPublishAfterRevoke') ||
    // 只移除目录规范化时，正常文件号仍应拦住双写。缺少文件号时必须检出反例。
    (mutation === 'path' && (routes.junction.bothPublished ||
      !routes.junctionWithoutIdentity.bothPublished || !violations.includes('OneEffectiveWriter'))) ||
    (mutation === 'writer' && !session.staleWrite) ||
    (mutation === 'finish' && !session.foreignFinish);
  if (mismatch) throw new Error('模型、源码回放或变异预期不一致，请核对证据');
  return violations.length ? 1 : 0;
}

try {
  process.exitCode = await verify();
} catch (error) {
  console.error(error.message);
  process.exitCode = 2;
}
