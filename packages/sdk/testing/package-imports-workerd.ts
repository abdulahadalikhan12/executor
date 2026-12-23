import { build } from "esbuild";
import { execFile } from "node:child_process";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

export const runPackageImports = async () => {
  const dir = await mkdtemp(join(tmpdir(), "package-imports-"));
  try {
    await build({
      entryPoints: { host: fileURLToPath(new URL("./package-imports.ts", import.meta.url)) },
      outdir: dir,
      bundle: true,
      format: "esm",
      platform: "browser",
      conditions: ["workerd"],
      target: "es2023",
      external: ["node:*", "cloudflare:*"],
      loader: { ".wasm": "copy" },
      logLevel: "silent",
    });
    const assets = (await readdir(dir)).filter((file) => file.endsWith(".wasm"));
    const modules = [
      `(name = "host.js", esModule = embed "host.js")`,
      ...assets.map((file) => `(name = "${file}", wasm = embed "${file}")`),
    ];
    const config = join(dir, "config.capnp");
    await writeFile(
      config,
      `using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (
  services = [(name = "host", worker = (
    compatibilityDate = "2026-07-30",
    compatibilityFlags = ["nodejs_compat"],
    modules = [${modules.join(", ")}],
    bindings = [(name = "LOADER", workerLoader = ())],
  ))],
);`,
    );
    const workerd = fileURLToPath(new URL("../../../node_modules/.bin/workerd", import.meta.url));
    const { stdout, stderr } = await promisify(execFile)(workerd, [
      "test",
      "--experimental",
      config,
    ]);
    return stdout + stderr;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
};
