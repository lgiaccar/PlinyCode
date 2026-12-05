type MemoryBudgetSize = { unit: "tokens" | "percent"; value: number };

export function parseMemoryBudget(
	value: string | number,
): MemoryBudgetSize | "auto" | undefined {
	if (String(value).trim().toLowerCase() === "auto") return "auto";
	const match = String(value)
		.trim()
		.match(/^(\d+(?:\.\d+)?)\s*(%)?$/);
	if (!match) return undefined;
	const amount = Number(match[1]);
	if (match[2] ? amount > 100 : !Number.isInteger(amount) || amount > 64_000)
		return undefined;
	return { unit: match[2] ? "percent" : "tokens", value: amount };
}

export function memoryBudgetTokens(
	value: string | number,
	contextWindow: number,
): number {
	const parsed = parseMemoryBudget(value);
	const window =
		Number.isFinite(contextWindow) && contextWindow > 0
			? contextWindow
			: 32_000;
	if (parsed === "auto") return Math.min(4000, Math.floor(window * 0.04));
	if (!parsed) return 0;
	return parsed.unit === "percent"
		? Math.round((parsed.value / 100) * window)
		: parsed.value;
}
