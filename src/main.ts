// Plugin entry point: lifecycle wiring only. The puzzle lives in src/sudoku and src/model,
// the grid in src/view, the reading of handwriting in src/ink.

import { around } from 'monkey-around';
import { addIcon, MarkdownRenderChild, MarkdownView, Modal, moment, normalizePath, Notice, Plugin, TFile, WorkspaceLeaf, type App, type ViewState } from 'obsidian';
import { ICON, ICON_SVG, VIEW_TYPE } from './constants';
import { newHead, newPuzzle, parsePuzzle, PROPERTY, writeNote } from './model/puzzle';
import { SudokuView } from './obsidian/sudoku-view';
import { normalizeSettings, SudokuSettingTab, type SudokuSettings } from './settings';
import { DIFFICULTIES, DIFFICULTY_NAME, generateSoon, isDifficulty, type Difficulty } from './sudoku/generate';
import type { Board, BoardOptions } from './view/board';
import { picture } from './view/game';

/** A puzzle drawn inside another note, or in its own note read as Markdown: a picture, and a tap opens it. */
class Embed extends MarkdownRenderChild {
	board: Board | null = null;

	constructor(
		el: HTMLElement,
		private readonly plugin: SudokuPlugin,
		private readonly source: string,
		private readonly sourcePath: string,
	) {
		super(el);
	}

	onload(): void {
		const el = this.containerEl;
		try {
			const frame = el.createDiv({ cls: 'sudoku-embed' });
			this.board = picture(frame, parsePuzzle(this.source), this.plugin.boardOptions());
			frame.addEventListener('click', (e) => {
				e.preventDefault();
				void this.plugin.openPath(this.sourcePath);
			});
			this.plugin.embeds.add(this);
		} catch (e) {
			el.createDiv({ cls: 'sudoku-error', text: e instanceof Error ? e.message : String(e) });
		}
	}

	onunload(): void {
		this.plugin.embeds.delete(this);
		this.board?.destroy();
		this.board = null;
	}
}

class DifficultyModal extends Modal {
	constructor(
		app: App,
		private readonly last: Difficulty,
		private readonly choose: (difficulty: Difficulty) => void,
	) {
		super(app);
	}

	onOpen(): void {
		this.setTitle('New sudoku');
		const list = this.contentEl.createDiv({ cls: 'sudoku-choices' });
		for (const level of DIFFICULTIES) {
			const button = list.createEl('button', { text: DIFFICULTY_NAME[level], cls: level === this.last ? 'mod-cta' : '' });
			button.addEventListener('click', () => {
				this.close();
				this.choose(level);
			});
		}
	}

	onClose(): void {
		this.contentEl.empty();
	}
}

export default class SudokuPlugin extends Plugin {
	settings!: SudokuSettings;
	readonly embeds = new Set<Embed>();
	/** Panes whose puzzle note the player asked to see as Markdown, and which note */
	private readonly asMarkdown = new WeakMap<WorkspaceLeaf, string>();
	private making = false;

	async onload(): Promise<void> {
		this.settings = normalizeSettings(await this.loadData());
		addIcon(ICON, ICON_SVG);
		this.showTitleBar();

		this.registerView(VIEW_TYPE, (leaf: WorkspaceLeaf) => new SudokuView(leaf, this));
		this.openNotesAsPuzzles();
		this.registerMarkdownCodeBlockProcessor(PROPERTY, (source, el, ctx) => {
			ctx.addChild(new Embed(el, this, source, ctx.sourcePath));
		});

		this.addRibbonIcon(ICON, 'New sudoku', () => this.chooseNew());
		this.addCommand({ id: 'new', name: 'New puzzle', callback: () => this.chooseNew() });
		for (const level of DIFFICULTIES) {
			this.addCommand({ id: `new-${level}`, name: `New ${level} puzzle`, callback: () => void this.create(level) });
		}
		this.addCommand({
			id: 'full-screen',
			name: 'Full screen on or off',
			checkCallback: (checking) => {
				if (!this.app.workspace.getActiveViewOfType(SudokuView)) return false;
				if (!checking) this.setFull(!this.full);
				return true;
			},
		});
		// Also in the menu of the title bar, which may be hidden.
		this.addCommand({
			id: 'open-as-markdown',
			name: 'Open this puzzle as Markdown',
			checkCallback: (checking) => {
				const view = this.app.workspace.getActiveViewOfType(SudokuView);
				if (!view) return false;
				if (!checking) this.openAsMarkdown(view);
				return true;
			},
		});
		this.addCommand({ id: 'continue', name: 'Continue the last unfinished puzzle', callback: () => void this.continueLast() });

		this.registerEvent(
			this.app.workspace.on('css-change', () => {
				this.eachView((v) => v.restyle());
				for (const e of this.embeds) e.board?.restyle();
			}),
		);

		this.registerEvent(
			this.app.workspace.on('active-leaf-change', (leaf) => {
				// Full screen hides the app's tabs and title bar; anything but a puzzle needs them back.
				if (this.full && !(leaf?.view instanceof SudokuView)) this.setFull(false);
			}),
		);

		this.addSettingTab(new SudokuSettingTab(this.app, this));
	}

	/**
	 * Where the puzzle has been moved to in its view, css px from the middle. Kept by the
	 * app for this device alone: a phone and a tablet want it in different places.
	 */
	private padHidden: boolean | null = null;

	place(): { x: number; y: number } {
		const at = this.app.loadLocalStorage('pencil-sudoku-place') as { x?: unknown; y?: unknown } | null;
		return { x: typeof at?.x === 'number' ? at.x : 0, y: typeof at?.y === 'number' ? at.y : 0 };
	}

	setPlace(at: { x: number; y: number }): void {
		this.app.saveLocalStorage('pencil-sudoku-place', at.x || at.y ? at : null);
	}

	/**
	 * Is the number pad shown beside the grid? Kept for this device alone, like the puzzle's place.
	 * The answer is held here and only backed by storage, and stored as a word: a stored `false` may not come back as it went in.
	 */
	padShown(): boolean {
		if (this.padHidden === null) this.padHidden = String(this.app.loadLocalStorage('pencil-sudoku-pad')).includes('hidden');
		return !this.padHidden;
	}

	setPadShown(on: boolean): void {
		this.padHidden = !on;
		this.app.saveLocalStorage('pencil-sudoku-pad', on ? null : 'hidden');
	}

	/** The grid was pinched to another size: the Grid size setting follows. */
	resize(px: number): void {
		this.settings.gridSize = normalizeSettings({ ...this.settings, gridSize: px }).gridSize;
		void this.saveSettings();
	}

	full = false;

	/** The puzzle alone on the screen: the app's tabs, bars and sidebars are hidden (styles.css, `sudoku-full`). */
	setFull(on: boolean): void {
		if (on === this.full) return;
		this.full = on;
		activeDocument.body.classList.toggle('sudoku-full', on);
		this.eachView((v) => v.restyle());
	}

	onunload(): void {
		activeDocument.body.classList.remove('sudoku-full');
		activeDocument.body.classList.remove('sudoku-no-title');
		activeDocument.body.classList.remove('sudoku-paper');
		// A puzzle left open would be a dead tab once this view type is gone: hand it back as Markdown.
		this.eachView((v) => {
			if (v.file) void v.leaf.setViewState({ type: 'markdown', state: { file: v.file.path } });
		});
	}

	/** The bar above a puzzle with its name and the menu: there or not by the setting (styles.css, `sudoku-no-title`). */
	private showTitleBar(): void {
		activeDocument.body.classList.toggle('sudoku-no-title', !this.settings.titleBar);
		// Full screen in the paper look colours the whole screen as the page (styles.css).
		activeDocument.body.classList.toggle('sudoku-paper', this.settings.look === 'paper');
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
		this.showTitleBar();
		this.eachView((v) => v.restyle());
		for (const e of this.embeds) e.board?.restyle({ ...this.boardOptions(), readOnly: true });
	}

	boardOptions(): BoardOptions {
		const s = this.settings;
		return { readOnly: false, keepInk: s.keepInk, showRead: s.showRead, markMistakes: s.markMistakes, still: s.still, look: s.look, font: s.font, penSize: s.penSize, ink: s.ink };
	}

	private eachView(visit: (view: SudokuView) => void): void {
		for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
			if (leaf.view instanceof SudokuView) visit(leaf.view);
		}
	}

	// ---------------------------------------------------------------- notes that are puzzles

	/** Is this note marked as a puzzle in its properties? */
	isPuzzle(path: string): boolean {
		return !!this.app.metadataCache.getCache(path)?.frontmatter?.[PROPERTY];
	}

	/**
	 * A puzzle is a Markdown note, so the app would open it as text. This steps in where a
	 * pane is told what to show and asks for the puzzle view instead; the same thing the
	 * Excalidraw and Kanban plugins do for their notes.
	 */
	private openNotesAsPuzzles(): void {
		const wants = (leaf: WorkspaceLeaf, state: ViewState): boolean => {
			const path = (state.state as { file?: unknown } | undefined)?.file;
			return state.type === 'markdown' && typeof path === 'string' && this.asMarkdown.get(leaf) !== path && this.isPuzzle(path);
		};
		this.register(
			around(WorkspaceLeaf.prototype, {
				setViewState(next) {
					return function (this: WorkspaceLeaf, state: ViewState, eState?: unknown) {
						return next.call(this, wants(this, state) ? { ...state, type: VIEW_TYPE } : state, eState);
					};
				},
			}),
		);
		// Notes already open as text when the plugin starts (it was off, or has just been updated).
		this.app.workspace.onLayoutReady(() => {
			for (const leaf of this.app.workspace.getLeavesOfType('markdown')) {
				const file = leaf.view instanceof MarkdownView ? leaf.view.file : null;
				if (file && this.asMarkdown.get(leaf) !== file.path && this.isPuzzle(file.path)) void this.show(leaf, file.path);
			}
		});
	}

	private async show(leaf: WorkspaceLeaf, path: string): Promise<void> {
		this.asMarkdown.delete(leaf);
		await leaf.setViewState({ type: VIEW_TYPE, state: { file: path }, active: true });
	}

	openAsMarkdown(view: SudokuView): void {
		const file = view.file;
		if (!file) return;
		this.asMarkdown.set(view.leaf, file.path);
		void view.leaf.setViewState({ type: 'markdown', state: { file: file.path, mode: 'source' }, active: true });
	}

	/** Open a puzzle note to play: the tab it is already in, or a new one. */
	async openPath(path: string): Promise<void> {
		const { workspace } = this.app;
		for (const leaf of workspace.getLeavesOfType(VIEW_TYPE)) {
			if ((leaf.getViewState().state as { file?: unknown } | undefined)?.file === path) {
				workspace.setActiveLeaf(leaf, { focus: true });
				await workspace.revealLeaf(leaf);
				return;
			}
		}
		await this.show(workspace.getLeaf('tab'), path);
	}

	// ---------------------------------------------------------------- making and finding puzzles

	private chooseNew(): void {
		new DifficultyModal(this.app, this.settings.difficulty, (level) => void this.create(level)).open();
	}

	/** Another puzzle like the one in this view, in its place. */
	async another(view: SudokuView): Promise<void> {
		const level = view.difficulty;
		await this.create(isDifficulty(level) ? level : this.settings.difficulty, view.leaf);
	}

	private async folder(): Promise<string> {
		const dir = this.settings.folder ? normalizePath(this.settings.folder) : this.app.fileManager.getNewFileParent('').path;
		if (!dir || dir === '/') return '';
		// One level at a time: not every device makes the folders in between.
		let at = '';
		for (const part of dir.split('/')) {
			at = at ? `${at}/${part}` : part;
			if (!this.app.vault.getAbstractFileByPath(at)) await this.app.vault.createFolder(at).catch(() => undefined);
		}
		return dir;
	}

	private freePath(dir: string, name: string): string {
		for (let n = 1; ; n++) {
			const path = normalizePath(`${dir ? dir + '/' : ''}${name}${n > 1 ? ` ${n}` : ''}.md`);
			if (!this.app.vault.getAbstractFileByPath(path)) return path;
		}
	}

	async create(difficulty: Difficulty, leaf?: WorkspaceLeaf): Promise<void> {
		if (this.making) return;
		this.making = true;
		// Said only if it takes long enough to wonder: a hard one can take a second or two on a phone.
		let notice: Notice | null = null;
		const slow = window.setTimeout(() => (notice = new Notice('Making a puzzle…', 0)), 400);
		try {
			const made = await generateSoon(difficulty);
			const puzzle = newPuzzle(difficulty, made.given, made.solution);
			const path = this.freePath(await this.folder(), `Sudoku ${moment().format('YYYY-MM-DD')} ${DIFFICULTY_NAME[difficulty]}`);
			const file = await this.app.vault.create(path, writeNote(puzzle, newHead(difficulty), '\n'));
			if (this.settings.difficulty !== difficulty) {
				this.settings.difficulty = difficulty;
				await this.saveData(this.settings);
			}
			// Asked for by name: the note's properties have not been indexed yet, so the usual hand-over would miss it.
			await this.show(leaf ?? this.app.workspace.getLeaf(true), file.path);
		} catch (e) {
			new Notice(`Could not make a puzzle: ${e instanceof Error ? e.message : String(e)}`);
		} finally {
			window.clearTimeout(slow);
			(notice as Notice | null)?.hide();
			this.making = false;
		}
	}

	/** The puzzle most lately touched that is not finished: for picking up on another device. */
	private async continueLast(): Promise<void> {
		let last: TFile | null = null;
		for (const file of this.app.vault.getMarkdownFiles()) {
			const props = this.app.metadataCache.getFileCache(file)?.frontmatter;
			if (!props?.[PROPERTY] || props.solved === true) continue;
			if (!last || file.stat.mtime > last.stat.mtime) last = file;
		}
		if (last) await this.openPath(last.path);
		else new Notice('There is no unfinished puzzle. Make a new one.');
	}
}
