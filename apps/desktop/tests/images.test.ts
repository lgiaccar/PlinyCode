import { expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { draftPrompt } from "../src/drafts";
import { promptImages, savePastedImage } from "../src/image-files";
import { imageMediaType, maxImageBytes } from "../src/images";

async function folder() {
	const scratch = resolve(import.meta.dir, "../../../ai_output");
	await mkdir(scratch, { recursive: true });
	return mkdtemp(join(scratch, "desktop-images-"));
}

test("image types are recognised by extension, case-insensitively", () => {
	expect(imageMediaType("C:\\shots\\Screen.PNG")).toBe("image/png");
	expect(imageMediaType("a.jpeg")).toBe("image/jpeg");
	expect(imageMediaType("notes.md")).toBeUndefined();
	expect(imageMediaType("archive.png.zip")).toBeUndefined();
});

test("attached images become data URLs; other files, large or missing images stay paths", async () => {
	const dir = await folder();
	const png = join(dir, "one.png");
	await writeFile(png, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
	const big = join(dir, "big.jpg");
	await writeFile(big, Buffer.alloc(maxImageBytes + 1));
	const text = join(dir, "readme.md");
	await writeFile(text, "# notes");
	const prompt = draftPrompt({
		text: "What is wrong in this screenshot?",
		files: [png, text, big, join(dir, "gone.webp")],
	});
	const { images, skipped } = await promptImages(prompt);
	expect(images).toEqual(["data:image/png;base64,iVBORw=="]);
	expect(skipped).toHaveLength(2);
	expect(skipped[0]).toContain("big.jpg: Larger than 5 MB");
	expect(skipped[1]).toContain("gone.webp");
	expect(await promptImages("No attachments")).toEqual({
		images: [],
		skipped: [],
	});
});

test("at most six images go with one message", async () => {
	const dir = await folder();
	const files = [];
	for (let index = 0; index < 8; index++) {
		const file = join(dir, `${index}.gif`);
		await writeFile(file, "GIF89a");
		files.push(file);
	}
	const { images, skipped } = await promptImages(
		draftPrompt({ text: "compare", files }),
	);
	expect(images).toHaveLength(6);
	expect(skipped).toHaveLength(2);
});

test("pasted images are saved privately under attachments, within the size limit", async () => {
	const dir = await folder();
	const path = await savePastedImage(
		dir,
		"image/jpeg",
		Buffer.from("jpeg-bytes").toString("base64"),
	);
	expect(path.startsWith(join(dir, "attachments", "pasted-"))).toBe(true);
	expect(path.endsWith(".jpg")).toBe(true);
	expect(await readFile(path, "utf8")).toBe("jpeg-bytes");
	if (process.platform !== "win32")
		expect((await stat(path)).mode & 0o777).toBe(0o600);
	await expect(
		savePastedImage(
			dir,
			"image/png",
			Buffer.alloc(maxImageBytes + 1).toString("base64"),
		),
	).rejects.toThrow("5 MB or smaller");
	await expect(savePastedImage(dir, "image/png", "")).rejects.toThrow("empty");
});
