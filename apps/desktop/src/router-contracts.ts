import type { PlinyRouterProfile } from "@plinycode/llms";
import { z } from "zod";

export const maxRouterModels = 6;
const order = z.object({
	models: z
		.array(z.string().min(1).max(200))
		.min(1)
		.max(maxRouterModels)
		.refine(
			(ids) => new Set(ids).size === ids.length,
			"Each model may appear only once.",
		),
	exclusive: z.boolean().optional(),
});
export const routerOrdersSchema = z.partialRecord(
	z.enum(["default", "fast", "smart", "balance"]),
	order,
);
export type RouterOrders = z.infer<typeof routerOrdersSchema>;
export interface DesktopModelCatalog {
	models: {
		id: string;
		label: string;
		group: "Routers" | "Free models" | "Paid models";
	}[];
	routers: {
		profile: PlinyRouterProfile;
		id: string;
		defaults: string[];
		candidates: string[];
	}[];
}
