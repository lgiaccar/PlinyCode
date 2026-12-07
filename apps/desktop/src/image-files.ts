import { randomUUID } from "node:crypto";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { splitDraftPrompt } from "./drafts";
import {
	extensionFor,
	type ImageMediaType,
	imageMediaType,
	maxImageBytes,
	maxImagesPerMessage,
} from "./images";

/** Reads an image file as a data URL, or explains why it cannot be sent. */
export async function imageDataUrl(path: string) {
	const mediaType = imageMediaType(path);
	if (!mediaType) throw new Error("Not a PNG, JPEG, GIF or WebP image.");
	const size = (await stat(path)).size;
	if (size > maxImageBytes)
		throw new Error(
			`Larger than ${maxImageBytes / 1024 / 1024} MB; attached by path only.`,
		);
	return `data:${mediaType};base64,${(await readFile(path)).toString("base64")}`;
}

/**
 * The images attached to a sent prompt, as data URLs for the engine's
 * userImages. Attachments that are not images, are too large or cannot be
 * read stay in the prompt as paths, and are reported so the chat can say so.
 */
export async function promptImages(prompt: string) {
	const files = splitDraftPrompt(prompt).files ?? [];
	const images: string[] = [];
	const skipped: string[] = [];
	for (const file of files.filter((path) => imageMediaType(path))) {
		if (images.length >= maxImagesPerMessage) {
			skipped.push(
				`${file}: only ${maxImagesPerMessage} images are sent with one message`,
			);
			continue;
		}
		try {
			images.push(await imageDataUrl(file));
		} catch (error) {
			skipped.push(
				`${file}: ${error instanceof Error ? error.message : String(error)}`,
			);
		}
	}
	return { images, skipped };
}

/** Saves a pasted image under the data folder and returns its path. */
export async function savePastedImage(
	directory: string,
	mediaType: ImageMediaType,
	base64: string,
) {
	const bytes = Buffer.from(base64, "base64");
	if (!bytes.length) throw new Error("The pasted image is empty.");
	if (bytes.length > maxImageBytes)
		throw new Error(
			`Pasted images must be ${maxImageBytes / 1024 / 1024} MB or smaller.`,
		);
	const folder = join(directory, "attachments");
	await mkdir(folder, { recursive: true });
	const path = join(
		folder,
		`pasted-${new Date().toISOString().slice(0, 10)}-${randomUUID().slice(0, 8)}.${extensionFor(mediaType)}`,
	);
	await writeFile(path, bytes, { mode: 0o600 });
	return path;
}
