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
	/** Tip size of the pen, mm */
	penSize: number;
	/** The ink: one of INKS */
	ink: string;
}

/** Foolscap's inks, by the names it keeps them under, and the theme's own accent colour. */
export const INKS: Record<string, string> = { navy: 'Navy', ink: 'Black', blue: 'Blue', red: 'Red', green: 'Green', purple: 'Purple', gray: 'Gray', accent: 'Accent colour of the theme' };
export const PEN_MIN = 0.35;
export const PEN_MAX = 1.9;

export const DEFAULT_FOLDER = 'Attachments/Sudoku';

export function cleanFolder(value: string): string {
	return value.trim().replace(/^\/+|\/+$/g, '');
}

export function normalizeSettings(raw: unknown): SudokuSettings {
	const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<SudokuSettings>;
	return {
		folder: typeof r.folder === 'string' ? cleanFolder(r.folder) : DEFAULT_FOLDER,
		difficulty: isDifficulty(r.difficulty) ? r.difficulty : 'medium',
		keepInk: r.keepInk !== false,
		showRead: r.showRead !== false,
		markMistakes: r.markMistakes === true,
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
			.setName('Pen size')
			.setDesc('The fountain pen from Foolscap, set for small digits. Its tip in millimetres, as on a tablet held on its side; it grows and shrinks with the grid.')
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
