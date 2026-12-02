import {
	defaultRules,
	routerOrderCandidates,
} from "@plinycode/core/pliny-router";
import {
	getModelsForProvider,
	isPlinySelfHostedModelId,
	PLINY_ROUTER_PROFILES,
	type PlinyRouterProfile,
} from "@plinycode/llms";
import type { DesktopModelCatalog, RouterOrders } from "./router-contracts";

const names: Record<PlinyRouterProfile, string> = {
	default: "FreeAuto",
	fast: "FreeAuto Fast",
	smart: "FreeAuto Smart",
	balance: "BalanceAuto",
};

export async function desktopModelCatalog(): Promise<DesktopModelCatalog> {
	const catalog = await getModelsForProvider("pliny", { filter: "chat" });
	const routers = PLINY_ROUTER_PROFILES.filter((spec) =>
		Object.hasOwn(catalog, spec.id),
	).map(({ profile, id }) => {
		const rules = defaultRules(profile);
		const candidates = routerOrderCandidates(profile).filter((model) =>
			Object.hasOwn(catalog, model),
		);
		const defaults = (
			rules.routes.find((route) => route.name === "default")?.use ?? rules.pool
		).filter((model) => candidates.includes(model));
		return { profile, id, defaults, candidates };
	});
	const models = Object.keys(catalog)
		.sort()
		.map((id): DesktopModelCatalog["models"][number] => {
			const router = routers.find((router) => router.id === id);
			return {
				id,
				label: router ? names[router.profile] : catalog[id].name || id,
				group: router
					? "Routers"
					: isPlinySelfHostedModelId(id)
						? "Free models"
						: "Paid models",
			};
		});
	return { models, routers };
}

export function validateRouterOrders(
	orders: RouterOrders,
	catalog: DesktopModelCatalog,
) {
	for (const [profile, order] of Object.entries(orders)) {
		const router = catalog.routers.find((router) => router.profile === profile);
		if (!router || order.models.some((id) => !router.candidates.includes(id))) {
			throw new Error(
				`Choose eligible models for the ${names[profile as PlinyRouterProfile]} router.`,
			);
		}
	}
}
