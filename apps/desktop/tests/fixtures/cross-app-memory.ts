// The extension's cross-app test drives the Desktop adapter in a separate Bun process.
import { randomUUID } from "node:crypto";
import { actionSchema } from "../../src/contracts";
import { DesktopMemories } from "../../src/memory";
import { prepareDesktopMemory } from "../../src/worker-memory";

const [cwd, directory, request] = process.argv.slice(2);
const memories = new DesktopMemories();
if (request === "capture") {
	const selected = await prepareDesktopMemory({
		root: memories.store.rootDir,
		cwd,
		directory,
		sessionId: randomUUID(),
		query: "What conventions apply?",
	});
	console.log(JSON.stringify(selected));
} else {
	const action = actionSchema.parse(JSON.parse(request));
	if (action.type !== "saveMemory" && action.type !== "removeMemory")
		throw new Error("Unsupported fixture action.");
	console.log(JSON.stringify(await memories.handle(action, cwd)));
}
