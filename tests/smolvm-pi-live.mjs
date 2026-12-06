// Opt-in: use the real Pi executable, not Node's test-time TS loader.
// Creates/deletes one uniquely named, credential-free disposable VM.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const root = await mkdtemp(join(tmpdir(), 'pibox-pi-native-'));
const name = `pibox-pi-native-${randomUUID()}`;
const source = path => JSON.stringify(fileURLToPath(new URL(path, import.meta.url)));
const extension = join(root, 'probe.ts');
await writeFile(extension, `
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {assertPrerequisites} from ${source('../src/prerequisites.ts')};
import {createSandboxProvider} from ${source('../src/sandbox-provider.ts')};
import {execute} from ${source('../src/sandbox.ts')};
export default function(pi) {
 pi.on('session_start', async () => {
  let sandbox;
  try {
   if (process.env.PIBOX_TEST_NO_HOST_RUNTIME === '1') {
    for (const executable of ['node', 'bun', 'npm', 'docker']) {
     assert.equal(spawnSync(executable, ['--version']).error?.code, 'ENOENT', executable + ' must not be on PATH');
    }
   }
   await assertPrerequisites();
   const provider = await createSandboxProvider('smolvm', []);
   sandbox = await provider.create(${JSON.stringify(name)}, {
    cpus: 1, memory: 256, storage: 2, net: true, net_backend: 'virtio-net',
   }, []);
   const before = await execute(sandbox, ['cat', '/proc/sys/kernel/random/boot_id']);
   assert.equal(before.code, 0);
   const port = await sandbox.publishTcp(8234);
   assert.ok(port > 0);
   await sandbox.unpublishTcp(port, 8234);
   const after = await execute(sandbox, ['cat', '/proc/sys/kernel/random/boot_id']);
   assert.equal(after.code, 0);
   assert.equal(after.stdout, before.stdout);
   await sandbox.remove();
   sandbox = undefined;
   console.error('PASS real Pi: prerequisite/native load, VM create/exec, native publish/unpublish without restart, VM removal; runtime=' + (process.versions.bun ? 'Bun ' + process.versions.bun : 'Node ' + process.version));
  } catch (error) {
   console.error(error.stack || String(error));
   process.exitCode = 1;
  } finally {
   if (sandbox) await sandbox.remove();
  }
 });
}
`);
console.log(`Disposable VM: ${name}`);
try {
  const running = promisify(execFile)(process.env.PIBOX_TEST_PI ?? 'pi', [
    '--mode', 'rpc', '--no-extensions', '--no-skills', '--no-prompt-templates',
    '-e', fileURLToPath(new URL('../src/index.ts', import.meta.url)), '-e', extension,
  ], {
    timeout: 120_000, maxBuffer: 1024 * 1024,
    env: { ...process.env, ...(process.env.PIBOX_TEST_PATH === undefined ? {} : { PATH: process.env.PIBOX_TEST_PATH }) },
  });
  running.child.stdin.end();
  const { stdout, stderr } = await running;
  assert.match(stderr, /PASS real Pi:/, `${stdout}\n${stderr}`);
  console.log(stderr.trim());
} finally {
  await rm(root, { recursive: true, force: true });
}
