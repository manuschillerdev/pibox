import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { loadTypeScript } from './load-typescript.mjs';

const { checkPrerequisites, formatPrerequisites } = await loadTypeScript('../src/prerequisites.ts');
const healthy = {
  platform: 'linux', arch: 'x64', cli: '/custom/smolvm',
  cliVersion: async cli => { assert.equal(cli, '/custom/smolvm'); return 'smolvm 1.34.1'; },
  loadNative() {}, accessKvm: async () => {},
};

test('supported host passes read-only checks without claiming VM readiness', async () => {
  const checks = await checkPrerequisites(healthy);
  assert.ok(checks.every(c => c.ok));
  assert.match(formatPrerequisites(checks), /no VM boot or model request tested/);
});

test('CLI version gate accepts the minimum and newer stable releases only', async () => {
  for (const [version, ok] of [
    ['1.33.0', false], ['1.34.0', false], ['1.34.1', true], ['1.39.1', true],
    ['2.0.0', true], ['1.34.1-rc.1', false], ['garbage', false],
  ]) {
    const checks = await checkPrerequisites({ ...healthy, cliVersion: async () => `smolvm ${version}` });
    assert.equal(checks.find(c => c.name === 'smolVM CLI').ok, ok, version);
  }
});

test('missing CLI, native engine and KVM failures are aggregated with remedies', async () => {
  const checks = await checkPrerequisites({ ...healthy,
    cliVersion: async () => { throw new Error('ENOENT'); },
    loadNative() { throw new Error('dlopen failed'); },
    accessKvm: async () => { throw new Error('EACCES'); },
  });
  assert.equal(checks.filter(c => !c.ok).length, 3);
  const text = formatPrerequisites(checks);
  for (const remedy of [/PIBOX_SMOLVM_CLI/, /pi install does not install the CLI/, /pi install with the same package source/, /restart Pi/, /kvm group/, /nested virtualization/, /Cause: dlopen failed/, /Pibox installation problem, not another host prerequisite/]) {
    assert.match(text, remedy);
  }
});

test('unsupported platform and architecture fail before native probes', async () => {
  for (const [platform, arch] of [['win32', 'x64'], ['darwin', 'x64'], ['linux', 'riscv64']]) {
    let probed = false;
    const checks = await checkPrerequisites({ ...healthy, platform, arch,
      loadNative() { probed = true; }, cliVersion: async () => { probed = true; return ''; },
    });
    assert.equal(checks.find(c => c.name === 'Host').ok, false);
    assert.equal(probed, false);
  }
});

test('Apple Silicon does not probe KVM or claim entitlements were verified', async () => {
  const checks = await checkPrerequisites({ ...healthy, platform: 'darwin', arch: 'arm64',
    accessKvm: async () => { assert.fail('must not probe KVM on macOS'); },
  });
  assert.ok(checks.every(c => c.ok));
  assert.match(formatPrerequisites(checks), /entitlements have not been tested/);
});

test('host checks do not require a separate Node, Bun, npm, or Docker installation', async () => {
  const checks = await checkPrerequisites(healthy);
  assert.deepEqual(checks.map(c => c.name), ['Host', 'smolVM CLI', 'Pibox installation', 'Virtualization']);
});

test('native dependency failures are Pibox installation errors, not manual runtime requirements', async () => {
  const checks = await checkPrerequisites({ ...healthy, loadNative() { throw new Error('module missing'); } });
  const failure = checks.find(c => c.name === 'Pibox installation');
  assert.equal(failure.ok, false);
  assert.match(failure.detail, /No separate Node.js, Bun, or npm installation is required/);
  assert.doesNotMatch(failure.detail, /\b(?:npm|bun) install(?:\s|$)|download.*SDK/);
});

test('package manages its SDK dependency without runtime gates or CLI installation hooks', async () => {
  const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  assert.ok(manifest.dependencies.smolmachines);
  assert.equal(manifest.dependencies.smolvm, undefined);
  assert.equal(manifest.engines?.node, undefined);
  for (const hook of ['preinstall', 'install', 'postinstall']) assert.equal(manifest.scripts[hook], undefined);
});

test('worker creation fails at preflight before model registry or provisioning', async () => {
  const { WorkerManager } = await loadTypeScript('../src/worker-manager.ts');
  const { DEFAULT_CONFIG } = await loadTypeScript('../src/config.ts');
  const root = await mkdtemp(join(tmpdir(), 'pibox-prerequisites-'));
  try {
    await writeFile(join(root, 'pibox.toml'), DEFAULT_CONFIG);
    const manager = new WorkerManager(async () => { throw new Error('prerequisite rejected'); });
    const registry = new Proxy({}, { get() { assert.fail('model registry must not be accessed'); } });
    await assert.rejects(manager.createWorker(root, {}, registry), /prerequisite rejected/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('doctor command registers and rejects arguments without touching workers', async () => {
  const { registerCommands } = await loadTypeScript('../src/commands.ts');
  const commands = new Map(), messages = [];
  registerCommands({ registerCommand(name, spec) { commands.set(name, spec); } }, {});
  await commands.get('pibox-doctor').handler('--fix', { ui: { notify: (...args) => messages.push(args) } });
  assert.deepEqual(messages, [['Usage: /pibox-doctor', 'error']]);
});
