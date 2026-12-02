import {
	plinyFreePoolIds,
	plinyHostedPoolIds,
	plinyRouterProfileAllowsPaid,
} from "@plinycode/llms";
import type { RouterRules } from "./router-types";

/** Concrete tool-capable candidates for a user-defined order, including models
 * outside the profile's built-in fallback pool. */
export function routerOrderCandidates(profile: string): string[] {
	const free = plinyFreePoolIds();
	return plinyRouterProfileAllowsPaid(profile)
		? [...free, ...plinyHostedPoolIds()]
		: free;
}

const mainRoutes = new Set([
	"default",
	"coding",
	"plan-and-reasoning",
	"ask-reasoning",
]);

/** Both hosts use the order for the main routes. Specialized routes keep
 * their own order, subject to the same pool. Callers validate IDs first. */
export function applyRouterModelOrder(
	rules: RouterRules,
	models: string[],
	exclusive = false,
	routeOverrides: string[] = [],
): RouterRules {
	return {
		...rules,
		pool: [
			...new Set([
				...models,
				...(exclusive && models.length ? [] : rules.pool),
				...routeOverrides,
			]),
		],
		routes: rules.routes.map((route) =>
			models.length && mainRoutes.has(route.name)
				? { ...route, use: [...models] }
				: route,
		),
	};
}
