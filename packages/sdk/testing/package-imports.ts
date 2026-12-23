import { createApp, InMemoryFileSystem } from "@cloudflare/worker-bundler";
import type { ExportedHandler, WorkerLoader } from "@cloudflare/workers-types";
import { deepStrictEqual, match } from "node:assert";
import { packageImports } from "../src/package-imports.ts";

const exporting = (value: string) => `export default ${JSON.stringify(value)};`;

const source: Readonly<Record<string, string>> = {
  "package.json": JSON.stringify({ imports: { "#shared": "./src/shared.js" } }),
  "src/shared.js": exporting("the app's own"),
  "node_modules/validating/package.json": JSON.stringify({
    exports: "./dist/index.mjs",
    imports: {
      "#validator": {
        workerd: "./dist/validator/cfworker.mjs",
        default: "./dist/validator/ajv.mjs",
      },
      "#fallback": { node: "./dist/validator/ajv.mjs", default: "./dist/fallback.mjs" },
      "#parts/*": "./dist/parts/*.mjs",
      "#parts/special/*": "./dist/special/*.mjs",
      "#parts/private/*": null,
      "#blocked": { workerd: null, default: "./dist/fallback.mjs" },
      "#dependency": "inner",
      "#lost": "./dist/lost.mjs",
      "#native": { node: "./dist/native.mjs" },
    },
  }),
  "node_modules/validating/dist/index.mjs": `
    import validator from "#validator";
    import fallback from "#fallback";
    import part from "#parts/deep/one";
    import special from "#parts/special/two";
    import dependency from "#dependency";
    const optional = await import("#native").catch(() => import("#lost")).catch(() => "caught");
    export default { validator, fallback, part, special, dependency, optional };`,
  "node_modules/validating/dist/private.mjs": `export { default } from "#parts/private/key";`,
  "node_modules/validating/dist/blocked.mjs": `export { default } from "#blocked";`,
  "node_modules/validating/dist/losing.mjs": `export { default } from "#lost";`,
  "node_modules/validating/dist/validator/cfworker.mjs": exporting("cfworker"),
  "node_modules/validating/dist/validator/ajv.mjs": exporting("ajv"),
  "node_modules/validating/dist/fallback.mjs": exporting("fallback"),
  "node_modules/validating/dist/parts/deep/one.mjs": exporting("one"),
  "node_modules/validating/dist/parts/private/key.mjs": exporting("private"),
  "node_modules/validating/dist/special/two.mjs": exporting("two"),
  "node_modules/inner/package.json": JSON.stringify({
    exports: "./index.mjs",
    imports: { "#validator": "./own.mjs" },
  }),
  "node_modules/inner/index.mjs": `export { default } from "#validator";`,
  "node_modules/inner/own.mjs": exporting("inner's own"),
};

const compile = (worker: string) => {
  const files = new InMemoryFileSystem({ ...source, "worker.js": worker });
  return createApp({
    files,
    installDependencies: false,
    server: "worker.js",
    conditions: ["workerd", "worker"],
    __dangerouslyUseEsBuildPluginsDoNotUseOrYouWillBeFired: [packageImports(files)],
  });
};

const refusal = (worker: string) =>
  compile(worker).then(
    () => "it built",
    (error: unknown) => String(error),
  );

export default {
  async test(_, { LOADER }) {
    const built = await compile(`
      import shared from "#shared";
      import validating from "validating";
      export default { fetch: () => Response.json({ shared, ...validating }) };`);
    const worker = LOADER.get("package-imports", () => ({
      compatibilityDate: "2026-07-30",
      mainModule: built.mainModule,
      modules: built.modules,
    }));
    const answer = await worker.getEntrypoint().fetch("https://app.internal/");
    deepStrictEqual(await answer.json(), {
      shared: "the app's own",
      validator: "cfworker",
      fallback: "fallback",
      part: "one",
      special: "two",
      dependency: "inner's own",
      optional: "caught",
    });
    for (const [file, specifier] of [
      ["private", "#parts/private/key"],
      ["blocked", "#blocked"],
    ])
      match(
        await refusal(`import "./node_modules/validating/dist/${file}.mjs";`),
        new RegExp(
          `"${specifier}" matches nothing in the "imports" of node_modules/validating/package\\.json`,
        ),
      );
    match(
      await refusal(`import "./node_modules/validating/dist/losing.mjs";`),
      /"#lost" in node_modules\/validating\/package\.json names \.\/dist\/lost\.mjs/,
    );
  },
} satisfies ExportedHandler<{ LOADER: WorkerLoader }>;
