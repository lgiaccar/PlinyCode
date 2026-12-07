import type { ClipboardEvent } from "react";
import { maxImageBytes } from "./images";

/** Saves pasted screenshots as attachments; returns true when the paste held images. */
export function pasteImages(
	event: ClipboardEvent<HTMLTextAreaElement>,
	attach: (files: string[]) => void,
	fail: (error: unknown) => void,
) {
	const images = Array.from(event.clipboardData.files).filter((file) =>
		["image/png", "image/jpeg", "image/gif", "image/webp"].includes(file.type),
	);
	if (!images.length) return false;
	event.preventDefault();
	for (const image of images)
		void image
			.arrayBuffer()
			.then((buffer) => {
				if (buffer.byteLength > maxImageBytes)
					throw new Error(
						`Pasted images must be ${maxImageBytes / 1024 / 1024} MB or smaller.`,
					);
				let binary = "";
				const bytes = new Uint8Array(buffer);
				for (let at = 0; at < bytes.length; at += 0x8000)
					binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
				return window.plinycode.invoke({
					type: "savePastedImage",
					mediaType: image.type as "image/png",
					data: btoa(binary),
				});
			})
			.then((result) => {
				const files = result.files;
				if (files?.length) attach(files);
			})
			.catch(fail);
	return true;
}
