const iconPaths = {
	"chevron-down": "m6 9 6 6 6-6",
	branch:
		"M6 8v8m0-2c7 0 11-2 11-6M6 3a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5Zm0 13a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5ZM17 3a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5Z",
	"arrow-left": "M19 12H5m7-7-7 7 7 7",
	"arrow-right": "M5 12h14m-7-7 7 7-7 7",
	"rotate-cw": "M20 6v5h-5m5 0A8 8 0 1 0 19 17",
	square: "M5 5h14v14H5Z",
	x: "m6 6 12 12M18 6 6 18",
	folder:
		"M3 7V5a1 1 0 0 1 1-1h5l2 3h9a1 1 0 0 1 1 1v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z",
	add: "M12 5v14M5 12h14",
	image:
		"M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Zm0 11 5-5 4 4 3-3 4 4M15 9.5v.1",
	search: "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14Zm9 16-4-4",
	settings: "M4 6h7m4 0h5M4 12h2m4 0h10M4 18h10m4 0h2M11 3v6m-5 0v6m8 0v6",
	edit: "m14 5 5 5m-15 9 1-5L16 3a1.5 1.5 0 0 1 2 0l3 3a1.5 1.5 0 0 1 0 2L10 19l-6 1Z",
	browser:
		"M4 4h16a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1Zm-1 5h18",
	sidebar:
		"M4 4h16a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1Zm5 0v16",
	input:
		"M20 14a2 2 0 0 1-2 2H9l-5 4V5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v9ZM12 6v4m0 2.5v.1",
};

export function DesktopIcon({ name }: { name: keyof typeof iconPaths }) {
	return (
		<svg
			aria-hidden="true"
			focusable="false"
			className="desktop-icon"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth="1.7"
			strokeLinecap="round"
			strokeLinejoin="round"
		>
			<path d={iconPaths[name]} />
		</svg>
	);
}
