import { DesktopIcon } from "./desktop-icon";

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
				<li key={file} title={file}>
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
