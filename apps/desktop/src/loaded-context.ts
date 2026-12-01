import { basename, isAbsolute, relative } from "node:path";
import {
	createUserInstructionConfigService,
	loadConfiguredAgentConfigs,
	type SkillConfig,
} from "@plinycode/core";
import type { ContextEntry, DesktopContext } from "./context-contracts";

/** Called before the worker redirects engine storage to its task directory. */
export async function loadDesktopContext(cwd: string) {
	const service = createUserInstructionConfigService({
		rules: { workspacePath: cwd },
		skills: { workspacePath: cwd, includePluginSkills: false },
		workflows: { directories: [] },
	});
	try {
		await service.start();
		const { configs, errors } = loadConfiguredAgentConfigs({
			workspaceRoot: cwd,
		});
		const scope = (path: string): ContextEntry["scope"] => {
			const child = relative(cwd, path);
			return child && !child.startsWith("..") && !isAbsolute(child)
				? "workspace"
				: "global";
		};
		const entries = (type: "skill" | "rule"): ContextEntry[] =>
			service.listRecords<SkillConfig>(type).map(({ filePath, item }) => ({
				name: item.name,
				path: filePath,
				scope: scope(filePath),
				description: item.description,
				disabled: item.disabled,
				warnings: item.warnings,
			}));
		const snapshot: DesktopContext = {
			cwd,
			agents: [
				...configs.map((config) => ({
					name: config.name,
					path: config.path!,
					scope: scope(config.path!),
					description: config.description,
				})),
				...errors.map(({ path, error }) => ({
					name: basename(path),
					path,
					scope: scope(path),
					error: error.message,
				})),
			],
			skills: entries("skill"),
			rules: entries("rule"),
		};
		return { service, configs, snapshot };
	} catch (error) {
		service.stop();
		throw error;
	}
}

/** Match by the loader's unique name so selection survives worktree creation. */
export function selectedAgentPrompt(
	context: Awaited<ReturnType<typeof loadDesktopContext>>,
	name: string | undefined,
	defaultPrompt: string,
) {
	if (!name) return defaultPrompt;
	const selected = context.configs.find((agent) => agent.name === name);
	if (!selected)
		throw new Error(
			`Custom agent "${name}" is unavailable. Select another agent or Generic Agent.`,
		);
	const instructions = selected.systemPrompt.trim();
	if (!instructions) return defaultPrompt;
	const end = defaultPrompt.search(/\n\s*\n/);
	return defaultPrompt.startsWith("You are Cline") && end >= 0
		? instructions + defaultPrompt.slice(end)
		: `${instructions}\n\n${defaultPrompt}`;
}
