import type { InMemoryFileSystem } from "@cloudflare/worker-bundler";
import type { ImportKind, Plugin } from "esbuild";

const record = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

const enclosingPackage = (files: InMemoryFileSystem, directory: string) => {
  const parts = directory.split("/").filter((part) => part !== "");
  for (;;) {
    const root = parts.join("/");
    const manifest = files.read(root === "" ? "package.json" : `${root}/package.json`);
    if (manifest !== null) return { root, manifest: record(JSON.parse(manifest)) };
    const last = parts.pop();
    if (last === undefined || last === "node_modules") return undefined;
  }
};

const conditional = (
  target: unknown,
  conditions: ReadonlySet<string>,
): string | null | undefined => {
  if (typeof target === "string" || target === null) return target;
  if (Array.isArray(target))
    return target
      .map((option) => conditional(option, conditions))
      .find((chosen) => typeof chosen === "string");
  return Object.entries(record(target) ?? {})
    .filter(([condition]) => conditions.has(condition))
    .map(([, option]) => conditional(option, conditions))
    .find((chosen) => chosen !== undefined);
};

// https://nodejs.org/api/esm.html#resolution-algorithm-specification
const importTarget = (
  imports: Record<string, unknown>,
  specifier: string,
  conditions: ReadonlySet<string>,
) => {
  if (!specifier.includes("*") && Object.hasOwn(imports, specifier))
    return conditional(imports[specifier], conditions);
  const [best] = Object.keys(imports)
    .flatMap((key) => {
      const [prefix, suffix, ...more] = key.split("*");
      return prefix !== undefined &&
        suffix !== undefined &&
        more.length === 0 &&
        specifier !== prefix &&
        specifier.length >= key.length &&
        specifier.startsWith(prefix) &&
        specifier.endsWith(suffix)
        ? [{ key, prefix, suffix }]
        : [];
    })
    .sort((a, b) => b.prefix.length - a.prefix.length || b.key.length - a.key.length);
  if (best === undefined) return undefined;
  const matched = specifier.slice(best.prefix.length, specifier.length - best.suffix.length);
  return conditional(imports[best.key], conditions)?.replaceAll("*", () => matched);
};

const scriptConditions: { readonly [kind in ImportKind]?: string } = {
  "import-statement": "import",
  "dynamic-import": "import",
  "require-call": "require",
  "require-resolve": "require",
};

export const packageImports = (files: InMemoryFileSystem): Plugin => ({
  name: "executor-package-imports",
  setup(build) {
    build.onResolve({ filter: /^#/ }, async (args) => {
      const kind = scriptConditions[args.kind];
      const own = kind === undefined ? undefined : enclosingPackage(files, args.resolveDir);
      if (kind === undefined || own === undefined) return undefined;
      const manifest = own.root === "" ? "package.json" : `${own.root}/package.json`;
      const refuse = (text: string) =>
        args.kind === "import-statement"
          ? { errors: [{ text }] }
          : { path: args.path, external: true, warnings: [{ text }] };
      const target = importTarget(
        record(own.manifest?.imports) ?? {},
        args.path,
        new Set([...(build.initialOptions.conditions ?? []), kind, "default"]),
      );
      if (typeof target !== "string" || target.startsWith("#"))
        return refuse(`"${args.path}" matches nothing in the "imports" of ${manifest}.`);
      const resolved = await build.resolve(target, {
        kind: args.kind,
        importer: manifest,
        namespace: args.namespace,
        resolveDir: own.root,
        with: args.with,
      });
      if (resolved.errors.length > 0)
        return refuse(resolved.errors.map(({ text }) => text).join("\n"));
      if (resolved.external && target.startsWith("./") && !target.endsWith(".wasm"))
        return refuse(`"${args.path}" in ${manifest} names ${target}, which the package lacks.`);
      return {
        path: resolved.path,
        namespace: resolved.namespace,
        external: resolved.external,
        sideEffects: resolved.sideEffects,
        suffix: resolved.suffix,
        pluginData: resolved.pluginData,
        warnings: resolved.warnings,
      };
    });
  },
});
