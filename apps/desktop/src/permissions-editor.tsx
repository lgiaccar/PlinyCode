import type { Permissions } from "./contracts";

const labels: Record<keyof Permissions, string> = {
	read: "Read files",
	edit: "Edit files",
	commands: "Run commands",
	web: "Web access",
	mcp: "MCP tools",
	subagents: "Delegate",
};
export function permissionSummary(permissions: Permissions) {
	const categories = {
		read: "reads",
		edit: "edits",
		commands: "commands",
		web: "web access",
		mcp: "MCP tools",
		subagents: "delegation",
	} satisfies Record<keyof Permissions, string>;
	const enabled = (Object.keys(categories) as (keyof Permissions)[])
		.filter((key) => permissions[key])
		.map((key) => categories[key]);
	if (enabled.length === Object.keys(categories).length)
		return "Full Automatic";
	if (enabled.length === 0) return "Ask every time";
	if (enabled.length <= 2) return `Auto-allow ${enabled.join(" and ")}`;
	return `Auto-allow ${enabled.length} categories`;
}
export function PermissionsEditor({
	value,
	disabled = false,
	onChange,
}: {
	value: Permissions;
	disabled?: boolean;
	onChange: (p: Permissions) => void;
}) {
	return (
		<div className="permissions">
			<label className="full-auto">
				<input
					type="checkbox"
					disabled={disabled}
					checked={Object.values(value).every(Boolean)}
					onChange={(e) =>
						onChange(
							Object.fromEntries(
								Object.keys(value).map((key) => [key, e.target.checked]),
							) as Permissions,
						)
					}
				/>{" "}
				Full Automatic
			</label>
			{Object.entries(labels).map(([key, label]) => (
				<label key={key}>
					<input
						type="checkbox"
						disabled={disabled}
						checked={value[key as keyof Permissions]}
						onChange={(e) => onChange({ ...value, [key]: e.target.checked })}
					/>
					{label}
				</label>
			))}
		</div>
	);
}
