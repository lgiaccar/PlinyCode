import { expect, test } from "bun:test";
import {
	getModelsForProvider,
	isPlinyRouterModelId,
	isPlinySelfHostedModelId,
} from "@plinycode/llms";
import { actionSchema, freshState } from "../src/contracts";
import {
	desktopModelCatalog,
	validateRouterOrders,
} from "../src/model-catalog";

test("the Desktop picker exposes the full chat catalog and each router offers eligible delegates", async () => {
	const catalog = await desktopModelCatalog();
	const all = await getModelsForProvider("pliny", { filter: "chat" });
	expect(catalog.models.map((model) => model.id)).toEqual(
		Object.keys(all).sort(),
	);
	expect(catalog.routers.map((router) => router.profile).sort()).toEqual([
		"balance",
		"default",
		"fast",
		"smart",
	]);
	for (const router of catalog.routers) {
		expect(router.defaults.length).toBeGreaterThan(0);
		expect(router.defaults.every((id) => router.candidates.includes(id))).toBe(
			true,
		);
		expect(
			router.candidates.every(
				(id) => Object.hasOwn(all, id) && !isPlinyRouterModelId(id),
			),
		).toBe(true);
		expect(router.candidates.some((id) => !isPlinySelfHostedModelId(id))).toBe(
			router.profile === "balance",
		);
	}
	const paid = "snps-aws-bedrock/aws-claude-sonnet-4.6";
	expect(() =>
		validateRouterOrders({ balance: { models: [paid] } }, catalog),
	).not.toThrow();
	expect(() =>
		validateRouterOrders({ fast: { models: [paid] } }, catalog),
	).toThrow();
	expect(() =>
		validateRouterOrders({ balance: { models: ["pliny/auto-free"] } }, catalog),
	).toThrow();
});

test("settings accept legacy defaults and reject duplicate, empty and oversized orders", () => {
	const settings = freshState().settings;
	const parse = (models: string[]) =>
		actionSchema.safeParse({
			type: "settings",
			settings: { ...settings, routerOrders: { smart: { models } } },
		}).success;
	expect(actionSchema.safeParse({ type: "settings", settings }).success).toBe(
		true,
	);
	expect(parse(["a", "b"])).toBe(true);
	expect(parse(["a", "a"])).toBe(false);
	expect(parse([])).toBe(false);
	expect(parse(["a", "b", "c", "d", "e", "f", "g"])).toBe(false);
});
