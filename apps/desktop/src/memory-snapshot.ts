import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { CHARS_PER_TOKEN } from "@plinycode/shared";
import { redactArtifactText } from "@plinycode/shared/node";

export interface DesktopMemorySnapshot {
	text: string;
	relevant: string;
	budget: number;
}

function scopeKey(root: string, cwd: string) {
	return createHash("sha256")
		.update(JSON.stringify([root, cwd]))
		.digest("hex");
}

export async function readDesktopMemorySnapshot(
	directory: string,
	sessionId: string,
	root: string,
	cwd: string,
): Promise<DesktopMemorySnapshot | undefined> {
	try {
		const saved = JSON.parse(
			await readFile(join(directory, "memory", `${sessionId}.json`), "utf8"),
		);
		if (
			saved?.key !== scopeKey(root, cwd) ||
			!Number.isSafeInteger(saved.budget) ||
			saved.budget < 0 ||
			typeof saved.text !== "string" ||
			typeof saved.relevant !== "string"
		)
			return;
		const text = redactArtifactText(saved.text);
		const relevant = redactArtifactText(saved.relevant);
		if (text.length + relevant.length <= saved.budget * CHARS_PER_TOKEN)
			return { text, relevant, budget: saved.budget };
	} catch (error) {
		if (
			!(error instanceof SyntaxError) &&
			(error as NodeJS.ErrnoException).code !== "ENOENT"
		)
			throw error;
	}
}

export async function writeDesktopMemorySnapshot(
	directory: string,
	sessionId: string,
	root: string,
	cwd: string,
	snapshot: DesktopMemorySnapshot,
) {
	const folder = join(directory, "memory");
	const file = join(folder, `${sessionId}.json`);
	await mkdir(folder, { recursive: true });
	await writeFile(
		`${file}.tmp`,
		JSON.stringify({ key: scopeKey(root, cwd), ...snapshot }),
		{ mode: 0o600 },
	);
	await rename(`${file}.tmp`, file);
}
