import type { TestFile } from "@executor-js/test-policy";

export default {
  id: "sdk-package-imports",
  kind: "invariant",
  tests: {
    "resolve-like-node": {
      title:
        "an app whose dependency maps #name imports in its package.json builds and runs with the targets Node would pick for workerd",
      invariant: "package-imports-resolve-like-node",
    },
  },
} as const satisfies TestFile;
