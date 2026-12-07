import { type Dispatch, type SetStateAction, useState } from "react";
import type { Action, Settings, State } from "./contracts";
import { BrowserSettings } from "./integration-settings";
import { McpSettings } from "./mcp-settings";
import { PermissionsEditor } from "./permissions-editor";
import type { DesktopModelCatalog } from "./router-contracts";
import { ModelPicker, RouterSettings } from "./router-settings";

/** App-wide defaults, memory, MCP servers, browser and the Pliny API key. */
export function AppSettingsDialog({
	settings,
	setSettings,
	state,
	setState,
	modelCatalog,
	credential,
	invoke,
	onManageMemories,
}: {
	settings: Settings;
	setSettings: Dispatch<SetStateAction<Settings | undefined>>;
	state: State;
	setState: (state: State) => void;
	modelCatalog?: DesktopModelCatalog;
	credential: boolean;
	invoke: (action: Action) => Promise<boolean>;
	onManageMemories: () => void;
}) {
	const [apiKey, setApiKey] = useState("");
	return (
		<div className="modal-backdrop">
			<section className="modal">
				<h2>App settings</h2>
				<section className="memory-settings" aria-label="Memory">
					<h3>Memory</h3>
					<label>
						<input
							type="checkbox"
							checked={settings.memoryEnabled}
							onChange={(event) =>
								setSettings({
									...settings,
									memoryEnabled: event.target.checked,
								})
							}
						/>
						Use memory in Desktop chats
					</label>
					<p>
						Desktop and VS Code share saved memories on this computer. Use
						/remember to save an entry and /forget to find one to remove.
					</p>
					<button type="button" onClick={onManageMemories}>
						Manage memories
					</button>
				</section>
				<label>
					<input
						type="checkbox"
						checked={settings.alwaysHideThinking}
						onChange={(event) =>
							setSettings({
								...settings,
								alwaysHideThinking: event.target.checked,
							})
						}
					/>{" "}
					Always hide thinking
				</label>
				<label>
					<input
						type="checkbox"
						checked={settings.autoCheckUpdates}
						onChange={(event) =>
							setSettings({
								...settings,
								autoCheckUpdates: event.target.checked,
							})
						}
					/>{" "}
					Check for Desktop updates automatically
				</label>
				<label>
					<input
						type="checkbox"
						checked={settings.notifyTasks}
						onChange={(event) =>
							setSettings({
								...settings,
								notifyTasks: event.target.checked,
							})
						}
					/>{" "}
					Notify me when a task finishes, fails or needs an answer
				</label>
				<p>
					Updates download and install only when you choose. DEB updates may
					request your administrator password.
				</p>
				<p>
					New tasks inherit these defaults. Existing tasks keep their own
					permissions.
				</p>
				<PermissionsEditor
					value={settings.permissions}
					onChange={(permissions) => setSettings({ ...settings, permissions })}
				/>
				<ModelPicker
					label="Default model"
					catalog={modelCatalog}
					value={settings.model}
					onChange={(model) => setSettings({ ...settings, model })}
				/>
				{modelCatalog && (
					<RouterSettings
						catalog={modelCatalog}
						orders={settings.routerOrders ?? {}}
						onChange={(routerOrders) =>
							setSettings({ ...settings, routerOrders })
						}
					/>
				)}
				<div className="row">
					<label>
						Sub-agent concurrency
						<input
							type="number"
							min="1"
							max="6"
							value={settings.subagents.maxConcurrent}
							onChange={(e) =>
								setSettings({
									...settings,
									subagents: {
										...settings.subagents,
										maxConcurrent: Number(e.target.value),
									},
								})
							}
						/>
					</label>
					<label>
						Delegation depth
						<input
							type="number"
							min="1"
							max="2"
							value={settings.subagents.maxDepth}
							onChange={(e) =>
								setSettings({
									...settings,
									subagents: {
										...settings.subagents,
										maxDepth: Number(e.target.value),
									},
								})
							}
						/>
					</label>
				</div>
				<McpSettings state={state} onState={setState} />
				<BrowserSettings />
				<h3>Pliny credentials</h3>
				<p>
					{credential
						? "A Pliny credential is available."
						: "Add your Pliny API key to start tasks."}{" "}
					Secure storage is shared with the CLI. Environment credentials take
					precedence.
				</p>
				<div className="row">
					<input
						type="password"
						aria-label="Pliny API key"
						autoComplete="off"
						value={apiKey}
						onChange={(e) => setApiKey(e.target.value)}
					/>
					<button
						type="button"
						disabled={!apiKey.trim()}
						onClick={async () => {
							if (await invoke({ type: "saveKey", key: apiKey })) setApiKey("");
						}}
					>
						Save key
					</button>
				</div>
				<p className="quiet">
					Desktop preview: browser connection, MCP setup and PR controls are
					tracked in the implementation plan.
				</p>
				<div className="modal-actions">
					<button
						type="button"
						onClick={() => {
							setSettings(undefined);
							setApiKey("");
						}}
					>
						Cancel
					</button>
					<button
						type="button"
						className="send"
						onClick={async () => {
							if (await invoke({ type: "settings", settings }))
								setSettings(undefined);
						}}
					>
						Save defaults
					</button>
				</div>
			</section>
		</div>
	);
}
