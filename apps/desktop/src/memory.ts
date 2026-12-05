import { type MemoryScope, MemoryStore } from "@plinycode/core/memory";
import type { DesktopMemory, MemoryAction } from "./memory-contracts";

/** Electron main resolves the user's store before the worker redirects its engine home. */
export class DesktopMemories {
	readonly store = new MemoryStore();

	async handle(action: MemoryAction, cwd?: string): Promise<DesktopMemory> {
		const location = cwd ? await this.store.locate(cwd) : undefined;
		const scopes: MemoryScope[] = ["user"];
		if (location) scopes.push("repo");
		if (location?.groupFile) scopes.push("group");

		let scope: MemoryScope | undefined;
		switch (action.type) {
			case "saveMemory": {
				if (!scopes.includes(action.scope))
					throw new Error("Choose an available memory scope.");
				const result = await this.store.save(cwd, {
					scope: action.scope,
					text: action.text,
					type: action.scope === "user" ? "preference" : "convention",
					importance: "high",
					force: true,
				});
				scope = location
					? scopes.find(
							(candidate) =>
								this.store.fileFor(location, candidate) === result.file,
						)
					: "user";
				break;
			}
			case "editMemory":
				await this.store.edit(
					cwd,
					action.entryId,
					{ text: action.text },
					action.expectedText,
				);
				break;
			case "removeMemory": {
				const entry = (await this.store.entries(cwd)).find(
					(item) => item.id === action.entryId,
				);
				if (
					!entry ||
					!(await this.store.remove(cwd, entry.scope, {
						texts: [entry.text],
						topicFiles: [],
						exactText: action.expectedText,
					}))
				)
					throw new Error(
						"This memory changed. Refresh the list and try again.",
					);
				break;
			}
		}
		const entries = (await this.store.entries(cwd)).map(
			({ id, scope, text }) => ({ id, scope, text }),
		);
		return { scopes, entries, scope };
	}
}
