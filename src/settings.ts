// Plugin settings and the settings tab.

import { type App, PluginSettingTab, Setting } from 'obsidian';
import { DIFFICULTIES, DIFFICULTY_NAME, isDifficulty, type Difficulty } from './sudoku/generate';
import type SudokuPlugin from './main';

export interface SudokuSettings {
	/** Folder new puzzles are made in */
	folder: string;
	/** The difficulty last asked for: what "another" makes when a puzzle does not say */
	difficulty: Difficulty;
	/** Keep handwriting as written, rather than swapping it for type once read */
	keepInk: boolean;
	/** Show, small in the corner of a handwritten cell, the digit that was read */
	showRead: boolean;
	/** Colour a wrong digit as soon as it is entered */
	markMistakes: boolean;
	/** Nothing is shaded or tinted, and writing in a cell leaves no mark round it */
	still: boolean;
	/** How the puzzle is drawn: one of LOOKS */
	look: string;
	/** The type the digits are set in: one of FONTS */
	font: string;
	/** Show the bar above a puzzle with its name and menu (a phone always has it) */
	titleBar: boolean;
	/** The widest the grid is drawn, css px */
	gridSize: number;
	/** Tip size of the pen, mm */
	penSize: number;
	/** The ink: one of INKS */
	ink: string;
}

/** Foolscap's inks, by the names it keeps them under, and the theme's own accent colour. */
export const INKS: Record<string, string> = { navy: 'Navy', ink: 'Black', blue: 'Blue', red: 'Red', green: 'Green', purple: 'Purple', gray: 'Gray', accent: 'Accent colour of the theme' };
export const LOOKS: Record<string, string> = { plain: 'Plain', paper: 'Paper' };
/** The stacks of typefaces behind these names are in styles.css (`data-font`). */
export const FONTS: Record<string, string> = { theme: "Your theme's font", sans: 'Helvetica', geometric: 'Avenir', rounded: 'Rounded', typewriter: 'Typewriter', serif: 'Times' };
export const GRID_MIN = 300;
export const GRID_MAX = 900;
export const PEN_MIN = 0.35;
export const PEN_MAX = 1.9;

export const DEFAULT_FOLDER = 'Attachments/Sudoku';

export function cleanFolder(value: string): string {
	return value.trim().replace(/^\/+|\/+$/g, '');
}

export function normalizeSettings(raw: unknown): SudokuSettings {
	const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<SudokuSettings>;
	const old = r as { showSame?: unknown; showPeers?: unknown };
	return {
		folder: typeof r.folder === 'string' ? cleanFolder(r.folder) : DEFAULT_FOLDER,
		difficulty: isDifficulty(r.difficulty) ? r.difficulty : 'medium',
		keepInk: r.keepInk !== false,
		showRead: r.showRead !== false,
		markMistakes: r.markMistakes === true,
		// 0.4.2 had two switches for this; both off is what it now means.
		still: typeof r.still === 'boolean' ? r.still : old.showSame === false && old.showPeers === false,
		look: typeof r.look === 'string' && r.look in LOOKS ? r.look : 'plain',
		font: typeof r.font === 'string' && r.font in FONTS ? r.font : 'theme',
		titleBar: r.titleBar === true,
		gridSize: typeof r.gridSize === 'number' && Number.isFinite(r.gridSize) ? Math.min(GRID_MAX, Math.max(GRID_MIN, Math.round(r.gridSize))) : 468,
		penSize: typeof r.penSize === 'number' && Number.isFinite(r.penSize) ? Math.min(PEN_MAX, Math.max(PEN_MIN, r.penSize)) : 0.9,
		ink: typeof r.ink === 'string' && r.ink in INKS ? r.ink : 'navy',
	};
}

export class SudokuSettingTab extends PluginSettingTab {
	constructor(
		app: App,
		private readonly plugin: SudokuPlugin,
	) {
		super(app, plugin);
	}

	display(): void {
		const { containerEl } = this;
		const s = this.plugin.settings;
		const save = () => void this.plugin.saveSettings();
		containerEl.empty();

		new Setting(containerEl)
			.setName('Puzzle folder')
			.setDesc('Where new puzzles are made. Each is a note. Leave empty to use the default location for new notes.')
			.addText((t) =>
				t
					.setPlaceholder(DEFAULT_FOLDER)
					.setValue(s.folder)
					.onChange((v) => {
						s.folder = cleanFolder(v);
						save();
					}),
			);

		new Setting(containerEl)
			.setName('Difficulty')
			.setDesc('What a new puzzle is when you do not say. It follows the last one you chose.')
			.addDropdown((d) => {
				for (const level of DIFFICULTIES) d.addOption(level, DIFFICULTY_NAME[level]);
				d.setValue(s.difficulty).onChange((v) => {
					if (isDifficulty(v)) s.difficulty = v;
					save();
				});
			});

		new Setting(containerEl)
			.setName('Grid size')
			.setDesc('The widest the grid is drawn, in points, however much room there is. It starts at 468, a little larger than a puzzle in a printed book. A phone is narrower than that and uses its whole width.')
			.addSlider((sl) =>
				sl
					.setLimits(GRID_MIN, GRID_MAX, 6)
					.setValue(s.gridSize)
					.setDynamicTooltip()
					.onChange((v) => {
						s.gridSize = v;
						save();
					}),
			);

		new Setting(containerEl)
			.setName('Pen size')
			.setDesc('The fountain pen from Foolscap, set for small digits. Its tip in millimetres, true on a grid of the size a new setup starts with; it grows and shrinks with the grid.')
			.addSlider((sl) =>
				sl
					.setLimits(PEN_MIN, PEN_MAX, 0.05)
					.setValue(s.penSize)
					.setDynamicTooltip()
					.onChange((v) => {
						s.penSize = v;
						save();
					}),
			);

		new Setting(containerEl)
			.setName('Appearance')
			.setDesc('Plain follows your theme. Paper is a page from a puzzle book: warm paper with a grain, printed digits in grey, and a grid whose lines waver a little. In a dark theme the page turns dark, with pale print.')
			.addDropdown((d) => {
				for (const [id, name] of Object.entries(LOOKS)) d.addOption(id, name);
				d.setValue(s.look).onChange((v) => {
					s.look = v;
					save();
				});
			});

		new Setting(containerEl)
			.setName('Digit font')
			.setDesc('The type the printed digits, and digits entered from the pad, are set in. It applies in either appearance.')
			.addDropdown((d) => {
				for (const [id, name] of Object.entries(FONTS)) d.addOption(id, name);
				d.setValue(s.font).onChange((v) => {
					s.font = v;
					save();
				});
			});

		new Setting(containerEl)
			.setName('Ink')
			.setDesc('For your handwriting and for digits entered from the pad. Each has a lighter shade for a dark theme.')
			.addDropdown((d) => {
				for (const [id, name] of Object.entries(INKS)) d.addOption(id, name);
				d.setValue(s.ink).onChange((v) => {
					s.ink = v;
					save();
				});
			});

		new Setting(containerEl)
			.setName('Keep my handwriting')
			.setDesc('A digit written with a pencil stays as you wrote it. Turned off, it is swapped for type once it has been read.')
			.addToggle((t) =>
				t.setValue(s.keepInk).onChange((v) => {
					s.keepInk = v;
					save();
				}),
			);

		new Setting(containerEl)
			.setName('Show what was read')
			.setDesc('Small, in the corner of a handwritten cell: the digit your writing was taken for, or a question mark when it could not be told. Tap the cell and use the number pad to put it right.')
			.addToggle((t) =>
				t.setValue(s.showRead).onChange((v) => {
					s.showRead = v;
					save();
				}),
			);

		new Setting(containerEl)
			.setName('Still puzzle')
			.setDesc('Nothing on the grid changes but what you write: no shading of the row, column and box, no tint on matching digits, and no ring round a cell you have written in. A cell you tap still gets its ring, so you can see where the number pad will put a digit.')
			.addToggle((t) =>
				t.setValue(s.still).onChange((v) => {
					s.still = v;
					save();
				}),
			);

		new Setting(containerEl)
			.setName('Title bar')
			.setDesc('The bar above a puzzle with the note\'s name and the menu. Turned off, a tablet or computer shows only the tabs above the puzzle; rename or delete the note from its tab or the file list, and open it as Markdown from the command palette. A phone always has the bar.')
			.addToggle((t) =>
				t.setValue(s.titleBar).onChange((v) => {
					s.titleBar = v;
					save();
				}),
			);

		new Setting(containerEl)
			.setName('Mark mistakes as I go')
			.setDesc('A wrong digit turns red as soon as it is entered. Turned off, nothing is said until you ask with the check button.')
			.addToggle((t) =>
				t.setValue(s.markMistakes).onChange((v) => {
					s.markMistakes = v;
					save();
				}),
			);
	}
}
