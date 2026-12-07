import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { prepareRelease, publishRelease } from "./release-assets";

// Used by .github/workflows/desktop-release.yml after desktop-test passes on stage.
// bun apps/desktop/scripts/release.ts --check            prints "publish" or "skip"
// bun apps/desktop/scripts/release.ts --publish <dir>    verifies and publishes <dir>
const repoRoot = resolve(import.meta.dir, "../../..");
const { version } = JSON.parse(
	await readFile(join(repoRoot, "apps/desktop/package.json"), "utf8"),
);
const repo = process.env.GITHUB_REPOSITORY ?? "";
const sha = process.env.RELEASE_SHA ?? "";
const token = process.env.GH_TOKEN ?? process.env.GITHUB_TOKEN;
if (repo !== "lgiaccar/PlinyCode")
	throw new Error("Publishing is restricted to lgiaccar/PlinyCode.");
if (!token) throw new Error("GitHub authentication is required.");

async function output(command: string[]) {
	const child = Bun.spawn(command, {
		cwd: repoRoot,
		stdout: "pipe",
		stderr: "pipe",
	});
	const [text, errors, code] = await Promise.all([
		new Response(child.stdout).text(),
		new Response(child.stderr).text(),
		child.exited,
	]);
	if (code !== 0) throw new Error(`${command[0]} failed: ${errors}`);
	return text.trim();
}
async function api(path: string) {
	const response = await fetch(`https://api.github.com/repos/${repo}/${path}`, {
		headers: {
			Authorization: `Bearer ${token}`,
			Accept: "application/vnd.github+json",
		},
	});
	if (response.status === 404) return null;
	if (!response.ok)
		throw new Error(`GitHub request ${path} failed: HTTP ${response.status}`);
	return response.json();
}
// Drafts are only visible in the release list, not by tag.
async function readRelease(tag: string) {
	if (tag === "latest") return api("releases/latest");
	for (let page = 1; page <= 10; page++) {
		const releases = await api(`releases?per_page=100&page=${page}`);
		if (!releases?.length) return null;
		const found = releases.find(
			(release: { tag_name: string }) => release.tag_name === tag,
		);
		if (found) return found;
	}
	return null;
}
async function readTag(tag: string) {
	return (await api(`git/ref/tags/${tag}`))?.object?.sha ?? null;
}

if ((await output(["git", "rev-parse", "HEAD"])) !== sha)
	throw new Error("Check out the commit desktop-test passed on.");
const notes = join(repoRoot, `apps/desktop/releases/${version}.md`);
const mode = process.argv[2];
if (mode === "--check") {
	if (await readRelease(`desktop-v${version}`)) {
		console.log("skip");
		console.error(`Desktop ${version} is already released.`);
	} else {
		if (!existsSync(notes))
			throw new Error(
				`Release notes are missing: apps/desktop/releases/${version}.md`,
			);
		console.log("publish");
	}
} else if (mode === "--publish" && process.argv[3]) {
	const directory = resolve(process.argv[3]);
	const installation = await readFile(
		join(repoRoot, "docs/desktop-install.md"),
		"utf8",
	);
	const files = await prepareRelease(directory, version, installation);
	const published = await publishRelease({
		repo,
		version,
		sha,
		files,
		notes,
		readRelease,
		readTag,
		run: async (args) => {
			await output(["gh", ...args]);
		},
	});
	console.log(
		published
			? `Published https://github.com/${repo}/releases/tag/desktop-v${version}`
			: `Desktop ${version} is already released.`,
	);
} else throw new Error("Use --check or --publish <artifact-directory>.");
