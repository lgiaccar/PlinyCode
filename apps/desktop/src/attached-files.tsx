import { useEffect, useState } from "react";
import { DesktopIcon } from "./desktop-icon";
import { imageMediaType } from "./images";

/** A small preview for an attached image, loaded through the main process. */
function Thumbnail({ path }: { path: string }) {
	const [source, setSource] = useState<string>();
	useEffect(() => {
		let current = true;
		void window.plinycode
			.invoke({ type: "imagePreview", path })
			.then((result) => {
				if (current) setSource(result.imagePreview);
			})
			.catch(() => {});
		return () => {
			current = false;
		};
	}, [path]);
	return source ? (
		<img className="attachment-thumbnail" src={source} alt="" />
	) : (
		<DesktopIcon name="image" />
	);
}

export function AttachedFiles({
	files = [],
	remove,
	disabled,
}: {
	files?: string[];
	remove?: (file: string) => void;
	disabled?: boolean;
}) {
	if (!files.length) return null;
	return (
		<ul className="composer-files" aria-label="Attached files">
			{files.map((file) => (
				<li
					key={file}
					title={file}
					className={imageMediaType(file) ? "image-attachment" : undefined}
				>
					{imageMediaType(file) && <Thumbnail path={file} />}
					<span>{file.split(/[\\/]/).at(-1)}</span>
					{remove && (
						<button
							type="button"
							aria-label={`Remove attachment ${file}`}
							disabled={disabled}
							onClick={() => remove(file)}
						>
							<DesktopIcon name="x" />
						</button>
					)}
				</li>
			))}
		</ul>
	);
}
