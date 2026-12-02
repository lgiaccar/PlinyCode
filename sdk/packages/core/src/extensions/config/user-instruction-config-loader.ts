import { readdir, readFile, realpath, stat } from "node:fs/promises";
import {
	basename,
	dirname,
	extname,
	isAbsolute,
	join,
	relative,
	resolve,
	sep,
} from "node:path";
import { stripUtf8Bom } from "@plinycode/shared";
import {
	AGENTS_RULES_FILE_NAME,
	RULES_CONFIG_DIRECTORY_NAME,
	resolveExternalWorkspaceRulesConfigPaths,
	resolveGlobalAgentsRulesPath,
	resolveRulesConfigSearchPaths as resolveRulesConfigSearchPathsFromShared,
	resolveSkillsConfigSearchPaths as resolveSkillsConfigSearchPathsFromShared,
	resolveWorkflowsConfigSearchPaths as resolveWorkflowsConfigSearchPathsFromShared,
	SKILLS_CONFIG_DIRECTORY_NAME,
	WORKFLOWS_CONFIG_DIRECTORY_NAME,
} from "@plinycode/shared/storage";
import YAML from "yaml";
import {
	type AgentPluginPackageSkill,
	parseAgentSkillMarkdown,
} from "../agent-plugin";
import { resolveAgentPluginSkillDirectories } from "../plugin/plugin-config-loader";
import {
	discoverNestedGuideFiles,
	isNestedGuideFile,
	nestedGuideRule,
} from "./nested-guides";
import {
	type UnifiedConfigDefinition,
	type UnifiedConfigFileCandidate,
	type UnifiedConfigFileContext,
	UnifiedConfigFileWatcher,
	type UnifiedConfigWatcherEvent,
} from "./unified-config-file-watcher";

const SKILL_FILE_NAME = "SKILL.md";
const MANAGED_PLUGIN_MANIFEST_FILE_NAME = "managed.json";
/**
 * Single-file skills: a `.md`/`.mdc` file placed directly in a skills
 * directory (`.cursor/skills/git-worktrees.mdc`) instead of the
 * `<name>/SKILL.md` layout. Named after the file.
 */
const FLAT_SKILL_EXTENSIONS = new Set([".md", ".mdc"]);
const FLAT_SKILL_IGNORED_NAMES = new Set([
	"readme",
	"index",
	"agents",
	"claude",
]);

function isFlatSkillFile(fileName: string): boolean {
	const extension = extname(fileName).toLowerCase();
	return (
		fileName !== SKILL_FILE_NAME &&
		FLAT_SKILL_EXTENSIONS.has(extension) &&
		!FLAT_SKILL_IGNORED_NAMES.has(basename(fileName, extension).toLowerCase())
	);
}

const MARKDOWN_EXTENSIONS = new Set([".md", ".markdown", ".txt"]);
/** Rules also accept Cursor's `.mdc` rule files. */
const RULE_EXTENSIONS = new Set([...MARKDOWN_EXTENSIONS, ".mdc"]);
/** Extension-less single-file rule sets recognized at the workspace root. */
const RULE_FILE_NAMES = new Set([
	".clinerules",
	".cursorrules",
	".windsurfrules",
]);
/**
 * Rule directories owned by other agents that allow nested sub-directories
 * (`.cursor/rules/frontend/*.mdc`, `.github/instructions/api/*.instructions.md`).
 * Cline's own `.clinerules` stays flat because its sub-directories hold
 * workflows, hooks and skills.
 */
const NESTED_RULE_DIRECTORY_SUFFIXES = [
	join(".cursor", "rules"),
	join(".github", "instructions"),
];
const MAX_NESTED_RULE_DEPTH = 4;

export {
	RULES_CONFIG_DIRECTORY_NAME,
	SKILLS_CONFIG_DIRECTORY_NAME,
	WORKFLOWS_CONFIG_DIRECTORY_NAME,
};

export interface ParseMarkdownFrontmatterResult {
	data: Record<string, unknown>;
	body: string;
	hadFrontmatter: boolean;
	parseError?: string;
}

export interface SkillConfig {
	name: string;
	description?: string;
	disabled?: boolean;
	instructions: string;
	frontmatter: Record<string, unknown>;
	/** Problems that load the skill but weaken it, shown in the Skills panel. */
	warnings?: string[];
	source?: {
		type: "agent-plugin";
		pluginName: string;
		pluginRoot: string;
		skillRoot: string;
		filePath: string;
	};
}

export interface RuleConfig {
	name: string;
	disabled?: boolean;
	instructions: string;
	frontmatter: Record<string, unknown>;
}

export interface WorkflowConfig {
	name: string;
	disabled?: boolean;
	description?: string;
	instructions: string;
	frontmatter: Record<string, unknown>;
}

export type UserInstructionConfigType = "skill" | "rule" | "workflow";

export type UserInstructionConfig = SkillConfig | RuleConfig | WorkflowConfig;

export type UserInstructionConfigWatcher = UnifiedConfigFileWatcher<
	UserInstructionConfigType,
	UserInstructionConfig
>;

export type UserInstructionConfigWatcherEvent = UnifiedConfigWatcherEvent<
	UserInstructionConfigType,
	UserInstructionConfig
>;

export interface CreateInstructionWatcherOptions {
	debounceMs?: number;
	emitParseErrors?: boolean;
}

export interface CreateSkillsConfigDefinitionOptions {
	directories?: ReadonlyArray<string>;
	workspacePath?: string;
	includePluginSkills?: boolean;
	pluginSkillDirectories?: ReadonlyArray<string>;
	agentPluginSkills?: ReadonlyArray<AgentPluginPackageSkill>;
	pluginPaths?: ReadonlyArray<string>;
	cwd?: string;
}

export interface CreateRulesConfigDefinitionOptions {
	directories?: ReadonlyArray<string>;
	workspacePath?: string;
}

export interface CreateWorkflowsConfigDefinitionOptions {
	directories?: ReadonlyArray<string>;
	workspacePath?: string;
}

function normalizeName(name: string): string {
	return name.trim().toLowerCase();
}

function isIgnorableDirectoryError(error: unknown): boolean {
	const nodeError = error as NodeJS.ErrnoException;
	return (
		nodeError?.code === "ENOENT" ||
		// ENOTDIR: a path component is a file, e.g. `.clinerules/workflows`
		// when `.clinerules` is a legacy single-file ruleset. Treat it like a
		// missing directory instead of aborting the whole config scan.
		nodeError?.code === "ENOTDIR" ||
		nodeError?.code === "EACCES" ||
		nodeError?.code === "EPERM" ||
		nodeError?.code === "ELOOP"
	);
}

function isMarkdownFile(fileName: string): boolean {
	return MARKDOWN_EXTENSIONS.has(extname(fileName).toLowerCase());
}

function isRuleFile(fileName: string): boolean {
	return (
		RULE_FILE_NAMES.has(fileName) ||
		RULE_EXTENSIONS.has(extname(fileName).toLowerCase())
	);
}

function allowsNestedRules(directoryPath: string): boolean {
	const normalized = resolve(directoryPath);
	return NESTED_RULE_DIRECTORY_SUFFIXES.some((suffix) =>
		normalized.endsWith(`${sep}${suffix}`),
	);
}

function dedupeDirectoryPaths(directories: ReadonlyArray<string>): string[] {
	const deduped: string[] = [];
	const seen = new Set<string>();
	for (const directory of directories) {
		const normalized = resolve(directory);
		if (seen.has(normalized)) {
			continue;
		}
		seen.add(normalized);
		deduped.push(directory);
	}
	return deduped;
}

function resolveSkillDirectories(
	options?: CreateSkillsConfigDefinitionOptions,
): string[] {
	const directories = [
		...(options?.directories ??
			resolveSkillsConfigSearchPaths(options?.workspacePath)),
	];
	if (options?.pluginSkillDirectories) {
		directories.push(...options.pluginSkillDirectories);
	} else if (options?.includePluginSkills) {
		directories.push(
			...resolveAgentPluginSkillDirectories({
				pluginPaths: options.pluginPaths,
				workspacePath: options.workspacePath,
				cwd: options.cwd ?? options.workspacePath,
			}),
		);
	}
	if (options?.agentPluginSkills) {
		directories.push(
			...options.agentPluginSkills.map((skill) => skill.directoryPath),
		);
	}
	return dedupeDirectoryPaths(directories);
}

function isPathWithin(parentPath: string, childPath: string): boolean {
	const relativePath = relative(parentPath, childPath);
	return (
		relativePath === "" ||
		(!relativePath.startsWith("..") && !isAbsolute(relativePath))
	);
}

async function discoverAgentPluginSkillFile(
	skill: AgentPluginPackageSkill,
): Promise<ReadonlyArray<UnifiedConfigFileCandidate>> {
	try {
		const [pluginRoot, skillRoot, filePath] = await Promise.all([
			realpath(skill.pluginRoot),
			realpath(skill.directoryPath),
			realpath(skill.filePath),
		]);
		if (
			pluginRoot !== resolve(skill.pluginRoot) ||
			!isPathWithin(pluginRoot, skillRoot) ||
			!isPathWithin(pluginRoot, filePath) ||
			!(await stat(skillRoot)).isDirectory() ||
			!(await stat(filePath)).isFile()
		) {
			return [];
		}
		return [
			{
				directoryPath: skill.directoryPath,
				fileName: SKILL_FILE_NAME,
				filePath,
			},
		];
	} catch (error) {
		if (isIgnorableDirectoryError(error)) {
			return [];
		}
		throw error;
	}
}

async function discoverManagedPluginRoots(
	clineDirectoryPath: string,
): Promise<string[]> {
	try {
		const entries = await readdir(clineDirectoryPath, { withFileTypes: true });
		const pluginRoots: string[] = [];
		for (const entry of entries) {
			if (!entry.isDirectory()) {
				continue;
			}
			const pluginRoot = join(clineDirectoryPath, entry.name);
			const manifestPath = join(pluginRoot, MANAGED_PLUGIN_MANIFEST_FILE_NAME);
			try {
				const content = await readFile(manifestPath, "utf8");
				const parsed = JSON.parse(content) as unknown;
				if (parsed && typeof parsed === "object") {
					pluginRoots.push(pluginRoot);
				}
			} catch (error) {
				if (isIgnorableDirectoryError(error)) {
					continue;
				}
				const nodeError = error as NodeJS.ErrnoException;
				if (nodeError?.name === "SyntaxError") {
					continue;
				}
				throw error;
			}
		}
		return pluginRoots.sort((a, b) => a.localeCompare(b));
	} catch (error) {
		if (isIgnorableDirectoryError(error)) {
			return [];
		}
		throw error;
	}
}

function parseMarkdownFrontmatter(
	content: string,
): ParseMarkdownFrontmatterResult {
	// Strip a leading UTF-8 BOM (e.g. added by Windows Notepad's "UTF-8 with BOM" encoding),
	// which Node's `utf-8` decoding does not strip on its own. Without this the frontmatter
	// regex below never matches a file that starts with "\uFEFF---" (see cline/cline#12151).
	const normalizedContent = stripUtf8Bom(content);

	const frontmatterRegex = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/;
	const match = normalizedContent.match(frontmatterRegex);
	if (!match) {
		return { data: {}, body: normalizedContent, hadFrontmatter: false };
	}

	const [, yamlContent, body] = match;
	try {
		const parsed = YAML.parse(yamlContent);
		const data =
			parsed && typeof parsed === "object" && !Array.isArray(parsed)
				? (parsed as Record<string, unknown>)
				: {};
		return { data, body, hadFrontmatter: true };
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		return {
			data: {},
			body: normalizedContent,
			hadFrontmatter: true,
			parseError: message,
		};
	}
}

function parseStringField(
	value: unknown,
	fieldName: string,
	isRequired: boolean,
): string | undefined {
	if (value === undefined || value === null) {
		if (isRequired) {
			throw new Error(`Missing required frontmatter field '${fieldName}'.`);
		}
		return undefined;
	}
	if (typeof value !== "string") {
		throw new Error(`Frontmatter field '${fieldName}' must be a string.`);
	}
	const normalized = value.trim();
	if (!normalized && isRequired) {
		throw new Error(`Frontmatter field '${fieldName}' cannot be empty.`);
	}
	return normalized || undefined;
}

function parseBooleanField(
	value: unknown,
	fieldName: string,
): boolean | undefined {
	if (value === undefined || value === null) {
		return undefined;
	}
	if (typeof value !== "boolean") {
		throw new Error(`Frontmatter field '${fieldName}' must be a boolean.`);
	}
	return value;
}

function isExternalWorkspaceRule(
	filePath: string,
	workspacePath: string,
): boolean {
	const resolvedFile = resolve(filePath);
	return Object.values(resolveExternalWorkspaceRulesConfigPaths(workspacePath))
		.flat()
		.some((rootPath) => isPathWithin(resolve(rootPath), resolvedFile));
}

function resolveRuleFallbackName(
	context: UnifiedConfigFileContext<"rule">,
	workspacePath?: string,
): string {
	const fileName = basename(context.filePath);
	if (
		workspacePath &&
		isExternalWorkspaceRule(context.filePath, workspacePath)
	) {
		// Another agent's rule file (Copilot, Cursor, Windsurf): name it by its
		// workspace path so it never collides with a same-named Cline rule and
		// the model can tell where the guidance came from.
		return relative(workspacePath, context.filePath).split(sep).join("/");
	}
	if (fileName.toLowerCase() !== AGENTS_RULES_FILE_NAME.toLowerCase()) {
		return basename(context.filePath, extname(context.filePath));
	}

	if (
		workspacePath &&
		resolve(context.filePath) === resolve(workspacePath, AGENTS_RULES_FILE_NAME)
	) {
		return "Workspace AGENTS.md";
	}

	if (resolve(context.filePath) === resolve(resolveGlobalAgentsRulesPath())) {
		return "Global AGENTS.md";
	}

	return basename(context.filePath, extname(context.filePath));
}

export function parseSkillConfigFromMarkdown(
	content: string,
	fallbackName: string,
): SkillConfig {
	const { data, body, parseError } = parseMarkdownFrontmatter(content);
	if (parseError) {
		throw new Error(`Failed to parse YAML frontmatter: ${parseError}`);
	}
	const instructions = body.trim();
	if (!instructions) {
		throw new Error("Missing instructions body in skill file.");
	}
	const parsedName = parseStringField(data.name, "name", false);
	const name = parsedName ?? fallbackName.trim();
	if (!name) {
		throw new Error("Missing skill name.");
	}

	const description = parseStringField(data.description, "description", false);
	const warnings = describeSkillWarnings(name, description, fallbackName);

	return {
		name,
		description,
		disabled:
			parseBooleanField(data.disabled, "disabled") ??
			(parseBooleanField(data.enabled, "enabled") === false ? true : undefined),
		instructions,
		frontmatter: data,
		...(warnings.length > 0 ? { warnings } : {}),
	};
}

/**
 * What a skill file gets wrong without failing to load. The model picks a
 * skill by its name and description alone, so a missing description leaves it
 * guessing, and a `name:` that differs from the folder is the name the model
 * and slash commands know the skill by.
 */
function describeSkillWarnings(
	name: string,
	description: string | undefined,
	folderName: string,
): string[] {
	const warnings: string[] = [];
	if (!description?.trim()) {
		warnings.push(
			"No description in the frontmatter: the model sees only the name, so it cannot tell when to use this skill.",
		);
	}
	const folder = folderName.trim();
	if (folder && normalizeName(name) !== normalizeName(folder)) {
		warnings.push(
			`Its name "${name}" differs from "${folder}": the model and slash commands know it as "${name}".`,
		);
	}
	return warnings;
}

/**
 * Line-based `key: value` fallback for rule frontmatter that is not valid YAML.
 * Cursor writes unquoted globs such as `globs: *.ts, src/**`, which YAML reads
 * as an alias and rejects; dropping the whole rule over that would silently
 * hide it from the model.
 */
function parseLenientFrontmatter(content: string): {
	data: Record<string, unknown>;
	body: string;
} | null {
	const match = stripUtf8Bom(content).match(
		/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/,
	);
	if (!match) {
		return null;
	}
	const [, frontmatter, body] = match;
	const data: Record<string, unknown> = {};
	for (const line of frontmatter.split(/\r?\n/)) {
		const entry = line.match(/^([A-Za-z_][\w-]*)\s*:\s*(.*)$/);
		if (!entry) {
			continue;
		}
		const raw = entry[2].trim().replace(/^(["'])(.*)\1$/, "$2");
		data[entry[1]] = raw === "true" ? true : raw === "false" ? false : raw;
	}
	return { data, body };
}

export function parseRuleConfigFromMarkdown(
	content: string,
	fallbackName: string,
): RuleConfig {
	const parsed = parseMarkdownFrontmatter(content);
	let { data, body } = parsed;
	if (parsed.parseError) {
		const lenient = parseLenientFrontmatter(content);
		if (!lenient) {
			throw new Error(`Failed to parse YAML frontmatter: ${parsed.parseError}`);
		}
		({ data, body } = lenient);
	}
	const instructions = body.trim();
	if (!instructions) {
		throw new Error("Missing instructions body in rule file.");
	}
	const name =
		parseStringField(data.name, "name", false) ?? fallbackName.trim();
	if (!name) {
		throw new Error("Missing rule name.");
	}
	return {
		name,
		disabled:
			parseBooleanField(data.disabled, "disabled") ??
			(parseBooleanField(data.enabled, "enabled") === false ? true : undefined),
		instructions,
		frontmatter: data,
	};
}

export function parseWorkflowConfigFromMarkdown(
	content: string,
	fallbackName: string,
): WorkflowConfig {
	const { data, body, parseError } = parseMarkdownFrontmatter(content);
	if (parseError) {
		throw new Error(`Failed to parse YAML frontmatter: ${parseError}`);
	}
	const instructions = body.trim();
	if (!instructions) {
		throw new Error("Missing instructions body in workflow file.");
	}
	const name =
		parseStringField(data.name, "name", false) ?? fallbackName.trim();
	if (!name) {
		throw new Error("Missing workflow name.");
	}
	return {
		name,
		disabled:
			parseBooleanField(data.disabled, "disabled") ??
			(parseBooleanField(data.enabled, "enabled") === false ? true : undefined),
		instructions,
		frontmatter: data,
	};
}

export function resolveSkillsConfigSearchPaths(
	workspacePath?: string,
): string[] {
	return resolveSkillsConfigSearchPathsFromShared(workspacePath);
}

export function resolveRulesConfigSearchPaths(
	workspacePath?: string,
): string[] {
	return resolveRulesConfigSearchPathsFromShared(workspacePath);
}

export function resolveWorkflowsConfigSearchPaths(
	workspacePath?: string,
): string[] {
	return resolveWorkflowsConfigSearchPathsFromShared(workspacePath);
}

async function discoverSkillFiles(
	directoryPath: string,
): Promise<ReadonlyArray<UnifiedConfigFileCandidate>> {
	if (basename(directoryPath) === ".cline") {
		const pluginRoots = await discoverManagedPluginRoots(directoryPath);
		const nestedCandidates = await Promise.all(
			pluginRoots.map((pluginRoot) =>
				discoverSkillFiles(join(pluginRoot, SKILLS_CONFIG_DIRECTORY_NAME)),
			),
		);
		return nestedCandidates.flat();
	}

	try {
		const entries = await readdir(directoryPath, { withFileTypes: true });
		const candidates: UnifiedConfigFileCandidate[] = [];
		for (const entry of entries) {
			if (
				entry.isFile() &&
				(entry.name === SKILL_FILE_NAME || isFlatSkillFile(entry.name))
			) {
				candidates.push({
					directoryPath,
					fileName: entry.name,
					filePath: join(directoryPath, entry.name),
				});
				continue;
			}
			const entryPath = join(directoryPath, entry.name);
			const isDirectory =
				entry.isDirectory() ||
				(entry.isSymbolicLink() &&
					(await stat(entryPath)
						.then((entryStat) => entryStat.isDirectory())
						.catch((error) => {
							if (isIgnorableDirectoryError(error)) {
								return false;
							}
							throw error;
						})));
			if (isDirectory) {
				candidates.push({
					directoryPath: entryPath,
					fileName: SKILL_FILE_NAME,
					filePath: join(entryPath, SKILL_FILE_NAME),
				});
			}
		}
		return candidates;
	} catch (error) {
		if (isIgnorableDirectoryError(error)) {
			return [];
		}
		throw error;
	}
}

async function discoverNestedRuleFiles(
	directoryPath: string,
	depth: number,
): Promise<UnifiedConfigFileCandidate[]> {
	const entries = await readdir(directoryPath, { withFileTypes: true });
	const candidates: UnifiedConfigFileCandidate[] = [];
	for (const entry of entries) {
		const entryPath = join(directoryPath, entry.name);
		if (entry.isFile() && isRuleFile(entry.name)) {
			candidates.push({
				directoryPath,
				fileName: entry.name,
				filePath: entryPath,
			});
		} else if (entry.isDirectory() && depth > 0) {
			candidates.push(
				...(await discoverNestedRuleFiles(entryPath, depth - 1).catch(
					(error) => {
						if (isIgnorableDirectoryError(error)) {
							return [];
						}
						throw error;
					},
				)),
			);
		}
	}
	return candidates;
}

async function discoverRulesLikeFiles(
	directoryPath: string,
): Promise<ReadonlyArray<UnifiedConfigFileCandidate>> {
	if (basename(directoryPath) === ".cline") {
		const pluginRoots = await discoverManagedPluginRoots(directoryPath);
		const nestedCandidates = await Promise.all(
			pluginRoots.map((pluginRoot) =>
				discoverRulesLikeFiles(join(pluginRoot, "rules.md")),
			),
		);
		return nestedCandidates.flat();
	}

	try {
		const entryStat = await stat(directoryPath);
		if (entryStat.isFile()) {
			return [
				{
					directoryPath: dirname(directoryPath),
					fileName: basename(directoryPath),
					filePath: directoryPath,
				},
			];
		}
	} catch (error) {
		if (!isIgnorableDirectoryError(error)) {
			throw error;
		}
	}

	try {
		const candidates = allowsNestedRules(directoryPath)
			? await discoverNestedRuleFiles(directoryPath, MAX_NESTED_RULE_DEPTH)
			: (await readdir(directoryPath, { withFileTypes: true }))
					.filter((entry) => entry.isFile() && isRuleFile(entry.name))
					.map((entry) => ({
						directoryPath,
						fileName: entry.name,
						filePath: join(directoryPath, entry.name),
					}));

		// Special case: if this is a workspace root directory, also check for AGENTS.md
		const agentsPath = join(directoryPath, "AGENTS.md");
		try {
			const agentsStat = await stat(agentsPath);
			if (agentsStat.isFile()) {
				// Check if AGENTS.md is not already in the candidates
				const alreadyIncluded = candidates.some(
					(c) => c.fileName === "AGENTS.md",
				);
				if (!alreadyIncluded) {
					candidates.push({
						directoryPath,
						fileName: "AGENTS.md",
						filePath: agentsPath,
					});
				}
			}
		} catch {
			// AGENTS.md doesn't exist or is not accessible, which is fine
		}

		return candidates;
	} catch (error) {
		if (isIgnorableDirectoryError(error)) {
			return [];
		}
		throw error;
	}
}

async function discoverManagedWorkflowFiles(
	directoryPath: string,
): Promise<ReadonlyArray<UnifiedConfigFileCandidate>> {
	if (basename(directoryPath) === ".cline") {
		const pluginRoots = await discoverManagedPluginRoots(directoryPath);
		const nestedCandidates = await Promise.all(
			pluginRoots.map((pluginRoot) =>
				discoverRulesLikeFiles(
					join(pluginRoot, WORKFLOWS_CONFIG_DIRECTORY_NAME),
				),
			),
		);
		return nestedCandidates.flat();
	}
	return discoverRulesLikeFiles(directoryPath);
}

export function createSkillsConfigDefinition(
	options?: CreateSkillsConfigDefinitionOptions,
): UnifiedConfigDefinition<"skill", SkillConfig> {
	const directories = resolveSkillDirectories(options);
	const agentPluginSkillsByDirectory = new Map(
		(options?.agentPluginSkills ?? []).map((skill) => [
			resolve(skill.directoryPath),
			skill,
		]),
	);
	const managedRoot = options?.workspacePath
		? join(options.workspacePath, ".cline")
		: undefined;
	const skillRoots = new Set(
		directories.map((directory) => resolve(directory)),
	);

	return {
		type: "skill",
		directories: managedRoot
			? dedupeDirectoryPaths([...directories, managedRoot])
			: directories,
		discoverFiles: (directoryPath) => {
			const agentPluginSkill = agentPluginSkillsByDirectory.get(
				resolve(directoryPath),
			);
			return agentPluginSkill
				? discoverAgentPluginSkillFile(agentPluginSkill)
				: discoverSkillFiles(directoryPath);
		},
		includeFile: (fileName, filePath) =>
			fileName === SKILL_FILE_NAME ||
			// A flat skill file only counts at the root of a skills directory:
			// a skill folder's own notes (`<name>/README.md`) are not skills.
			(isFlatSkillFile(fileName) && skillRoots.has(resolve(dirname(filePath)))),
		parseFile: (context) => {
			const agentPluginSkill = agentPluginSkillsByDirectory.get(
				resolve(context.directoryPath),
			);
			if (!agentPluginSkill) {
				const fileName = basename(context.filePath);
				return parseSkillConfigFromMarkdown(
					context.content,
					fileName === SKILL_FILE_NAME
						? basename(context.directoryPath)
						: basename(context.filePath, extname(context.filePath)),
				);
			}
			const parsed = parseAgentSkillMarkdown(
				context.content,
				agentPluginSkill.metadata.name,
			);
			return {
				name: parsed.metadata.name,
				description: parsed.metadata.description,
				instructions: parsed.instructions,
				frontmatter: parsed.frontmatter,
				source: {
					type: "agent-plugin",
					pluginName: agentPluginSkill.pluginName,
					pluginRoot: agentPluginSkill.pluginRoot,
					skillRoot: agentPluginSkill.directoryPath,
					filePath: agentPluginSkill.filePath,
				},
			};
		},
		resolveId: (skill) =>
			skill.source?.type === "agent-plugin"
				? `${normalizeName(skill.source.pluginName)}:${normalizeName(skill.name)}`
				: normalizeName(skill.name),
		// A `<name>/SKILL.md` folder beats a flat `<name>.md`/`.mdc` file of the
		// same name wherever each lives. Repositories keep short flat pointers
		// (`.cursor/skills/grilling.mdc` → `.github/skills/grilling/SKILL.md`)
		// next to the real skill, and the pointer used to win as the later
		// directory, so invoking the skill returned only the pointer.
		keepExisting: (existing, next) =>
			basename(existing.filePath) === SKILL_FILE_NAME &&
			basename(next.filePath) !== SKILL_FILE_NAME,
	};
}

export function createRulesConfigDefinition(
	options?: CreateRulesConfigDefinitionOptions,
): UnifiedConfigDefinition<"rule", RuleConfig> {
	const workspacePath = options?.workspacePath;
	const directories =
		options?.directories ?? resolveRulesConfigSearchPaths(workspacePath);
	const managedRoot = workspacePath ? join(workspacePath, ".cline") : undefined;
	// Per-directory agent guides (apps/x/AGENTS.md, CLAUDE.md), listed by path
	// and scope rather than inlined (nested-guides.ts). Found once, when the
	// definition is built; a new guide shows up when the workspace is reopened.
	const nestedGuides =
		workspacePath && !options?.directories
			? discoverNestedGuideFiles(workspacePath)
			: [];

	return {
		type: "rule",
		directories: [
			...directories,
			...nestedGuides,
			...(managedRoot ? [managedRoot] : []),
		],
		discoverFiles: discoverRulesLikeFiles,
		includeFile: (fileName, filePath) =>
			isRuleFile(fileName) || isRuleFile(basename(filePath)),
		parseFile: (context) => {
			const rule = parseRuleConfigFromMarkdown(
				context.content,
				resolveRuleFallbackName(context, workspacePath),
			);
			if (workspacePath && isNestedGuideFile(context.filePath, workspacePath)) {
				return {
					...rule,
					...nestedGuideRule(context.filePath, workspacePath, rule.frontmatter),
				};
			}
			return rule;
		},
		resolveId: (rule) => normalizeName(rule.name),
	};
}

export function createWorkflowsConfigDefinition(
	options?: CreateWorkflowsConfigDefinitionOptions,
): UnifiedConfigDefinition<"workflow", WorkflowConfig> {
	const directories =
		options?.directories ??
		resolveWorkflowsConfigSearchPaths(options?.workspacePath);
	const managedRoot = options?.workspacePath
		? join(options.workspacePath, ".cline")
		: undefined;

	return {
		type: "workflow",
		directories: managedRoot ? [...directories, managedRoot] : directories,
		discoverFiles: discoverManagedWorkflowFiles,
		includeFile: (fileName) => isMarkdownFile(fileName),
		parseFile: (context) =>
			parseWorkflowConfigFromMarkdown(
				context.content,
				basename(context.filePath, extname(context.filePath)),
			),
		resolveId: (workflow) => normalizeName(workflow.name),
	};
}

export interface CreateUserInstructionConfigWatcherOptions
	extends CreateInstructionWatcherOptions {
	/** A defined host preference overrides frontmatter, including after a file refresh. */
	getEnabledOverride?: (
		type: UserInstructionConfigType,
		filePath: string,
	) => boolean | undefined;
	skills?: CreateSkillsConfigDefinitionOptions;
	rules?: CreateRulesConfigDefinitionOptions;
	workflows?: CreateWorkflowsConfigDefinitionOptions;
}

export function createUserInstructionConfigWatcher(
	options?: CreateUserInstructionConfigWatcherOptions,
): UserInstructionConfigWatcher {
	const definitions: ReadonlyArray<
		UnifiedConfigDefinition<UserInstructionConfigType, UserInstructionConfig>
	> = [
		createSkillsConfigDefinition(options?.skills) as UnifiedConfigDefinition<
			UserInstructionConfigType,
			UserInstructionConfig
		>,
		createRulesConfigDefinition(options?.rules) as UnifiedConfigDefinition<
			UserInstructionConfigType,
			UserInstructionConfig
		>,
		createWorkflowsConfigDefinition(
			options?.workflows,
		) as UnifiedConfigDefinition<
			UserInstructionConfigType,
			UserInstructionConfig
		>,
	];

	const getEnabledOverride = options?.getEnabledOverride;
	const effectiveDefinitions = getEnabledOverride
		? definitions.map((definition) => ({
				...definition,
				parseFile(
					context: UnifiedConfigFileContext<UserInstructionConfigType>,
				) {
					const item = definition.parseFile(context);
					const enabled = getEnabledOverride(definition.type, context.filePath);
					return enabled === undefined ? item : { ...item, disabled: !enabled };
				},
			}))
		: definitions;
	return new UnifiedConfigFileWatcher(effectiveDefinitions, {
		debounceMs: options?.debounceMs,
		emitParseErrors: options?.emitParseErrors,
	});
}
