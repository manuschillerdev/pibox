import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { access } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { promisify } from "node:util";

const exec = promisify(execFile);
export const MIN_SMOLVM_VERSION = "1.34.1";

export interface PrerequisiteCheck {
  name: string;
  ok: boolean;
  detail: string;
}

interface PrerequisiteProbes {
  platform: string;
  arch: string;
  nodeVersion: string;
  cli: string;
  cliVersion: (cli: string) => Promise<string>;
  loadNative: () => void;
  accessKvm: () => Promise<void>;
}

const probes: PrerequisiteProbes = {
  platform: process.platform,
  arch: process.arch,
  nodeVersion: process.versions.node,
  cli: process.env.PIBOX_SMOLVM_CLI ?? "smolvm",
  cliVersion: async (cli) => (await exec(cli, ["--version"], {
    timeout: 5_000, maxBuffer: 16 * 1024,
  })).stdout.trim(),
  loadNative: () => {
    // Pinned SDK 1.32.4 has no public native-load probe. This loads its local
    // engine and configures bundled assets without opening or starting a VM.
    const require = createRequire(import.meta.url);
    const native = require(join(dirname(require.resolve("smolmachines")), "native.js")) as {
      getNapiMachine(): unknown;
    };
    native.getNapiMachine();
  },
  accessKvm: () => access("/dev/kvm", constants.R_OK | constants.W_OK),
};

/** Read-only host checks, not a VM boot, network, or authenticated model test. */
export async function checkPrerequisites(overrides: Partial<PrerequisiteProbes> = {}): Promise<PrerequisiteCheck[]> {
  const probe = { ...probes, ...overrides };
  const checks: PrerequisiteCheck[] = [];
  const nodeMajor = Number(probe.nodeVersion.split(".")[0]);
  checks.push({ name: "Node.js", ok: nodeMajor >= 24,
    detail: `Found ${probe.nodeVersion}; Node.js 24+ is required.` });
  const supported = (probe.platform === "linux" && ["x64", "arm64"].includes(probe.arch)) ||
    (probe.platform === "darwin" && probe.arch === "arm64");
  checks.push({ name: "Host", ok: supported,
    detail: supported ? `${probe.platform}-${probe.arch}` :
      `No supported Pibox local engine for ${probe.platform}-${probe.arch}. Use glibc Linux x64/arm64 or Apple Silicon macOS.` });
  if (!supported) return checks;

  try {
    const version = await probe.cliVersion(probe.cli);
    const match = /^smolvm\s+(\d+)\.(\d+)\.(\d+)(?:\s.*)?$/.exec(version);
    const parts = match?.slice(1, 4).map(Number);
    const ok = parts !== undefined && (parts[0]! > 1 ||
      (parts[0] === 1 && (parts[1]! > 34 || (parts[1] === 34 && parts[2]! >= 1))));
    checks.push({ name: "smolVM CLI", ok, detail: ok ? `${probe.cli}: ${version}` :
      `${probe.cli} reported ${JSON.stringify(version)}; stable smolVM ${MIN_SMOLVM_VERSION}+ is required. Install/upgrade from https://github.com/smol-machines/smolvm/releases. Set PIBOX_SMOLVM_CLI to an absolute binary path if needed.` });
  } catch {
    checks.push({ name: "smolVM CLI", ok: false,
      detail: `Cannot run ${JSON.stringify(probe.cli)} --version (missing, failed, or timed out). Install smolVM ${MIN_SMOLVM_VERSION}+ from https://github.com/smol-machines/smolvm/releases and put it on PATH, or set PIBOX_SMOLVM_CLI to its absolute path. pi install does not install the CLI.` });
  }
  try {
    probe.loadNative();
    checks.push({ name: "Native SDK", ok: true, detail: "smolmachines local engine loads." });
  } catch {
    checks.push({ name: "Native SDK", ok: false,
      detail: `The smolmachines engine could not load for ${probe.platform}-${probe.arch}. Reinstall Pibox with npm optional dependencies enabled (do not use --omit=optional). For a local checkout, run npm install --include=optional in the Pibox directory, then restart Pi. Linux requires glibc. The CLI alone is not sufficient.` });
  }
  if (probe.platform === "linux") {
    try {
      await probe.accessKvm();
      checks.push({ name: "Virtualization", ok: true, detail: "/dev/kvm is readable/writable; VM boot has not been tested." });
    } catch {
      checks.push({ name: "Virtualization", ok: false,
        detail: "/dev/kvm is missing or not readable/writable. Enable KVM and grant this user access (commonly via the kvm group; log in again after membership changes). Containers need /dev/kvm passed through; VM hosts need nested virtualization." });
    }
  } else {
    checks.push({ name: "Virtualization", ok: true,
      detail: "Apple Silicon host; use the signed upstream smolVM release for Hypervisor.framework. VM boot/entitlements have not been tested." });
  }
  return checks;
}

export function formatPrerequisites(checks: PrerequisiteCheck[]): string {
  const ok = checks.every((check) => check.ok);
  return [ok ? "Pibox prerequisite checks passed (no VM boot or model request tested)." : "Pibox prerequisites are not satisfied:",
    ...checks.map((check) => `${check.ok ? "OK" : "FAIL"} ${check.name}: ${check.detail}`),
  ].join("\n");
}

export async function assertPrerequisites(): Promise<void> {
  const checks = await checkPrerequisites();
  if (checks.some((check) => !check.ok)) {
    throw new Error(`${formatPrerequisites(checks)}\nRun /pibox-doctor to check again. No VM was started.`);
  }
}
