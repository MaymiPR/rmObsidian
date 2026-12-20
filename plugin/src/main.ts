import {
	App,
	ExtraButtonComponent,
	MarkdownView,
	Menu,
	Notice,
	Plugin,
	PluginSettingTab,
	Setting,
	SettingGroup,
	TAbstractFile,
	TFile,
	TFolder,
	addIcon,
	debounce,
	normalizePath,
	requireApiVersion,
} from "obsidian";
import {
	Choices,
	Conflict,
	ConflictMode,
	CopyDeleted,
	Request,
	TrashItem,
	SETTINGS_PATH,
	SILENT_AFTER_MS,
	STATUS_PATH,
	REQUESTS_DIR,
	parseRequestFile,
	requestId,
	requestPath,
	requestText,
	switchAsked,
	ServerStatus,
	SyncSettings,
	TextSize,
	ago,
	defaultSettings,
	diffLines,
	isOn,
	parentOf,
	parseSettings,
	parseStatus,
} from "./model";
import { FolderModal, summary } from "./folders";
import { findSpelling, spellings, writeTo } from "./spelling";
import { AgreeModal, Line, ListModal } from "./lists";
import { Choice, CompareModal } from "./compare";
import { remarkableNumbering } from "./numbers";
import { numbersFor, renumber } from "./reading";

const ICON = "rmobsidian";
// The rmObsidian mark on Obsidian's 100 x 100 icon grid: a reMarkable with a flake of volcanic glass.
const ICON_SVG =
	'<g transform="scale(1.0417)" fill="none">' +
	'<rect x="19" y="7" width="58" height="82" rx="11" stroke="currentColor" stroke-width="5"/>' +
	'<path d="M49.5 23.5 L63 44.5 L56.5 70 L41 72.5 L33 48.5 Z" fill="currentColor" stroke="currentColor" stroke-width="4" stroke-linejoin="round"/>' +
	'<path d="M47.5 51 L49.9 18.5 M47.5 51 L58.6 74.5 M47.5 51 L28.1 47.7" stroke="var(--background-primary)" stroke-width="2.6"/>' +
	"</g>";

/** The vault folder the server keeps for the reMarkable's notebooks, its trash, ink and its own two files. */
const REMARKABLE_DIR = "reMarkable";

type FolderKind = "send" | "import";

export default class RmObsidianPlugin extends Plugin {
	settings: SyncSettings = defaultSettings();
	status: ServerStatus | null = null;
	/** The requests that are files of their own and not yet reported done. */
	private filed: Request[] = [];
	/** True once the settings came from the file or from what the server reported. */
	ready = false;
	private tab: RmObsidianSettingTab | null = null;
	private barEl: HTMLElement | null = null;
	private seenConflicts: Set<string> | null = null;

	async onload() {
		addIcon(ICON, ICON_SVG);
		this.tab = new RmObsidianSettingTab(this.app, this);
		this.addSettingTab(this.tab);

		// List numbers as the reMarkable counts them, for notes that sync. Display only.
		this.registerEditorExtension(remarkableNumbering((path) => this.settings.display.remarkableNumbers && this.syncs(path)));
		// The same in the reading view, where each drawn block is renumbered.
		this.registerMarkdownPostProcessor((el, ctx) => {
			if (!this.settings.display.remarkableNumbers || !this.syncs(ctx.sourcePath)) return;
			if (!el.querySelector("ol")) return;
			const section = ctx.getSectionInfo(el);
			if (section) renumber(el, numbersFor(section.text, section.lineStart, section.lineEnd));
		});
		this.barEl = this.addStatusBarItem();
		this.barEl.addClass("mod-clickable");
		this.barEl.addEventListener("click", () => {
			const first = this.openConflicts()[0];
			if (first) void this.compare(first);
		});
		this.addCommand({
			id: "compare-conflict",
			name: "Compare a note changed in both places",
			checkCallback: (checking) => {
				const first = this.openConflicts()[0];
				if (!first) return false;
				if (!checking) void this.compare(first);
				return true;
			},
		});

		this.addCommand({
			id: "edit-as-notebook",
			name: "Edit this note on the reMarkable as a notebook",
			checkCallback: (checking) => this.switchCommand(checking, "notebook"),
		});
		this.addCommand({
			id: "back-to-document",
			name: "Turn this note back into a document on the reMarkable",
			checkCallback: (checking) => this.switchCommand(checking, "pdf"),
		});
		this.addCommand({
			id: "archive-on-server",
			name: "Archive this note's reMarkable copy on the server",
			checkCallback: (checking) => {
				const file = this.app.workspace.getActiveFile();
				if (!file || !this.archivable(file)) return false;
				if (!checking) void this.archiveNote(file);
				return true;
			},
		});
		this.registerEvent(
			this.app.workspace.on("file-menu", (menu: Menu, file: TAbstractFile) => {
				if (!(file instanceof TFile)) return;
				const mode = this.remarkableMode(file);
				if (mode !== null) {
					menu.addItem((item) =>
						item
							.setTitle(mode === "notebook" ? "Turn back into a document on the reMarkable" : "Edit on the reMarkable as a notebook")
							.setIcon(ICON)
							.onClick(() => void this.switchNote(file, mode === "notebook" ? "pdf" : "notebook")),
					);
				}
				if (this.archivable(file)) {
					menu.addItem((item) =>
						item
							.setTitle("Archive on the server")
							.setIcon("archive")
							.onClick(() => void this.archiveNote(file)),
					);
				}
			}),
		);

		const changed = debounce(() => void this.reload(), 400, true);
		const watch = (file: { path: string }) => {
			const path = file.path.toLowerCase();
			if (path === STATUS_PATH.toLowerCase() || path === SETTINGS_PATH.toLowerCase() || path.startsWith(`${REQUESTS_DIR.toLowerCase()}/`)) changed();
		};
		this.registerEvent(this.app.vault.on("modify", watch));
		this.registerEvent(this.app.vault.on("create", watch));
		// a note deleted by hand in the reMarkable folder can leave its folder behind, empty
		const tidy = debounce(() => void this.tidyEmptyFolders(), 2000, true);
		this.registerEvent(
			this.app.vault.on("delete", (file) => {
				watch(file);
				if (file.path.startsWith(`${REMARKABLE_DIR}/`)) tidy();
			}),
		);
		this.app.workspace.onLayoutReady(() => void this.reload());
	}

	/** Read both files again and redraw the settings screen if it is open. */
	async reload() {
		const statusText = await this.readText(STATUS_PATH);
		this.status = statusText === null ? null : parseStatus(statusText);
		const settingsText = await this.readText(SETTINGS_PATH);
		const fromFile = settingsText === null ? null : parseSettings(settingsText);
		if (fromFile) {
			this.settings = fromFile;
			this.ready = true;
		} else if (settingsText === null && this.status && this.status.settingsFrom === "note" && !this.ready) {
			// First run: start from what the server is doing now, so nothing changes by
			// itself, and save it. From then on the server follows this file. (If the server
			// already follows a settings file, that file exists on another device and is on
			// its way here; writing a fresh one now would overwrite it.)
			this.settings = defaultSettings();
			this.settings.send = { ...this.status.choices.send };
			this.settings.import = { ...this.status.choices.import };
			this.settings.paused = this.status.paused;
			this.ready = true;
			// only as a new file: one that arrived meanwhile, under either spelling, is the settings
			// (its own create or modify event reads it again)
			if (!(await this.writeText(SETTINGS_PATH, this.serialize(this.settings), true))) {
				this.ready = false;
				return;
			}
		}
		// A request the server reports as done has no reason to stay in the settings file.
		const done = new Set(this.status?.done ?? []);
		this.filed = (await this.readRequestFiles()).filter((r) => !done.has(r.id));
		if (this.ready && this.settings.requests.some((r) => done.has(r.id))) {
			await this.update((s) => {
				s.requests = s.requests.filter((r) => !done.has(r.id));
			});
		}
		this.announce();
		this.tab?.refresh();
		this.app.workspace.updateOptions();            // open editors pick up a changed display setting
		if (this.ready) await this.tidyEmptyFolders();
	}

	/**
	 * Removes empty folders inside the reMarkable folder, which belongs to the server. LiveSync
	 * syncs files, not folders: a folder emptied by hand (or emptied while LiveSync keeps empty
	 * folders) stays on this device, and the server can not see it to take it away. Folders
	 * elsewhere in the vault are yours and are left alone.
	 */
	async tidyEmptyFolders() {
		const top = this.app.vault.getAbstractFileByPath(REMARKABLE_DIR);
		if (!(top instanceof TFolder)) return;
		const walk = async (folder: TFolder): Promise<boolean> => {
			let empty = true;
			for (const child of [...folder.children]) {
				if (!(child instanceof TFolder) || !(await walk(child))) empty = false;
			}
			if (empty && folder !== top) await this.app.fileManager.trashFile(folder);
			return empty;
		};
		await walk(top);
	}

	/** The status bar, and a notice when a new conflict turns up. */
	private announce() {
		const conflicts = this.status?.conflicts ?? [];
		const waiting = this.status?.waiting ? 1 : 0;
		const parts: string[] = [];
		if (conflicts.length > 0) parts.push(conflicts.length === 1 ? "1 conflict" : `${conflicts.length} conflicts`);
		if (waiting > 0) parts.push("removals waiting");
		this.barEl?.setText(parts.length > 0 ? `rmObsidian: ${parts.join(", ")}` : "");
		const ids = new Set(conflicts.map((c) => c.id));
		if (this.seenConflicts !== null) {
			for (const c of conflicts) {
				if (!this.seenConflicts.has(c.id)) {
					this.announceConflict(c);
				}
			}
		}
		this.seenConflicts = ids;
	}

	/** A notice that stays until it is dealt with, with a button that opens the comparison. */
	private announceConflict(conflict: Conflict) {
		const name = conflict.note.slice(conflict.note.lastIndexOf("/") + 1).replace(/\.md$/, "");
		const body = createFragment();
		body.createDiv({ text: `${name} was changed on the reMarkable and here.` });
		body.createDiv({ cls: "rmobsidian-notice-detail", text: "Both versions are kept until you choose." });
		const button = body.createEl("button", { cls: "mod-cta rmobsidian-notice-button", text: "Compare" });
		const notice = new Notice(body, 0);
		button.addEventListener("click", (event) => {
			event.stopPropagation();
			notice.hide();
			void this.compare(conflict);
		});
	}

	/** Open the two versions of a conflict side by side. */
	async compare(conflict: Conflict, after?: () => void) {
		const both = await this.versions(conflict);
		if (!both) {
			new Notice("One of the two versions is no longer there.");
			return;
		}
		new CompareModal(this.app, conflict.note, both.remarkable, both.mine, async (choice) => {
			await this.settle(conflict, choice);
			after?.();
		}).open();
	}

	/** The conflicts still waiting: those whose kept copy is still in the vault. */
	openConflicts(): Conflict[] {
		return (this.status?.conflicts ?? []).filter((c) => this.app.vault.getAbstractFileByPath(c.copy) !== null);
	}

	/** Draw open notes in reading view again, after a setting that changes how they look. */
	redrawReading() {
		this.app.workspace.iterateAllLeaves((leaf) => {
			if (leaf.view instanceof MarkdownView) leaf.view.previewMode.rerender(true);
		});
	}

	/** Is this note one that travels: sent to the reMarkable, or brought in from it? */
	syncs(path: string): boolean {
		if (!this.ready || !path.endsWith(".md")) return false;
		return path.startsWith("reMarkable/") || isOn(this.settings.send, parentOf(path) ?? "");
	}

	/** How a note is on the reMarkable: as a document, as a notebook, or not at all (null). */
	remarkableMode(file: TFile): "pdf" | "notebook" | null {
		if (!this.ready || file.extension !== "md" || file.path.startsWith("reMarkable/")) return null;
		if (this.status?.asNotebook.includes(file.path)) return "notebook";
		return isOn(this.settings.send, parentOf(file.path) ?? "") ? "pdf" : null;
	}

	/**
	 * Can this note's reMarkable copy be archived: a sent note, or a note made from a notebook, when the server is
	 * rmfakecloud (the retired rmObsidian Server had no archive). The server says so in Recent activity when it has
	 * no copy.
	 */
	archivable(file: TFile): boolean {
		if (!this.ready || file.extension !== "md" || !this.status?.server.startsWith("rmfakecloud")) return false;
		if (file.path.startsWith("reMarkable/")) {
			return !file.path.startsWith("reMarkable/Trash/") && !file.path.startsWith("reMarkable/Ink/") && parentOf(file.path) !== "reMarkable";
		}
		return this.remarkableMode(file) !== null;
	}

	async archiveNote(file: TFile) {
		await this.request({ type: "archive", target: file.path });
		new Notice("Asked for. At the server's next pass the reMarkable copy goes to Archive on rmfakecloud-rs, where Restore brings it back. The note stays here and no longer syncs.");
	}

	private switchCommand(checking: boolean, to: "notebook" | "pdf"): boolean {
		const file = this.app.workspace.getActiveFile();
		if (!file) return false;
		const mode = this.remarkableMode(file);
		if (mode === null || mode === to) return false;
		if (!checking) void this.switchNote(file, to);
		return true;
	}

	async switchNote(file: TFile, to: "notebook" | "pdf") {
		await this.request({ type: "switch", target: file.path, to });
		new Notice(
			to === "notebook"
				? "Asked for. After the reMarkable's next sync, a notebook takes the document's place."
				: "Asked for. After the reMarkable's next sync, the document is back.",
		);
	}

	/** Settle a conflict. The note holds the reMarkable's version, the copy holds this vault's. */
	async settle(conflict: Conflict, choice: Choice) {
		const note = this.app.vault.getAbstractFileByPath(conflict.note);
		const copy = this.app.vault.getAbstractFileByPath(conflict.copy);
		if (!(note instanceof TFile) || !(copy instanceof TFile)) {
			new Notice("One of the two versions is no longer there.");
			return;
		}
		if (choice !== "remarkable") {
			const remarkable = await this.app.vault.read(note);
			const mine = await this.app.vault.read(copy);
			// "Both" keeps every line of either version, in order, once.
			const text = choice === "obsidian" ? mine : diffLines(remarkable, mine).map((line) => line.text).join("\n");
			await this.app.vault.modify(note, text);
		}
		await this.app.fileManager.trashFile(copy);
		new Notice(choice === "remarkable" ? "Kept the reMarkable's version." : "Saved. It goes to the reMarkable at the next sync.");
	}

	async versions(conflict: Conflict): Promise<{ remarkable: string; mine: string } | null> {
		const note = this.app.vault.getAbstractFileByPath(conflict.note);
		const copy = this.app.vault.getAbstractFileByPath(conflict.copy);
		if (!(note instanceof TFile) || !(copy instanceof TFile)) return null;
		return { remarkable: await this.app.vault.read(note), mine: await this.app.vault.read(copy) };
	}

	/** Ask the server to do something once. */
	async request(request: Omit<Request, "id">) {
		const id = requestId(Date.now(), Math.random());
		if (this.status?.requestFiles) {
			await this.fileRequest({ id, ...request, at: Date.now() });
			return;
		}
		await this.update((s) => {
			s.requests.push({ id, ...request });
		});
	}

	/**
	 * A request as a file of its own, for a server that says it reads them: two devices that ask at
	 * once write two files, where one list in the settings file would keep only one device's.
	 * The server deletes the file once it is done; the plugin never does.
	 */
	private async fileRequest(request: Request) {
		const path = requestPath(request.id);
		if (!this.ready || path === null) {
			new Notice("rmObsidian has no report from the server yet, so nothing can be asked of it.");
			return;
		}
		if (!(await this.app.vault.adapter.exists(REQUESTS_DIR))) await this.app.vault.createFolder(REQUESTS_DIR).catch(() => undefined);
		await this.app.vault.create(path, requestText(request));
		this.filed.push(request);
		this.tab?.refresh();
	}

	/** The requests in the requests folder, as the disk has them: the folder's own files only. */
	private async readRequestFiles(): Promise<Request[]> {
		const adapter = this.app.vault.adapter;
		if (!(await adapter.exists(REQUESTS_DIR))) return [];
		const out: Request[] = [];
		for (const path of (await adapter.list(REQUESTS_DIR)).files) {
			const text = await adapter.read(path).catch(() => null);
			const request = text === null ? null : parseRequestFile(path.slice(path.lastIndexOf("/") + 1), text);
			if (request) out.push(request);
		}
		return out;
	}

	/** Everything asked and not yet reported done, in the settings file's list or as a file. */
	private pending(): Request[] {
		return [...this.settings.requests, ...this.filed];
	}

	/** Has this been asked for, and not yet reported as done? */
	asked(type: Request["type"], target?: string): boolean {
		return this.pending().some((r) => r.type === type && r.target === target);
	}

	/** What a request of this kind not yet reported done asks for, or null when there is none. */
	switchAsked(type: "importFiles" | "keepHandwriting"): boolean | null {
		return switchAsked(this.pending(), type);
	}

	/**
	 * Ask the server to switch something it holds itself: the vault under the reMarkable's Import files,
	 * or a removed note's notebook kept in Archive.
	 */
	async askSwitch(type: "importFiles" | "keepHandwriting", on: boolean) {
		const id = requestId(Date.now(), Math.random());
		if (this.status?.requestFiles) {
			// the newest file stands, so one is written only when it changes what is asked or what is so
			const now = this.switchAsked(type) ?? this.status[type];
			if (now !== on) await this.fileRequest({ id, type, target: on ? "on" : "off", at: Date.now() });
			return;
		}
		await this.update((s) => {
			// one request stands: the last word
			s.requests = s.requests.filter((r) => r.type !== type);
			if (this.status?.[type] !== on) s.requests.push({ id, type, target: on ? "on" : "off" });
		});
	}

	/** Move something out of the vault's trash, back to where it was. */
	async restore(item: TrashItem) {
		const file = this.app.vault.getAbstractFileByPath(item.path);
		if (!file) {
			new Notice("That item is no longer in the trash.");
			return;
		}
		const target = normalizePath(item.from);
		if (this.app.vault.getAbstractFileByPath(target)) {
			new Notice(`Something is already at ${target}. Move it away first.`);
			return;
		}
		const folder = parentOf(target);
		if (folder !== null && this.app.vault.getAbstractFileByPath(folder) === null) {
			await this.app.vault.createFolder(folder);
		}
		await this.app.fileManager.renameFile(file, target);
		new Notice(`Restored ${target}`);
	}

	/** Change the settings: read the newest file first, so a change made on another device is kept. */
	async update(change: (settings: SyncSettings) => void) {
		if (!this.ready) {
			new Notice("rmObsidian has no report from the server yet, so settings cannot be changed.");
			return;
		}
		const text = await this.readText(SETTINGS_PATH);
		const latest = text === null ? null : parseSettings(text);
		const next = latest ?? this.settings;
		change(next);
		this.settings = next;
		await this.writeText(SETTINGS_PATH, this.serialize(next));
	}

	private serialize(settings: SyncSettings): string {
		const sorted = (choices: Choices) =>
			Object.fromEntries(Object.entries(choices).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
		return JSON.stringify({ ...settings, send: sorted(settings.send), import: sorted(settings.import) }, null, "\t") + "\n";
	}

	/** The file named `name` whatever the case of its letters, or null when no spelling of it is there. */
	private async readText(name: string): Promise<string | null> {
		const listed = findSpelling(this.vaultPaths(), name);
		const file = listed === null ? null : this.app.vault.getAbstractFileByPath(listed);
		if (file instanceof TFile) return this.app.vault.read(file);
		// on disk but not listed by Obsidian yet
		for (const path of spellings(name)) {
			if (await this.app.vault.adapter.exists(path)) return this.app.vault.adapter.read(path);
		}
		return null;
	}

	/**
	 * Writes the file named `name` where it is, under the spelling it has (the server renames it,
	 * never the plugin). A new file is made only after neither Obsidian's list nor the disk shows
	 * any spelling of it, and one that appears meanwhile is not written over. With `createOnly`,
	 * only a new file is made: one that is there under either spelling is left as it is. False
	 * when nothing was written.
	 */
	private async writeText(name: string, text: string, createOnly = false): Promise<boolean> {
		const onDisk = new Set<string>();
		for (const path of spellings(name)) {
			if (await this.app.vault.adapter.exists(path)) onDisk.add(path);
		}
		const to = writeTo(name, this.vaultPaths(), (path) => onDisk.has(path), createOnly);
		if (to.kind === "leave") return false;
		if (to.kind === "modify") {
			const file = this.app.vault.getAbstractFileByPath(to.path);
			if (file instanceof TFile) {
				await this.app.vault.modify(file, text);
				return true;
			}
		}
		if (to.kind !== "create") {
			await this.app.vault.adapter.write(to.path, text);
			return true;
		}
		const folder = parentOf(to.path);
		if (folder !== null && this.app.vault.getAbstractFileByPath(folder) === null) {
			await this.app.vault.createFolder(folder);
		}
		try {
			await this.app.vault.create(to.path, text);
			return true;
		} catch {
			// it appeared between the look and the write, from another device or the server: it is
			// kept, and read again with the next change
			new Notice("rmObsidian: the settings file arrived from another device just now; it was not written over.");
			return false;
		}
	}

	private vaultPaths(): string[] {
		return this.app.vault.getFiles().map((file) => file.path);
	}
}

type FoldId = "notes" | "notebooks" | "rules" | "advanced";
type Mood = "ok" | "warn" | "busy" | "";

const plural = (count: number, one: string) => (count === 1 ? `1 ${one}` : `${count} ${one}s`);
const when = (seconds: number) => ago(new Date(seconds * 1000).toISOString(), Date.now());
const TEXT_SIZES: Record<TextSize, string> = { small: "Small", medium: "Medium", large: "Large" };
const CONFLICT_MODES: Record<ConflictMode, string> = {
	ask: "Always ask me",
	join: "Join, ask about the rest",
	remarkable: "Join, the reMarkable wins",
	obsidian: "Join, the vault wins",
};
const REMOVALS: Record<"trash" | "permanent", string> = { trash: "To Trash", permanent: "Delete for good" };
const COPY_DELETED: Record<CopyDeleted, string> = { keep: "Keep the original, stop syncing", restore: "Restore the copy", delete: "Delete the original too" };

/**
 * The settings screen: the server's Obsidian page, as far as a vault can do what it does. The same
 * names, order and grouping: the sync's state, what needs an answer, the folders, then the settings
 * as groups that open in place. Every row and group is Obsidian's own, so the app draws the frame,
 * on a phone as on a computer; the plugin draws none. What needs the server itself (the tablet's patches, config.qml, the
 * database, the heartbeat address, disconnecting) stays on the server's page.
 */
class RmObsidianSettingTab extends PluginSettingTab {
	private open = false;
	private bodyEl: HTMLElement | null = null;
	private lineEl: HTMLElement | null = null;
	private wordEl: HTMLElement | null = null;
	private drawnFor = "";
	/** The settings rows that are open: they stay so while the screen is redrawn. */
	private folds = new Set<FoldId>();

	constructor(
		app: App,
		private plugin: RmObsidianPlugin,
	) {
		super(app, plugin);
	}

	display() {
		this.open = true;
		this.containerEl.empty();
		this.containerEl.addClass("rmobsidian-settings");
		this.bodyEl = this.containerEl.createDiv();
		this.drawnFor = "";
		this.refresh();
	}

	hide() {
		this.open = false;
	}

	/** Redraw when something shown changed; otherwise only the time of the last sync. */
	refresh() {
		if (!this.open || !this.bodyEl) return;
		const { settings, status, ready } = this.plugin;
		const conflicts = this.plugin.openConflicts().map((c) => c.id);
		const silent = status ? Date.now() - Date.parse(status.time) > SILENT_AFTER_MS : false;
		const key = JSON.stringify([ready, settings, status ? { ...status, time: "" } : null, conflicts, silent]);
		if (key === this.drawnFor) {
			this.lineEl?.setText(this.syncLine());
			if (this.wordEl) this.state(this.wordEl, ...this.syncWord());
			return;
		}
		this.drawnFor = key;
		const top = this.containerEl.scrollTop;
		this.drawBody(this.bodyEl);
		this.containerEl.scrollTop = top;
	}

	private syncLine(): string {
		const { status, ready } = this.plugin;
		if (!status) return "No report from the server in this vault yet";
		if (!ready) return "The settings from another device are not here yet";
		const { notebooks, notes, asNotebook } = status.counts;
		const parts = [this.plugin.asked("sync") ? "Syncing now" : `Synced ${ago(status.time, Date.now())}`, plural(notes, "note"), plural(notebooks, "notebook")];
		if (asNotebook > 0) parts.push(`${asNotebook} open as a notebook`);
		return parts.join(" · ");
	}

	private syncWord(): [Mood, string] {
		const { status, ready } = this.plugin;
		if (!status || !ready) return ["busy", "Starting"];
		if (Date.now() - Date.parse(status.time) > SILENT_AFTER_MS) return ["warn", "No report"];
		if (!status.ok) return ["warn", "Failed"];
		if (this.plugin.asked("sync")) return ["busy", "Syncing"];
		if (status.paused) return ["", "Paused"];
		if (status.waiting || this.plugin.openConflicts().length > 0) return ["warn", "Needs you"];
		return ["ok", "Connected"];
	}

	private drawBody(el: HTMLElement) {
		el.empty();
		const { settings, status, ready } = this.plugin;
		// what only a server that reports it can be asked for
		const asks = ready && status !== null && status.importFiles !== null;

		const now = this.group(el);
		// the state word, then how the sync stands, as the row's own second line
		const said = createFragment();
		this.wordEl = said.createSpan({ cls: "rmobsidian-state" });
		this.state(this.wordEl, ...this.syncWord());
		this.lineEl = said.createSpan({ cls: "rmobsidian-line", text: this.syncLine() });
		const sync = new Setting(now).setName("Sync").setDesc(said);
		if (asks) {
			sync.addButton((button) =>
				button
					.setButtonText("Sync now")
					.setDisabled(this.plugin.asked("sync") || settings.paused)
					.onClick(() => void this.plugin.request({ type: "sync" }).then(() => this.refresh())),
			);
		}
		if (!ready || !status) return;
		this.toggle(now, "Pause everything", settings.paused, (s, on) => {
			s.paused = on;
		});

		this.drawNeeds(el, status);

		const folders = this.group(el, "Folders");
		this.folderRow(folders, "send", "Send to the reMarkable", status.vaultFolders);
		this.folderRow(folders, "import", "Bring into the vault", status.remarkableFolders);
		if (status.importFiles !== null) {
			const wanted = this.plugin.switchAsked("importFiles");
			new Setting(folders).setName("Vault under Import files").addToggle((toggle) =>
				toggle.setValue(wanted ?? status.importFiles === true).onChange((on) => {
					void this.plugin.askSwitch("importFiles", on).then(() => this.refresh());
				}),
			);
		}

		const folds = el;

		const notes = this.fold(folds, "notes", "reMarkable notes");
		this.select(notes, "Text size", TEXT_SIZES, settings.pdf.textSize, (s, value) => {
			s.pdf.textSize = value;
		});
		this.toggle(notes, "Bring handwriting back", settings.ink.bringBack, (s, on) => {
			s.ink.bringBack = on;
		});

		const notebooks = this.fold(folds, "notebooks", "Obsidian notes");
		this.toggle(notebooks, "Vault edits change the reMarkable", settings.notebooks.writeBack, (s, value) => {
			s.notebooks.writeBack = value;
		});
		this.toggle(notebooks, "Page images for typed pages", settings.notebooks.pageImages, (s, value) => {
			s.notebooks.pageImages = value;
		});
		this.toggle(
			notebooks,
			"reMarkable list numbers",
			settings.display.remarkableNumbers,
			(s, value) => {
				s.display.remarkableNumbers = value;
			},
			() => this.plugin.redrawReading(),
		);

		this.drawKept(this.drawRules(folds, settings, status), status);

		const advanced = this.fold(folds, "advanced", "Advanced");
		new Setting(advanced).setName("Recent activity").addButton((button) => button.setButtonText("Show").onClick(() => this.showLog()));
	}

	/** Notes changed on both sides, and removals held back until they are allowed. */
	private drawNeeds(el: HTMLElement, status: ServerStatus) {
		const conflicts = this.plugin.openConflicts();
		const waiting = status.waiting;
		if (conflicts.length === 0 && !waiting) return;
		const group = this.group(el, "Needs you");
		for (const conflict of conflicts) {
			new Setting(group)
				.setName(conflict.note.slice(conflict.note.lastIndexOf("/") + 1).replace(/\.md$/, ""))
				.setDesc(`Changed in both places, ${when(conflict.at)}`)
				.addButton((button) =>
					button
						.setButtonText("Compare")
						.setCta()
						.onClick(() => void this.plugin.compare(conflict, () => this.refresh())),
				);
		}
		if (!waiting) return;
		const asked = this.plugin.asked("allow", waiting.id);
		new Setting(group)
			.setName(plural(waiting.count, "removal"))
			.setDesc(asked ? "Allowed" : "Wait for your OK")
			.addButton((button) =>
				button.setButtonText("Look").onClick(() => {
					const lines: Line[] = waiting.items.map((item) => ({ title: item, detail: "" }));
					if (waiting.count > waiting.items.length) lines.push({ title: `and ${waiting.count - waiting.items.length} more`, detail: "" });
					new ListModal(this.app, plural(waiting.count, "removal"), "", () => lines).open();
				}),
			)
			.addButton((button) =>
				button
					.setButtonText("Allow")
					.setClass("mod-warning")
					.setDisabled(asked)
					.onClick(() => {
						new AgreeModal(
							this.app,
							`Allow ${plural(waiting.count, "removal")}?`,
							["Many notes left at once, which can mean a fault, such as the reMarkable being signed out. They are removed at the next sync, into the trash unless removing deletes for good."],
							// they go to the trash, which can be undone: a plain question, as on the server's page
							null,
							"Allow these removals",
							(agreed) => {
								if (agreed) void this.plugin.request({ type: "allow", target: waiting.id }).then(() => this.refresh());
							},
						).open();
					}),
			);
	}

	/** File management: what happens when things disagree or go. Returns the group, for what is kept. */
	private drawRules(folds: HTMLElement, settings: SyncSettings, status: ServerStatus): HTMLElement {
		const permanent = settings.deletions.removal === "permanent" && settings.deletions.agreed;
		const keeps = (this.plugin.switchAsked("keepHandwriting") ?? status.keepHandwriting) === true;
		const el = this.fold(folds, "rules", "File management");
		this.select(el, "Changed in both places", CONFLICT_MODES, settings.conflicts.mode, (s, value) => {
			s.conflicts.mode = value;
		});
		this.select(el, "Synced copy deleted", COPY_DELETED, settings.deletions.copyDeleted, (s, value) => {
			s.deletions.copyDeleted = value;
		});
		// a choice, not a button: only Delete for good asks, since only it cannot be undone
		new Setting(el).setName("When a note is removed").addDropdown((dropdown) =>
			dropdown
				.addOptions(REMOVALS)
				.setValue(permanent ? "permanent" : "trash")
				.onChange((picked) => {
					if (picked !== "permanent") {
						void this.plugin
							.update((s) => {
								s.deletions.removal = "trash";
								s.deletions.agreed = false;
							})
							.then(() => this.refresh());
						return;
					}
					new AgreeModal(
						this.app,
						"Delete for good?",
						[(keeps ? "" : "A removed note's notebook, with your handwriting, is deleted too. ") + "Anything removed is deleted at once, on the reMarkable and in the vault, with no trash and no way back. Large removals still wait for your OK."],
						"I understand that removed notes and documents cannot be restored.",
						"Delete for good",
						(agreed) => {
							if (!agreed) {
								dropdown.setValue("trash");
								return;
							}
							void this.plugin
								.update((s) => {
									s.deletions.removal = "permanent";
									s.deletions.agreed = true;
								})
								.then(() => this.refresh());
						},
					).open();
				}),
		);
		return el;
	}

	/** What is kept, at the end of File management. */
	private drawKept(el: HTMLElement, status: ServerStatus) {
		const trash = status.trash.length;
		const inVault = status.trash.filter((t) => t.where === "vault").length;
		const stopped = status.notSynced.length;
		// only a server that says how it stands takes the request
		if (status.keepHandwriting !== null) {
			const wanted = this.plugin.switchAsked("keepHandwriting");
			new Setting(el)
				.setName("Keep handwriting")
				.addToggle((toggle) =>
					toggle.setValue(wanted ?? status.keepHandwriting === true).onChange((on) => {
						void this.plugin.askSwitch("keepHandwriting", on).then(() => this.refresh());
					}),
				);
		}
		const stoppedRow = new Setting(el).setName("No longer synced").setDesc(String(stopped));
		if (stopped > 0) stoppedRow.addButton((button) => button.setButtonText("Show").onClick(() => this.showStopped()));
		const trashRow = new Setting(el).setName("Trash").setDesc(String(trash));
		if (trash > 0) trashRow.addButton((button) => button.setButtonText("Show").onClick(() => this.showTrash()));
		if (inVault > 0 && !this.plugin.asked("emptyTrash")) {
			trashRow.addButton((button) =>
				button
					.setButtonText("Empty")
					.setClass("mod-warning")
					.onClick(() => {
						new AgreeModal(
							this.app,
							"Empty the trash?",
							[`The ${inVault === 1 ? "item" : `${inVault} items`} in the vault's trash are deleted forever.`],
							"I understand that they cannot be restored.",
							"Empty",
							(agreed) => {
								if (agreed) void this.plugin.request({ type: "emptyTrash" }).then(() => this.refresh());
							},
						).open();
					}),
			);
		}
	}

	private showTrash() {
		const lines = (): Line[] =>
			(this.plugin.status?.trash ?? []).map((item) => {
				const left = Math.max(0, Math.ceil((this.plugin.status?.trashDays ?? 30) - (Date.now() / 1000 - item.at) / 86400));
				const until = left === 1 ? "1 day left" : `${left} days left`;
				if (item.where === "remarkable") {
					return { title: item.from, detail: `On the reMarkable, in ${parentOf(item.path) ?? "Trash"} · ${until}` };
				}
				const gone = this.app.vault.getAbstractFileByPath(item.path) === null;
				return {
					title: item.from,
					detail: gone ? "Restored" : `In the vault · ${until}`,
					action: gone ? undefined : { label: "Restore", run: () => this.plugin.restore(item) },
				};
			});
		new ListModal(this.app, "Trash", "", lines).open();
	}

	private showStopped() {
		const lines = (): Line[] =>
			(this.plugin.status?.notSynced ?? []).map((item) => {
				const asked = this.plugin.asked("resume", item.target);
				return {
					title: item.name,
					detail: asked ? "Asked" : item.archived ? "Its document is in Archive. The note is kept." : item.kind === "note" ? "Its document was deleted on the reMarkable. The note is kept." : "Its notes were deleted in the vault. The notebook is kept.",
					action: asked ? undefined : { label: "Sync again", run: () => this.plugin.request({ type: "resume", kind: item.kind, target: item.target }) },
				};
			});
		new ListModal(this.app, "No longer synced", "", lines).open();
	}

	private showLog() {
		const log = [...(this.plugin.status?.log ?? [])].reverse();
		new ListModal(this.app, "Recent activity", "", () => log.map((line) => ({ title: line, detail: "" })), {
			label: "Copy all",
			run: () => navigator.clipboard.writeText(log.join("\n")).then(() => void new Notice("Copied")),
		}).open();
	}

	/**
	 * A group of rows, with its heading: Obsidian's own group where the app has one (1.11 on), which
	 * it frames itself; before that a heading row and the rows after it. Returns where the rows go.
	 */
	private group(el: HTMLElement, heading?: string | DocumentFragment, extra?: (button: ExtraButtonComponent) => void): HTMLElement {
		if (requireApiVersion("1.11.0")) {
			const group = new SettingGroup(el);
			if (heading !== undefined) group.setHeading(heading);
			if (extra) group.addExtraButton(extra);
			return group.listEl;
		}
		const box = el.createDiv({ cls: "setting-group" });
		if (heading !== undefined) {
			const head = new Setting(box).setName(heading).setHeading();
			if (extra) head.addExtraButton(extra);
		}
		return box.createDiv({ cls: "setting-items" });
	}

	/** One state word with its dot. */
	private state(el: HTMLElement, mood: Mood, text: string) {
		el.setText(text);
		for (const m of ["ok", "warn", "busy"]) el.toggleClass(`is-${m}`, m === mood);
	}

	/**
	 * A group that opens in place: its heading is its name and nothing else, and
	 * the arrow at its end, or the heading itself, opens and closes it.
	 */
	private fold(el: HTMLElement, id: FoldId, name: string): HTMLElement {
		let arrow: ExtraButtonComponent | null = null;
		const arrowEl = (): EventTarget => arrow?.extraSettingsEl ?? el;
		const show = () => {
			const open = this.folds.has(id);
			list.toggle(open);
			arrow?.setIcon(open ? "chevron-up" : "chevron-down").setTooltip(open ? `Close ${name}` : `Open ${name}`);
			arrow?.extraSettingsEl.setAttr("aria-expanded", String(open));
		};
		const flip = () => {
			if (this.folds.has(id)) this.folds.delete(id);
			else this.folds.add(id);
			show();
		};
		const list = this.group(el, name, (button) => {
			arrow = button.onClick(flip);
		});
		const head = list.parentElement?.querySelector(":scope > .setting-item-heading");
		head?.addClass("rmobsidian-fold-head");
		head?.addEventListener("click", (event) => {
			// the arrow has its own press
			if (!event.composedPath().includes(arrowEl())) flip();
		});
		show();
		return list;
	}

	private toggle(el: HTMLElement, name: string, value: boolean, change: (settings: SyncSettings, on: boolean) => void, after?: () => void) {
		new Setting(el).setName(name).addToggle((toggle) =>
			toggle.setValue(value).onChange((on) => {
				void this.plugin
					.update((s) => change(s, on))
					.then(() => {
						after?.();
						this.refresh();
					});
			}),
		);
	}

	private select<T extends string>(el: HTMLElement, name: string, all: Record<T, string>, value: T, change: (settings: SyncSettings, value: T) => void) {
		new Setting(el).setName(name).addDropdown((dropdown) =>
			dropdown
				.addOptions(all)
				.setValue(value)
				.onChange((picked) => {
					void this.plugin.update((s) => change(s, picked as T)).then(() => this.refresh());
				}),
		);
	}

	private folderRow(el: HTMLElement, kind: FolderKind, name: string, folders: string[]) {
		const rootHint = kind === "send" ? "Notes that are in no folder" : "Notebooks that are in no folder";
		new Setting(el)
			.setName(name)
			.setDesc(summary(this.plugin.settings[kind], folders))
			.addButton((button) =>
				button.setButtonText("Choose folders").onClick(() => {
					new FolderModal(this.app, name, rootHint, folders, this.plugin.settings[kind], (choices) => this.change(kind, choices)).open();
				}),
			);
	}

	private async change(kind: FolderKind, choices: Choices) {
		await this.plugin.update((s) => {
			s[kind] = { ...choices };
		});
		this.refresh();
	}
}
