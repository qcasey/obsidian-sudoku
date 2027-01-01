// A puzzle as it is played: the grid in the middle, a line above it saying what it is, and
// the number pad. Plain DOM, like the board.
//
// Where the pad goes depends on the room. With space beside the grid (a tablet on its
// side, a desktop window) it stands to the right and the grid has the full height; without
// (a phone, a tablet upright) it lies underneath. Either way the grid is in the middle.

import { remaining, type Puzzle } from '../model/puzzle';
import { DIFFICULTY_NAME } from '../sudoku/generate';
import { Board, type BoardOptions } from './board';

export interface GameHost {
	options(): BoardOptions;
	/** The puzzle has changed and wants saving */
	changed(): void;
	/** The player asked for another puzzle */
	another(): void;
	/** The widest the grid may be, css px, however much room there is */
	biggest(): number;
	/** The puzzle alone on the screen, without the app's tabs and bars. Absent where there are none to hide. */
	full?: { on(): boolean; set(on: boolean): void };
}

/** Arrows out to the corners, and arrows in from them */
const GROW = 'M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7';
const SHRINK = 'M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7';

const MARGIN = 12;
const TOP = 44;
/** Room the pad takes when it stands beside the grid, and when it lies under it */
const PAD_BESIDE = 190;
const PAD_UNDER = 124;

export class Game {
	readonly el: HTMLElement;
	readonly board: Board;
	private readonly level: HTMLElement;
	private readonly status: HTMLElement;
	private readonly checkButton: HTMLButtonElement;
	private readonly newButton: HTMLButtonElement;
	private readonly fullButton: HTMLButtonElement | null = null;
	private readonly fullPath: SVGPathElement | null = null;
	private readonly undoButton: HTMLButtonElement;
	private readonly eraseButton: HTMLButtonElement;
	private readonly digitButtons: HTMLButtonElement[] = [];
	private readonly leftEls: HTMLElement[] = [];
	private readonly observer: ResizeObserver | null = null;
	private note = '';

	constructor(
		parent: HTMLElement,
		puzzle: Puzzle,
		private readonly host: GameHost,
	) {
		const doc = parent.ownerDocument;
		const make = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, into: HTMLElement, text = ''): HTMLElementTagNameMap[K] => {
			const el = doc.createElement(tag);
			el.className = cls;
			if (text) el.textContent = text;
			into.append(el);
			return el;
		};
		const button = (cls: string, into: HTMLElement, text: string, act: () => void): HTMLButtonElement => {
			const el = make('button', cls, into, text);
			el.type = 'button';
			el.addEventListener('click', (e) => {
				// A palm on the pad while the pencil is at work is not a press.
				const kind = (e).pointerType;
				if (kind === 'touch' && performance.now() - this.board.lastPen < 500) return;
				act();
				this.el.focus({ preventScroll: true });
			});
			return el;
		};

		this.el = make('div', 'sudoku-game', parent);
		this.el.tabIndex = -1;
		const column = make('div', 'sudoku-column', this.el);
		const top = make('div', 'sudoku-top', column);
		this.level = make('span', 'sudoku-level', top);
		this.status = make('span', 'sudoku-status', top);
		this.checkButton = button('sudoku-button', top, 'Check', () => this.check());
		this.newButton = button('sudoku-button', top, 'New', () => this.host.another());
		const full = host.full;
		if (full) {
			this.fullButton = button('sudoku-button sudoku-full-button', top, '', () => full.set(!full.on()));
			const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
			svg.setAttribute('viewBox', '0 0 24 24');
			this.fullPath = doc.createElementNS('http://www.w3.org/2000/svg', 'path');
			svg.append(this.fullPath);
			this.fullButton.append(svg);
		}

		this.board = new Board(column, puzzle, host.options(), {
			changed: () => {
				this.note = '';
				this.update();
				this.host.changed();
			},
			selected: () => this.update(),
			solved: () => this.update(),
		});

		const pad = make('div', 'sudoku-pad', this.el);
		const acts = make('div', 'sudoku-acts', pad);
		this.undoButton = button('sudoku-button', acts, 'Undo', () => this.board.undo());
		this.eraseButton = button('sudoku-button', acts, 'Erase', () => this.board.erase());
		const keys = make('div', 'sudoku-keys', pad);
		for (let d = 1; d <= 9; d++) {
			const key = button('sudoku-key', keys, '', () => this.board.enter(d));
			make('span', 'sudoku-key-digit', key, String(d));
			this.leftEls.push(make('span', 'sudoku-key-left', key));
			this.digitButtons.push(key);
		}

		this.el.addEventListener('keydown', this.onKey);
		this.el.addEventListener('pointerdown', () => this.el.focus({ preventScroll: true }));
		if (typeof ResizeObserver !== 'undefined') {
			this.observer = new ResizeObserver(() => this.layout());
			this.observer.observe(this.el);
		}
		this.layout();
		this.update();
	}

	destroy(): void {
		this.observer?.disconnect();
		this.board.destroy();
		this.el.remove();
	}

	get puzzle(): Puzzle {
		return this.board.puzzle;
	}

	setPuzzle(puzzle: Puzzle): void {
		this.note = '';
		this.board.setPuzzle(puzzle);
		this.update();
	}

	/** Settings, the theme or full screen have changed. */
	restyle(): void {
		this.board.options = this.host.options();
		this.board.refresh();
		this.layout();
		this.update();
	}

	private layout(): void {
		const w = this.el.clientWidth;
		const h = this.el.clientHeight;
		if (!w || !h) return;
		const biggest = this.host.biggest();
		const tall = Math.min(h - TOP - MARGIN * 2, biggest);
		const beside = (w - tall) / 2 >= PAD_BESIDE + MARGIN;
		const size = beside ? tall : Math.min(w - MARGIN * 2, h - TOP - PAD_UNDER - MARGIN * 2, biggest);
		// A whole number of pixels to a cell, so the lines of the grid fall on pixels.
		this.el.style.setProperty('--sudoku-size', `${Math.max(20, Math.floor(size / 9)) * 9}px`);
		this.el.classList.toggle('is-beside', beside);
	}

	private check(): void {
		const n = this.board.check();
		this.note = n === 0 ? 'Nothing wrong so far' : n === 1 ? '1 cell to look at' : `${n} cells to look at`;
		this.update();
	}

	private update(): void {
		const p = this.board.puzzle;
		const solved = !!p.solved;
		this.level.textContent = p.difficulty ? DIFFICULTY_NAME[p.difficulty] : 'Sudoku';
		this.status.textContent = solved ? 'Solved' : this.note;
		this.el.classList.toggle('is-solved', solved);
		this.checkButton.hidden = solved;
		this.newButton.classList.toggle('is-wanted', solved);
		if (this.fullButton && this.host.full) {
			const on = this.host.full.on();
			this.fullButton.setAttribute('aria-label', on ? 'Leave full screen' : 'Full screen');
			this.fullPath?.setAttribute('d', on ? SHRINK : GROW);
		}
		const sel = this.board.selected;
		const open = !solved && sel !== null && !p.given[sel];
		const left = remaining(p);
		for (let d = 1; d <= 9; d++) {
			const key = this.digitButtons[d - 1] as HTMLButtonElement;
			const n = left[d] ?? 0;
			(this.leftEls[d - 1] as HTMLElement).textContent = n > 0 ? String(n) : '';
			key.classList.toggle('is-done', n <= 0);
			key.classList.toggle('is-idle', !open);
		}
		this.eraseButton.classList.toggle('is-idle', !open || sel === null || (!p.entry[sel] && !p.ink[sel]));
		this.undoButton.classList.toggle('is-idle', !this.board.canUndo);
	}

	private readonly onKey = (e: KeyboardEvent): void => {
		if (e.altKey) return;
		const b = this.board;
		if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') b.undo();
		else if (e.ctrlKey || e.metaKey) return;
		else if (e.key >= '1' && e.key <= '9') b.enter(Number(e.key));
		else if (e.key === 'Backspace' || e.key === 'Delete' || e.key === '0') b.erase();
		else if (e.key === 'ArrowLeft') b.move(-1, 0);
		else if (e.key === 'ArrowRight') b.move(1, 0);
		else if (e.key === 'ArrowUp') b.move(0, -1);
		else if (e.key === 'ArrowDown') b.move(0, 1);
		else if (e.key === 'Escape') {
			if (b.selected === null && this.host.full?.on()) this.host.full.set(false);
			else b.pick(null, false);
		}
		else return;
		e.preventDefault();
		e.stopPropagation();
	};
}

/** A puzzle as a picture, for a note that embeds one. */
export function picture(parent: HTMLElement, puzzle: Puzzle, options: BoardOptions): Board {
	return new Board(parent, puzzle, { ...options, readOnly: true });
}
