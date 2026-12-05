import { useState } from "react";
import {
	type DesktopModelCatalog,
	maxRouterModels,
	type RouterOrders,
} from "./router-contracts";

function optionLabel(model: DesktopModelCatalog["models"][number]) {
	return model.label === model.id ? model.id : `${model.label} · ${model.id}`;
}

export function ModelPicker({
	catalog,
	compact = false,
	value,
	disabled,
	label,
	onChange,
}: {
	catalog?: DesktopModelCatalog;
	compact?: boolean;
	value: string;
	disabled?: boolean;
	label: string;
	onChange: (id: string) => void;
}) {
	return (
		<label className={compact ? "composer-model" : undefined}>
			{!compact && label}{" "}
			<select
				aria-label={label}
				title={compact ? `Model · ${value}` : undefined}
				value={value}
				disabled={disabled || !catalog}
				onChange={(event) => onChange(event.target.value)}
			>
				{!catalog?.models.some((model) => model.id === value) && (
					<option value={value}>{value}</option>
				)}
				{(["Routers", "Free models", "Paid models"] as const).map((group) => (
					<optgroup key={group} label={group}>
						{catalog?.models
							.filter((model) => model.group === group)
							.map((model) => (
								<option key={model.id} value={model.id}>
									{compact ? model.label : optionLabel(model)}
								</option>
							))}
					</optgroup>
				))}
			</select>
		</label>
	);
}

export function RouterSettings({
	catalog,
	orders,
	onChange,
}: {
	catalog: DesktopModelCatalog;
	orders: RouterOrders;
	onChange: (orders: RouterOrders) => void;
}) {
	const [profile, setProfile] = useState<keyof RouterOrders>("default");
	const router = catalog.routers.find((router) => router.profile === profile);
	if (!router) return null;
	const order = orders[profile];
	const models = order?.models ?? router.defaults;
	const byId = new Map(catalog.models.map((model) => [model.id, model]));
	const addable = router.candidates.filter((id) => !models.includes(id));
	const update = (models: string[], exclusive = order?.exclusive) =>
		onChange({ ...orders, [profile]: { models, exclusive } });
	const move = (from: number, to: number) => {
		const next = [...models];
		[next[from], next[to]] = [next[to], next[from]];
		update(next);
	};
	return (
		<details className="router-settings">
			<summary>Router settings</summary>
			<label>
				Router{" "}
				<select
					aria-label="Router"
					value={profile}
					onChange={(event) =>
						setProfile(event.target.value as keyof RouterOrders)
					}
				>
					{catalog.routers.map((router) => (
						<option key={router.id} value={router.profile}>
							{byId.get(router.id)?.label}
						</option>
					))}
				</select>
			</label>
			<p>
				Main routes try these models in order. Short questions, delegated work
				and large requests have their own routes.
			</p>
			<ol aria-label="Model order">
				{models.map((id, index) => {
					const model = byId.get(id);
					const name = model?.label ?? id;
					return (
						<li key={id}>
							<div className="router-model-row">
								<span title={id}>
									{name}
									{model?.group === "Paid models" && " (paid)"}
								</span>
								<button
									type="button"
									aria-label={`Move ${name} up`}
									disabled={index === 0}
									onClick={() => move(index, index - 1)}
								>
									↑
								</button>
								<button
									type="button"
									aria-label={`Move ${name} down`}
									disabled={index === models.length - 1}
									onClick={() => move(index, index + 1)}
								>
									↓
								</button>
								<button
									type="button"
									aria-label={`Remove ${name}`}
									disabled={models.length === 1}
									onClick={() => update(models.filter((model) => model !== id))}
								>
									Remove
								</button>
							</div>
						</li>
					);
				})}
			</ol>
			<select
				value=""
				aria-label="Add a router model"
				disabled={models.length >= maxRouterModels || !addable.length}
				onChange={(event) => update([...models, event.target.value])}
			>
				<option value="">
					{models.length >= maxRouterModels
						? `At most ${maxRouterModels} models`
						: "Add a model…"}
				</option>
				{addable.map((id) => {
					const model = byId.get(id);
					return (
						<option key={id} value={id}>
							{model ? optionLabel(model) : id}
							{model?.group === "Paid models" && " (paid)"}
						</option>
					);
				})}
			</select>
			<label>
				<input
					type="checkbox"
					checked={order?.exclusive ?? false}
					onChange={(event) => update(models, event.target.checked)}
				/>{" "}
				Use only these models
			</label>
			<button
				type="button"
				disabled={!order}
				onClick={() => {
					const next = { ...orders };
					delete next[profile];
					onChange(next);
				}}
			>
				Reset router to defaults
			</button>
		</details>
	);
}
