/** Image formats the models accept, by file extension. */
export const imageMediaTypes = {
	png: "image/png",
	jpg: "image/jpeg",
	jpeg: "image/jpeg",
	gif: "image/gif",
	webp: "image/webp",
} as const;
export type ImageMediaType =
	(typeof imageMediaTypes)[keyof typeof imageMediaTypes];

/** Larger images are attached as paths only; the agent can still open them with view_image. */
export const maxImageBytes = 5 * 1024 * 1024;
/** At most this many images go to the model with one message. */
export const maxImagesPerMessage = 6;

export function imageMediaType(path: string): ImageMediaType | undefined {
	const extension = path.split(".").at(-1)?.toLowerCase() ?? "";
	return imageMediaTypes[extension as keyof typeof imageMediaTypes];
}

export function extensionFor(mediaType: ImageMediaType) {
	return mediaType === "image/jpeg" ? "jpg" : mediaType.slice("image/".length);
}
