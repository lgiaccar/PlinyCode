import path from "node:path"
import { configDefaults, defineConfig } from "vitest/config"
// bun:test and mocha files that live under the include directories below. Vitest
// cannot filter by import, so scripts/check-test-discovery.ts generates this list
// (`--write`) and `bun run test:discovery` fails when it drifts.
import vitestExclude from "./vitest.exclude.json"

// Vitest config for the extension's vitest-native suites (SDK adapter, model
// catalog, controller handlers, shared helpers). A `*.test.ts` file belongs to
// this runner iff it imports from "vitest"; files importing "bun:test" run under
// `test:unit` and files importing "mocha" under `test:integration`.
export default defineConfig({
	test: {
		// Directory globs, not a file list: a new vitest file under one of these
		// directories runs without touching this config. A vitest file elsewhere
		// is caught by `bun run test:discovery`.
		include: [
			"src/sdk/**/*.test.ts",
			"src/hosts/**/*.test.ts",
			"src/shared/**/*.test.ts",
			"src/core/**/*.test.ts",
			"src/services/**/*.test.ts",
		],
		exclude: [...configDefaults.exclude, ...vitestExclude],
		environment: "node",
		setupFiles: ["./src/test/vitest-setup.ts"],
		// Several suites lazily `await import()` their subject inside the first test
		// (needed so vi.mock factories apply first). That import pulls in heavy
		// workspace packages (@plinycode/core/@plinycode/llms/@plinycode/shared), and on loaded
		// CI runners the first test in a file can blow past the 5s default and flake
		// (seen in catalog.test.ts and resolveModelInfo.test.ts). Raise the per-test
		// timeout so import cost attributed to the first test doesn't cause flakes.
		testTimeout: 20000,
		// A run that finds no tests is a discovery bug (bad glob, stale exclude),
		// not a pass.
		passWithNoTests: false,
	},
	resolve: {
		alias: {
			"@plinycode/core/memory": path.resolve(__dirname, "node_modules/@plinycode/core/dist/memory/index.js"),
			"@plinycode/shared/node": path.resolve(__dirname, "node_modules/@plinycode/shared/dist/node.js"),
			"@plinycode/core/pliny-router": path.resolve(__dirname, "node_modules/@plinycode/core/dist/pliny-router/index.js"),
			"@plinycode/core": path.resolve(__dirname, "src/test/cline-core-vitest-stub.ts"),
			"@plinycode/llms": path.resolve(__dirname, "node_modules/@plinycode/llms/dist/index.js"),
			// Map @plinycode/shared subpath exports explicitly. The bare "@plinycode/shared"
			// alias below does not cover subpaths (e.g. "@plinycode/shared/storage"), and
			// Vite's fallback Node resolution does not read the package `exports` map
			// here, so subpath imports fail with "Cannot find package". Keep the more
			// specific subpath alias(es) before the bare package alias.
			"@plinycode/shared/storage": path.resolve(__dirname, "node_modules/@plinycode/shared/dist/storage/index.js"),
			"@plinycode/shared/db": path.resolve(__dirname, "node_modules/@plinycode/shared/dist/db/index.js"),
			"@plinycode/shared": path.resolve(__dirname, "node_modules/@plinycode/shared/dist/index.js"),
			vscode: path.resolve(__dirname, "src/test/vscode-vitest-stub.ts"),
			"@": path.resolve(__dirname, "src"),
			"@core": path.resolve(__dirname, "src/core"),
			"@generated": path.resolve(__dirname, "src/generated"),
			"@hosts": path.resolve(__dirname, "src/hosts"),
			"@integrations": path.resolve(__dirname, "src/integrations"),
			"@services": path.resolve(__dirname, "src/services"),
			"@shared/proto/cline/common": path.resolve(__dirname, "src/shared/proto/cline/common.ts"),
			"@shared/proto/cline/models": path.resolve(__dirname, "src/shared/proto/cline/models.ts"),
			"@shared/proto": path.resolve(__dirname, "src/shared/proto"),
			"@shared": path.resolve(__dirname, "src/shared"),
			"@utils": path.resolve(__dirname, "src/utils"),
			"@packages": path.resolve(__dirname, "src/packages"),
		},
	},
})
