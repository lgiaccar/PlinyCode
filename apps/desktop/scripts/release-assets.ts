import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

/** Stable Desktop versions only; pre-releases are not published by this path. */
export function assetNames(version: string) {
	if (!/^\d+\.\d+\.\d+$/.test(version))
		throw new Error(`Invalid Desktop version: ${version}`);
	return {
		windows: `PlinyCode-Desktop-Setup-${version}-x64.exe`,
		deb: `PlinyCode-Desktop-${version}-x64.deb`,
		appImage: `PlinyCode-Desktop-${version}-x64.AppImage`,
	};
}

/** Reads the electron-builder update metadata: its version and each file's SHA-512 (base64). */
export function parseUpdateMetadata(text: string) {
	const version = text.match(/^version: (\S+)\s*$/m)?.[1];
	const files = new Map<string, { sha512: string; size: number }>();
	for (const match of text.matchAll(
		/^\s+- url: (\S+)\s*\n\s+sha512: (\S+)\s*\n\s+size: (\d+)/gm,
	))
		files.set(match[1], { sha512: match[2], size: Number(match[3]) });
	return { version, files };
}

/**
 * Checks every binary against the SHA-512 and size that the updater metadata
 * from the same build declares, then writes SHA256SUMS and INSTALL.md.
 */
export async function prepareRelease(
	directory: string,
	version: string,
	installation: string,
) {
	const names = assetNames(version);
	const expected: [string, string][] = [
		[names.windows, "latest.yml"],
		[names.deb, "latest-linux.yml"],
		[names.appImage, "latest-linux.yml"],
	];
	const lines: string[] = [];
	for (const [name, metadataName] of expected) {
		const metadata = parseUpdateMetadata(
			await readFile(join(directory, metadataName), "utf8"),
		);
		if (metadata.version !== version)
			throw new Error(
				`${metadataName} is for ${metadata.version}, not ${version}`,
			);
		const declared = metadata.files.get(name);
		if (!declared) throw new Error(`${metadataName} does not list ${name}`);
		const bytes = await readFile(join(directory, name));
		if (bytes.length !== declared.size)
			throw new Error(`Size mismatch: ${name}`);
		if (createHash("sha512").update(bytes).digest("base64") !== declared.sha512)
			throw new Error(`SHA-512 mismatch: ${name}`);
		lines.push(`${createHash("sha256").update(bytes).digest("hex")}  ${name}`);
	}
	await writeFile(join(directory, "SHA256SUMS"), `${lines.join("\n")}\n`);
	await writeFile(join(directory, "INSTALL.md"), installation);
	return [
		names.windows,
		names.deb,
		names.appImage,
		"latest.yml",
		"latest-linux.yml",
		"SHA256SUMS",
		"INSTALL.md",
	].map((name) => join(directory, name));
}

type Release = {
	draft: boolean;
	tag_name: string;
	assets?: { name: string }[];
};

/**
 * Publishes a draft first, checks its assets, then makes it public without
 * marking it latest (the editor release keeps that). Returns false when this
 * version is already released, so stage pushes without a version bump do nothing.
 */
export async function publishRelease(options: {
	repo: string;
	version: string;
	sha: string;
	files: string[];
	notes: string;
	readRelease: (tag: string) => Promise<Release | null>;
	readTag: (tag: string) => Promise<string | null>;
	run: (args: string[]) => Promise<void>;
}) {
	const { repo, version, sha, files, notes, readRelease, readTag, run } =
		options;
	if (!/^[a-f0-9]{40}$/.test(sha)) throw new Error("A commit SHA is required.");
	const tag = `desktop-v${version}`;
	if (await readRelease(tag)) return false;
	const tagged = await readTag(tag);
	if (tagged && tagged !== sha)
		throw new Error(`${tag} already points at ${tagged}, not ${sha}.`);
	const previousLatest = (await readRelease("latest"))?.tag_name;
	await run([
		"release",
		"create",
		tag,
		...files,
		"--repo",
		repo,
		"--target",
		sha,
		"--title",
		`PlinyCode Desktop ${version}`,
		"--notes-file",
		notes,
		"--draft",
		"--latest=false",
	]);
	const draft = await readRelease(tag);
	const uploaded = new Set(draft?.assets?.map((asset) => asset.name));
	const missing = files
		.map((file) => file.split(/[\\/]/).pop() ?? file)
		.filter((name) => !uploaded.has(name));
	if (!draft?.draft || missing.length)
		throw new Error(
			`The draft release is incomplete (${missing.join(", ") || "not a draft"}); it was left unpublished.`,
		);
	await run([
		"release",
		"edit",
		tag,
		"--repo",
		repo,
		"--draft=false",
		"--latest=false",
	]);
	if ((await readTag(tag)) !== sha)
		throw new Error(`${tag} does not point at the tested commit ${sha}.`);
	if ((await readRelease("latest"))?.tag_name !== previousLatest)
		throw new Error(
			"The repository's latest release changed during Desktop publication. Inspect the extension release.",
		);
	return true;
}
