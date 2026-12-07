import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
	assetNames,
	parseUpdateMetadata,
	prepareRelease,
	publishRelease,
} from "../scripts/release-assets";

const sha = "a".repeat(40);
function entry(name: string, bytes: string) {
	return `  - url: ${name}\n    sha512: ${createHash("sha512").update(bytes).digest("base64")}\n    size: ${bytes.length}\n`;
}
async function fixture(version = "0.1.22") {
	const scratch = resolve(import.meta.dir, "../../../ai_output");
	await mkdir(scratch, { recursive: true });
	const folder = await mkdtemp(join(scratch, "desktop-release-"));
	const names = assetNames(version);
	for (const [name, bytes] of [
		[names.windows, "windows-installer"],
		[names.deb, "debian-package"],
		[names.appImage, "portable-image"],
	])
		await writeFile(join(folder, name), bytes);
	await writeFile(
		join(folder, "latest.yml"),
		`version: ${version}\nfiles:\n${entry(names.windows, "windows-installer")}path: ${names.windows}\n`,
	);
	await writeFile(
		join(folder, "latest-linux.yml"),
		`version: ${version}\nfiles:\n${entry(names.appImage, "portable-image")}    blockMapSize: 9\n${entry(names.deb, "debian-package")}`,
	);
	return { folder, names };
}

test("only plain stable versions name release assets", () => {
	expect(assetNames("0.1.22").deb).toBe("PlinyCode-Desktop-0.1.22-x64.deb");
	for (const bad of ["0.1", "../0.1.22", "0.1.22-test.1"])
		expect(() => assetNames(bad)).toThrow();
	expect(parseUpdateMetadata("version: 1.2.3\r\nfiles:\r\n").version).toBe(
		"1.2.3",
	);
});

test("every binary must match the updater metadata before assets are prepared", async () => {
	const { folder, names } = await fixture();
	const files = await prepareRelease(folder, "0.1.22", "Install steps");
	expect(files.map((file) => file.split(/[\\/]/).pop())).toEqual([
		names.windows,
		names.deb,
		names.appImage,
		"latest.yml",
		"latest-linux.yml",
		"SHA256SUMS",
		"INSTALL.md",
	]);
	const sums = (await readFile(join(folder, "SHA256SUMS"), "utf8")).trim();
	expect(sums.split("\n")).toHaveLength(3);
	expect(sums).toContain(
		`${createHash("sha256").update("debian-package").digest("hex")}  ${names.deb}`,
	);
	await writeFile(join(folder, names.deb), "debian-pakage!");
	await expect(prepareRelease(folder, "0.1.22", "")).rejects.toThrow(
		"SHA-512 mismatch",
	);
	await writeFile(join(folder, names.deb), "short");
	await expect(prepareRelease(folder, "0.1.22", "")).rejects.toThrow(
		"Size mismatch",
	);
});

test("metadata from another version is refused", async () => {
	const { folder } = await fixture("0.1.21");
	await expect(prepareRelease(folder, "0.1.22", "")).rejects.toThrow();
});

function fakeGitHub(existing: Record<string, string> = {}) {
	const calls: string[][] = [];
	const releases = new Map<string, { draft: boolean; assets: string[] }>();
	const tags = new Map(Object.entries(existing));
	return {
		calls,
		readRelease: async (tag: string) => {
			if (tag === "latest") return { draft: false, tag_name: "release_0.3.0" };
			const release = releases.get(tag);
			return release
				? {
						draft: release.draft,
						tag_name: tag,
						assets: release.assets.map((name) => ({ name })),
					}
				: null;
		},
		readTag: async (tag: string) => tags.get(tag) ?? null,
		run: async (args: string[]) => {
			calls.push(args);
			const tag = args[2];
			if (args[1] === "create")
				releases.set(tag, {
					draft: true,
					assets: args
						.slice(3, args.indexOf("--repo"))
						.map((file) => file.split("/").pop() ?? file),
				});
			if (args[1] === "edit") {
				const release = releases.get(tag);
				if (release) release.draft = false;
				tags.set(tag, sha);
			}
		},
	};
}

test("publishes a checked draft at the tested commit without touching latest", async () => {
	const github = fakeGitHub();
	const options = {
		repo: "lgiaccar/PlinyCode",
		version: "0.1.22",
		sha,
		files: ["/x/a.exe", "/x/SHA256SUMS"],
		notes: "/x/notes.md",
		...github,
	};
	expect(await publishRelease(options)).toBe(true);
	expect(github.calls[0]).toContain("--draft");
	expect(github.calls[0]).toContain("--latest=false");
	expect(github.calls[0].slice(github.calls[0].indexOf("--target"))[1]).toBe(
		sha,
	);
	expect(github.calls[1]).toEqual([
		"release",
		"edit",
		"desktop-v0.1.22",
		"--repo",
		"lgiaccar/PlinyCode",
		"--draft=false",
		"--latest=false",
	]);
	// A later stage push with the same version does nothing.
	expect(await publishRelease(options)).toBe(false);
	expect(github.calls).toHaveLength(2);
});

test("refuses a tag that points elsewhere and leaves an incomplete draft unpublished", async () => {
	const moved = fakeGitHub({ "desktop-v0.1.22": "b".repeat(40) });
	const options = {
		repo: "lgiaccar/PlinyCode",
		version: "0.1.22",
		sha,
		files: ["/x/a.exe"],
		notes: "/x/notes.md",
	};
	await expect(publishRelease({ ...options, ...moved })).rejects.toThrow(
		"already points at",
	);
	expect(moved.calls).toHaveLength(0);
	const lossy = fakeGitHub();
	const run = lossy.run;
	lossy.run = async (args) => {
		await run(args.filter((arg) => arg !== "/x/a.exe"));
	};
	await expect(publishRelease({ ...options, ...lossy })).rejects.toThrow(
		"left unpublished",
	);
	expect(lossy.calls.map((call) => call[1])).toEqual(["create"]);
});
