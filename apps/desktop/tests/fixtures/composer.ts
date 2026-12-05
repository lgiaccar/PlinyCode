import type { Page } from "playwright";

export async function openComposerPanel(
	page: Page,
	name: "Task permissions" | "Composer tools",
) {
	const button = page.getByRole("button", { name, exact: true });
	if ((await button.getAttribute("aria-expanded")) !== "true")
		await button.click();
}
