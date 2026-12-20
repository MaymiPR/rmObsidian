import { App, Modal, Setting, setIcon } from "obsidian";
import { Piece, Row, sideBySide, wordPieces } from "./model";

export type Choice = "remarkable" | "obsidian" | "both";

/** The two versions of a note side by side, and three ways to settle them. */
export class CompareModal extends Modal {
	constructor(
		app: App,
		private path: string,
		private remarkable: string,
		private obsidian: string,
		private settle: (choice: Choice) => Promise<void>,
	) {
		super(app);
	}

	onOpen() {
		this.modalEl.addClass("rmobsidian-compare-modal");
		const cut = this.path.lastIndexOf("/");
		this.titleEl.setText(this.path.slice(cut + 1).replace(/\.md$/, ""));
		const el = this.contentEl;
		if (cut >= 0) el.createDiv({ cls: "rmobsidian-modal-explain", text: this.path.slice(0, cut) });

		const rows = sideBySide(this.remarkable, this.obsidian);
		const differing = rows.filter((row) => row.kind !== "same").length;
		const view = el.createDiv({ cls: "rmobsidian-compare" });
		// on a phone one side shows at a time, chosen by its head; on a wide screen both show
		const head = view.createDiv({ cls: "rmobsidian-compare-head" });
		const heads = [
			this.columnHead(head, "remarkable", "remarkable", "On the reMarkable"),
			this.columnHead(head, "obsidian", "vault", "In the vault"),
		];
		const show = (side: "remarkable" | "obsidian") => {
			view.dataset.show = side;
			for (const cell of heads) cell.setAttribute("aria-pressed", String(cell.dataset.side === side));
		};
		for (const cell of heads) cell.addEventListener("click", () => show(cell.dataset.side === "obsidian" ? "obsidian" : "remarkable"));
		show("remarkable");
		const body = view.createDiv({ cls: "rmobsidian-compare-body" });
		for (const row of rows) this.drawRow(body, row);

		const foot = el.createDiv({ cls: "rmobsidian-modal-foot" });
		foot.createDiv({
			cls: "rmobsidian-count",
			text: differing === 1 ? "1 line differs" : `${differing} lines differ`,
		});
		const pick = (choice: Choice) => () => {
			void this.settle(choice).then(() => this.close());
		};
		new Setting(foot)
			.addButton((button) => button.setButtonText("Keep the reMarkable's").setTooltip("The note stays as it is now").onClick(pick("remarkable")))
			.addButton((button) => button.setButtonText("Keep the vault's").setTooltip("Your version replaces the reMarkable's").onClick(pick("obsidian")))
			.addButton((button) =>
				button.setButtonText("Keep both").setTooltip("Every line of either version, once, in order").setCta().onClick(pick("both")),
			);
	}

	onClose() {
		this.contentEl.empty();
	}

	private columnHead(el: HTMLElement, side: "remarkable" | "obsidian", icon: string, label: string): HTMLElement {
		const cell = el.createEl("button", { cls: `rmobsidian-compare-title rmobsidian-side-${side}` });
		cell.dataset.side = side;
		setIcon(cell.createSpan({ cls: "rmobsidian-compare-icon" }), icon);
		cell.createSpan({ text: label });
		return cell;
	}

	private drawRow(el: HTMLElement, row: Row) {
		const line = el.createDiv({ cls: `rmobsidian-compare-row is-${row.kind}` });
		this.drawCell(line, "remarkable", row.remarkable, row.kind === "changed" ? row.obsidian : null);
		this.drawCell(line, "obsidian", row.obsidian, row.kind === "changed" ? row.remarkable : null);
	}

	private drawCell(el: HTMLElement, side: "remarkable" | "obsidian", text: string | null, other: string | null) {
		const cell = el.createDiv({ cls: `rmobsidian-compare-cell rmobsidian-side-${side}` });
		if (text === null) {
			cell.addClass("is-missing");
			return;
		}
		if (text === "") {
			cell.setText(" ");
			return;
		}
		const pieces: Piece[] = other === null ? [{ text, differs: false }] : wordPieces(text, other);
		for (const piece of pieces) {
			if (piece.differs) cell.createSpan({ cls: "rmobsidian-word", text: piece.text });
			else cell.appendText(piece.text);
		}
	}
}
