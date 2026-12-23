import { expect } from "@effect/vitest";
import { property, tests } from "@executor-js/lab";
import { Effect } from "effect";
import { runPackageImports } from "../testing/package-imports-workerd.ts";
import declarations from "./package-imports.verifies.ts";

tests(declarations, {
  "resolve-like-node": property(
    {},
    () =>
      Effect.gen(function* () {
        const log = yield* Effect.promise(() =>
          runPackageImports().catch((error: unknown) => String(error)),
        );
        expect(log).toContain("[ PASS ] host");
      }),
    { runs: 1 },
  ),
});
