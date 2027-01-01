// The Obsidian view for a puzzle note: load, save, and hand the pane to the game.

import { type Menu, TextFileView, type WorkspaceLeaf } from 'obsidian';
import { ICON, VIEW_TYPE } from '../constants';
import { parsePuzzle, readNote, writeNote, type Puzzle } from '../model/puzzle';
import { Game } from '../view/game';
import type SudokuPlugin from '../main';

export class SudokuView extends TextFileView {
	private game: Game | null = null;
	private puzzle: Puzzle | null = null;
	/** The note around the puzzle, kept as it was */
	private head = '';
	private tail = '';
	/** Text of a note that could not be read as a puzzle. While set, nothing is written over it. */
	private unreadable: string | null = null;
	private errorEl: HTMLElement | null = null;

	constructor(
		leaf: WorkspaceLeaf,
		private readonly plugin: SudokuPlugin,
	) {
		super(leaf);
	}

	getViewType(): string {
		return VIEW_TYPE;
	}

	getDisplayText(): string {
		return this.file?.basename ?? 'Sudoku';
	}

	getIcon(): string {
		return ICON;
	}

	canAcceptExtension(extension: string): boolean {
		return extension === 'md';
	}

	async onOpen(): Promise<void> {
		await super.onOpen();
		this.contentEl.addClass('sudoku-view');
	}

	async onClose(): Promise<void> {
		this.game?.destroy();
		this.game = null;
		await super.onClose();
	}

	getViewData(): string {
		if (this.unreadable !== null || !this.puzzle) return this.unreadable ?? this.data;
		// Ink still waiting to be read is read first, so what is saved is whole.
		this.game?.board.settle();
		return writeNote(this.puzzle, this.head, this.tail);
	}

	setViewData(data: string, _clear: boolean): void {
		this.errorEl?.remove();
		this.errorEl = null;
		this.unreadable = null;
		const note = readNote(data);
		try {
			if (!note) throw new Error('This note is marked as a sudoku but has no puzzle in it.');
			this.puzzle = parsePuzzle(note.block);
			this.head = note.head;
			this.tail = note.tail;
		} catch (e) {
			this.unreadable = data;
			this.puzzle = null;
			this.game?.destroy();
			this.game = null;
			this.errorEl = this.contentEl.createDiv({ cls: 'sudoku-error', text: e instanceof Error ? e.message : String(e) });
			return;
		}
		if (this.game) this.game.setPuzzle(this.puzzle);
		else {
			this.game = new Game(this.contentEl, this.puzzle, {
				options: () => this.plugin.boardOptions(),
				changed: () => this.requestSave(),
				another: () => void this.plugin.another(this),
				biggest: () => this.plugin.settings.gridSize,
				resize: (px) => this.plugin.resize(px),
				padShown: { get: () => this.plugin.padShown(), set: (on) => this.plugin.setPadShown(on) },
				place: { get: () => this.plugin.place(), set: (at) => this.plugin.setPlace(at) },
				full: { on: () => this.plugin.full, set: (on) => this.plugin.setFull(on) },
			});
		}
	}

	clear(): void {
		// The next setViewData replaces everything.
	}

	/** The difficulty of the puzzle showing, if it says */
	get difficulty(): string {
		return this.puzzle?.difficulty ?? '';
	}

	restyle(): void {
		this.game?.restyle();
	}

	onPaneMenu(menu: Menu, source: string): void {
		menu.addItem((item) =>
			item
				.setTitle('Open as Markdown')
				.setIcon('file-text')
				.setSection('pane')
				.onClick(() => this.plugin.openAsMarkdown(this)),
		);
		super.onPaneMenu(menu, source);
	}
}
