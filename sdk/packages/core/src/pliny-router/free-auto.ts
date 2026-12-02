import {
	isPlinySelfHostedModelId,
	type ModelInfo,
	type PlinyRouterProfile,
	plinyRouterProfileSpec,
	plinyThinkingControls,
} from "@plinycode/llms";
import {
	type AgentModelFactory,
	estimateRequestInputTokens,
} from "@plinycode/shared";
import { applyRouterModelOrder, routerOrderCandidates } from "./model-order";
import { createRoutedAgentModel } from "./routed-agent-model";
import { runClassifier } from "./router-classifier";
import { defaultRules } from "./router-defaults";
import { latestUserRequest } from "./router-messages";

function containsImage(value: unknown): boolean {
	if (Array.isArray(value)) return value.some(containsImage);
	if (!value || typeof value !== "object") return false;
	if ("type" in value && value.type === "image") return true;
	return Object.values(value).some(containsImage);
}

export interface FreeAutoEvent {
	kind: "start" | "failover" | "success" | "error";
	modelId: string;
	nextModelId?: string;
	route?: string;
	error?: string;
}

interface StandaloneRouterOptions {
	knownModels: Record<string, ModelInfo>;
	/** Avoid a model that already failed a host's output validation. */
	excludedModels?: string[];
	onEvent?: (event: FreeAutoEvent) => void;
	logWarning?: (message: string) => void;
}

export function createFreeAutoModelFactory(
	options: StandaloneRouterOptions,
): AgentModelFactory {
	return createPlinyRouterModelFactory({ ...options, profile: "default" });
}

export interface RouterModelOrder {
	models: string[];
	exclusive?: boolean;
}

/** Each agent gets its own sticky model and turn budgets. Read the host's
 * current order before each call, including after a settings change. */
export function createPlinyRouterModelFactory(
	options: StandaloneRouterOptions & {
		profile: PlinyRouterProfile;
		getOrder?: () => RouterModelOrder | undefined;
	},
): AgentModelFactory {
	const base = defaultRules(options.profile);
	const label = plinyRouterProfileSpec(options.profile)?.label;
	const allowed = new Set(
		routerOrderCandidates(options.profile).filter(
			(id) =>
				Object.hasOwn(options.knownModels, id) &&
				!options.excludedModels?.includes(id),
		),
	);
	base.pool = base.pool.filter((id) => allowed.has(id));
	const health = new Map<string, { failures: number; until: number }>();
	return ({ createDefault, config }) => {
		let previousOrder: RouterModelOrder | undefined;
		let rules = base;
		let classification: ReturnType<typeof runClassifier> | undefined;
		let paidCalls = 0;
		let stickyModelId: string | undefined;
		let calls = 0;
		let failovers = 0;
		const fail = (modelId: string) => {
			const failures = (health.get(modelId)?.failures ?? 0) + 1;
			health.set(modelId, {
				failures,
				until:
					failures >= rules.health.failuresBeforeCooldown
						? Date.now() + rules.health.cooldownMs
						: 0,
			});
		};
		return createRoutedAgentModel({
			label,
			retryPartialOutput: false,
			rules: () => {
				const order = options.getOrder?.();
				if (order !== previousOrder) {
					// IPC can deliver an unchanged profile in a new object when the
					// user saves a different profile. Preserve a successful failover.
					if (JSON.stringify(order) !== JSON.stringify(previousOrder))
						stickyModelId = undefined;
					previousOrder = order;
					const models = [...new Set(order?.models)]
						.filter((id) => allowed.has(id))
						.slice(0, 6);
					rules = applyRouterModelOrder(base, models, order?.exclusive);
				}
				if (
					options.profile === "balance" &&
					rules.health.maxPaidCallsPerTurn > 0 &&
					paidCalls >= rules.health.maxPaidCallsPerTurn
				) {
					const free = rules.pool.filter(isPlinySelfHostedModelId);
					if (free.length) return { ...rules, pool: free };
				}
				return rules;
			},
			knownModels: () => options.knownModels,
			isHealthy: (id) => (health.get(id)?.until ?? 0) <= Date.now(),
			createDelegate: (modelId) => {
				if (!allowed.has(modelId))
					throw new Error("The router rejected an ineligible model.");
				return createDefault({ modelId });
			},
			canAttempt: () => failovers <= rules.health.maxFailoversPerTurn,
			thinkingControls: plinyThinkingControls,
			logWarning: options.logWarning,
			classify: async (request, features, rules) => {
				if (
					!rules.classifier.enabled ||
					features.isSubAgent ||
					request.signal?.aborted ||
					!allowed.has(rules.utility.classifier)
				)
					return undefined;
				classification ??= runClassifier({
					model: createDefault({ modelId: rules.utility.classifier }),
					request,
					features,
					rules,
				});
				return (await classification).classification;
			},
			features: (request) => ({
				estimatedTokens: estimateRequestInputTokens(request),
				mode: "act",
				prompt: latestUserRequest(request.messages),
				hasImages: request.messages.some((message) =>
					message.content.some(
						(part) =>
							part.type === "image" ||
							(part.type === "tool-result" && containsImage(part.output)),
					),
				),
				isSubAgent: Boolean(config.parentAgentId),
				callIndex: ++calls,
				stickyModelId,
			}),
			observer: {
				onCallStart: ({ modelId, decision }) => {
					if (!isPlinySelfHostedModelId(modelId)) paidCalls++;
					options.onEvent?.({
						kind: "start",
						modelId,
						route: decision.routeName,
					});
				},
				onCallSuccess: ({ modelId }) => {
					health.delete(modelId);
					stickyModelId = modelId;
					options.onEvent?.({ kind: "success", modelId });
				},
				onFailover: ({ modelId, nextModelId, error }) => {
					failovers++;
					fail(modelId);
					if (stickyModelId === modelId) stickyModelId = undefined;
					options.onEvent?.({
						kind: "failover",
						modelId,
						nextModelId:
							failovers <= rules.health.maxFailoversPerTurn
								? nextModelId
								: undefined,
						error,
					});
				},
				onCallError: ({ modelId, error }) =>
					options.onEvent?.({ kind: "error", modelId, error }),
			},
		});
	};
}
