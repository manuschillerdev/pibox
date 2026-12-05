import { createRequire, Module } from "node:module";
import { dirname, join } from "node:path";

/** Load the pinned SDK's local engine without starting or opening a machine. */
export function prepareSmolvmNative(): void {
  const require = createRequire(import.meta.url);
  // Bun's compiled executable cannot resolve this SDK's bare default export,
  // or a platform package whose main is a .node file. Explicit files work.
  const dist = process.versions.bun
    ? join(dirname(require.resolve("smolmachines/package.json")), "dist")
    : dirname(require.resolve("smolmachines"));
  if (process.versions.bun) {
    const bindingPath = join(dist, "binding.js");
    if (!require.cache[bindingPath]) {
      const assets = require(join(dist, "assets.js")) as {
        PLATFORM_PACKAGES: Record<string, string>;
      };
      const name = assets.PLATFORM_PACKAGES[`${process.platform}-${process.arch}`];
      if (!name) throw new Error(`No smolmachines local engine for ${process.platform}-${process.arch}`);
      const packagePath = require.resolve(`${name}/package.json`);
      const manifest = require(packagePath) as { main: string };
      const binding: unknown = require(join(dirname(packagePath), manifest.main));
      // Seed only the SDK wrapper's exact cache entry. Its normal native loader
      // still owns runtime assets/hardening. No symlinks, environment overrides,
      // package edits, or process-wide resolver patches are needed.
      const wrapper = new Module(bindingPath);
      wrapper.filename = bindingPath;
      wrapper.exports = binding;
      wrapper.loaded = true;
      require.cache[bindingPath] = wrapper;
    }
  }
  const native = require(join(dist, "native.js")) as { getNapiMachine(): unknown };
  native.getNapiMachine();
}
