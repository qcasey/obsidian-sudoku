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
	/** Where the player has moved the puzzle to on this device: css px from the middle of the view. Absent, it stays in the middle. */
	place?: { get(): { x: number; y: number }; set(at: { x: number; y: number }): void };
	/** The player pinched the grid to another size: keep it as the widest the grid may be. Absent, a pinch does nothing. */
	resize?(px: number): void;
	/** Is the number pad shown when it stands beside the grid? Kept for this device. Absent, it always is. */
	padShown?: { get(): boolean; set(on: boolean): void };
	/** The puzzle alone on the screen, without the app's tabs and bars. Absent where there are none to hide. */
	full?: { on(): boolean; set(on: boolean): void };
}

/** Arrows out to the corners, and arrows in from them */
const GROW = 'M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7';
const UNDO = 'M9 14 4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11';
const REDO = 'm15 14 5-5-5-5M20 9H9.5a5.5 5.5 0 0 0 0 11H13';
const ERASER = 'm7 21-4.3-4.3a2.4 2.4 0 0 1 0-3.4l9.6-9.6a2.4 2.4 0 0 1 3.4 0l5.6 5.6a2.4 2.4 0 0 1 0 3.4L13 21M22 21H7M5 11l9 9';
/** Nine keys */
const PAD = 'M4 4h3v3H4zM10.5 4h3v3h-3zM17 4h3v3h-3zM4 10.5h3v3H4zM10.5 10.5h3v3h-3zM17 10.5h3v3h-3zM4 17h3v3H4zM10.5 17h3v3h-3zM17 17h3v3h-3z';
const SHRINK = 'M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7';

/** How long "Nothing wrong so far" stays up, ms */
const NOTE_STAYS = 3000;
const MARGIN = 12;
const TOP = 44;
/** Room the pad takes when it stands beside the grid, and when it lies under it */
const PAD_BESIDE = 190;
const PAD_UNDER = 124;
/** A finger held still this long picks the puzzle up, to be moved, ms */
const HOLD = 350;
/** Until then it may wander this far and still be holding, css px */
const HOLD_SLACK = 10;
/** A contact wider than this is a resting hand, not a fingertip, css px */
const PALM_WIDTH = 76;
/** Let go this near the middle, the puzzle goes back to the middle, css px */
const SNAP = 14;
/** The sizes a pinch can bring the grid to, css px */
const SMALLEST = 300;
const LARGEST = 900;

interface Hold {
	id: number;
	x: number;
	y: number;
	timer: number;
	/** Picked up: the puzzle follows the finger */
	moving: boolean;
	from: { x: number; y: number };
	/** How far it may go each way before part of it leaves the view */
	room: { minX: number; maxX: number; minY: number; maxY: number };
}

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
	private readonly redoButton: HTMLButtonElement;
	private readonly padButton: HTMLButtonElement | null = null;
	private readonly acts: HTMLElement;
	private readonly top: HTMLElement;
	private readonly eraseButton: HTMLButtonElement;
	private readonly digitButtons: HTMLButtonElement[] = [];
	private readonly leftEls: HTMLElement[] = [];
	private readonly observer: ResizeObserver | null = null;
	private pullFrom: { x: number; y: number } | null = null;
	private note = '';
	private noteTimer = 0;
	private readonly column: HTMLElement;
	private readonly pad: HTMLElement;
	private place = { x: 0, y: 0 };
	private hold: Hold | null = null;
	/** Two fingers resizing the grid: how far apart they began, the size it had then, and the size it has now */
	private pinch: { spread: number; from: number; size: number } | null = null;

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
		this.column = column;
		this.place = { ...(host.place?.get() ?? this.place) };
		const icon = (into: HTMLElement, label: string, d: string, act: () => void): { el: HTMLButtonElement; path: SVGPathElement } => {
			const el = button('sudoku-button sudoku-icon-button', into, '', act);
			el.setAttribute('aria-label', label);
			const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
			svg.setAttribute('viewBox', '0 0 24 24');
			const path = doc.createElementNS('http://www.w3.org/2000/svg', 'path');
			path.setAttribute('d', d);
			svg.append(path);
			el.append(svg);
			return { el, path };
		};
		const top = make('div', 'sudoku-top', column);
		this.top = top;
		// The status comes first so that, when it has something to say, the stylesheet can put the level away.
		this.status = make('span', 'sudoku-status', top);
		this.level = make('span', 'sudoku-level', top);
		// Undo, redo and erase: above the grid beside Check when the pad stands beside the grid, with the pad when it lies under it (see layout).
		this.acts = make('div', 'sudoku-acts', top);
		this.undoButton = icon(this.acts, 'Undo', UNDO, () => this.board.undo()).el;
		this.redoButton = icon(this.acts, 'Redo', REDO, () => this.board.redo()).el;
		this.eraseButton = icon(this.acts, 'Erase', ERASER, () => this.board.erase()).el;
		this.checkButton = button('sudoku-button', top, 'Check', () => this.check());
		this.newButton = button('sudoku-button', top, 'New', () => this.host.another());
		const shown = host.padShown;
		if (shown) {
			this.padButton = icon(top, 'Number pad', PAD, () => {
				shown.set(!shown.get());
				this.layout();
				this.update();
			}).el;
			this.padButton.classList.add('sudoku-pad-button');
		}
		const full = host.full;
		if (full) {
			const made = icon(top, 'Full screen', GROW, () => full.set(!full.on()));
			this.fullButton = made.el;
			this.fullPath = made.path;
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

		this.el.dataset.look = this.board.options.look;

		const pad = make('div', 'sudoku-pad', this.el);
		this.pad = pad;
		const keys = make('div', 'sudoku-keys', pad);
		for (let d = 1; d <= 9; d++) {
			const key = button('sudoku-key', keys, '', () => this.board.enter(d));
			make('span', 'sudoku-key-digit', key, String(d));
			this.leftEls.push(make('span', 'sudoku-key-left', key));
			this.digitButtons.push(key);
		}

		this.el.addEventListener('keydown', this.onKey);
		this.el.addEventListener('pointerdown', () => this.el.focus({ preventScroll: true }));
		this.el.addEventListener('pointerdown', this.onHoldDown);
		this.el.addEventListener('touchstart', this.onPull, { passive: true });
		this.el.addEventListener('touchmove', this.onPull, { passive: true });
		this.el.addEventListener('pointermove', this.onHoldMove);
		this.el.addEventListener('pointerup', this.onHoldUp);
		this.el.addEventListener('pointercancel', this.onHoldUp);
		// Two fingers pinch the grid larger or smaller. Caught on the way down, before the grid's own handling of touches.
		for (const type of ['touchstart', 'touchmove', 'touchend', 'touchcancel'] as const) {
			this.el.addEventListener(type, this.onPinch, { passive: false, capture: true });
		}
		// While a finger holds or carries the puzzle, the app's own swipes (the sidebars) must not read it.
		this.el.addEventListener(
			'touchmove',
			(e) => {
				if (!this.hold) return;
				if (e.cancelable) e.preventDefault();
				e.stopPropagation();
			},
			{ passive: false },
		);
		if (typeof ResizeObserver !== 'undefined') {
			this.observer = new ResizeObserver(() => this.layout());
			this.observer.observe(this.el);
		}
		this.layout();
		this.update();
	}

	destroy(): void {
		window.clearTimeout(this.noteTimer);
		this.endHold(false);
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
		this.el.dataset.look = this.board.options.look;
		this.board.refresh();
		this.layout();
		this.update();
	}

	private layout(): void {
		const w = this.el.clientWidth;
		const h = this.el.clientHeight;
		if (!w || !h) return;
		const biggest = this.pinch?.size ?? this.host.biggest();
		const tall = Math.min(h - TOP - MARGIN * 2, biggest);
		const beside = (w - tall) / 2 >= PAD_BESIDE + MARGIN;
		const size = beside ? tall : Math.min(w - MARGIN * 2, h - TOP - PAD_UNDER - MARGIN * 2, biggest);
		// A whole number of pixels to a cell, so the lines of the grid fall on pixels.
		this.el.style.setProperty('--sudoku-size', `${Math.max(20, Math.floor(size / 9)) * 9}px`);
		this.el.classList.toggle('is-beside', beside);
		// Only a pad standing beside the grid can be put away: under the grid, on a phone, it is the only way to enter a digit.
		this.el.classList.toggle('is-padless', beside && this.host.padShown?.get() === false);
		this.board.padless = this.el.classList.contains('is-padless');
		const picked = this.board.selected;
		if (this.board.padless && picked !== null && !this.board.pickable(picked)) this.board.pick(null, false);
		const home = beside ? this.top : this.pad;
		if (this.acts.parentElement !== home) {
			if (beside) this.top.insertBefore(this.acts, this.checkButton);
			else this.pad.insertBefore(this.acts, this.pad.firstChild);
		}
		// The view may have changed shape under a puzzle that was moved: keep all of it in sight.
		this.moveTo(this.place.x, this.place.y, this.room());
	}

	// ---------------------------------------------------------------- moving the puzzle about

	private readonly onPinch = (e: TouchEvent): void => {
		const a = e.touches[0];
		const b = e.touches[1];
		const p = this.pinch;
		if (!p) {
			// Two fingertips, neither the pencil nor the hand that holds it.
			if (e.type !== 'touchstart' || e.touches.length !== 2 || !a || !b || !this.host.resize) return;
			if (a.touchType === 'stylus' || b.touchType === 'stylus' || performance.now() - this.board.lastPen < 500) return;
			if (Math.max(a.radiusX || 0, a.radiusY || 0, b.radiusX || 0, b.radiusY || 0) > PALM_WIDTH / 2) return;
			const size = parseFloat(this.el.style.getPropertyValue('--sudoku-size')) || this.host.biggest();
			this.endHold(false);
			this.board.dropFinger();
			this.pinch = { spread: Math.max(1, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)), from: size, size };
		} else if (e.type === 'touchmove' && a && b) {
			const spread = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
			p.size = Math.round(Math.min(LARGEST, Math.max(SMALLEST, (p.from * spread) / p.spread)));
			this.layout();
		} else if (e.type !== 'touchmove' && e.touches.length < 2) {
			// Kept at the size it came to on the screen, which the room in the view may have held below what the fingers asked.
			this.pinch = null;
			const shown = parseFloat(this.el.style.getPropertyValue('--sudoku-size')) || p.size;
			if (e.type === 'touchend' && Math.abs(shown - p.from) >= 1) this.host.resize?.(Math.min(p.size, shown));
			this.layout();
		}
		if (e.cancelable) e.preventDefault();
		e.stopPropagation();
	};

	/** How far the puzzle (grid and pad together) may be from the middle each way with all of it still in the view. */
	private room(): Hold['room'] {
		const view = this.el.getBoundingClientRect();
		const a = this.column.getBoundingClientRect();
		// A pad that is put away takes no room.
		const b = this.el.classList.contains('is-padless') ? a : this.pad.getBoundingClientRect();
		const { x, y } = this.place;
		const edge = 4;
		const room = {
			minX: view.left + edge - (Math.min(a.left, b.left) - x),
			maxX: view.right - edge - (Math.max(a.right, b.right) - x),
			minY: view.top + edge - (Math.min(a.top, b.top) - y),
			maxY: view.bottom - edge - (Math.max(a.bottom, b.bottom) - y),
		};
		if (room.minX > room.maxX) room.minX = room.maxX = 0;
		if (room.minY > room.maxY) room.minY = room.maxY = 0;
		return room;
	}

	private moveTo(x: number, y: number, room: Hold['room']): void {
		this.place = { x: Math.round(Math.min(room.maxX, Math.max(room.minX, x))), y: Math.round(Math.min(room.maxY, Math.max(room.minY, y))) };
		this.el.style.setProperty('--sudoku-dx', `${this.place.x}px`);
		this.el.style.setProperty('--sudoku-dy', `${this.place.y}px`);
	}

	private endHold(keep: boolean): void {
		const h = this.hold;
		if (!h) return;
		this.hold = null;
		window.clearTimeout(h.timer);
		if (!h.moving) return;
		this.el.classList.remove('is-moving');
		if (keep) {
			// Nearly back in the middle is meant as the middle.
			if (Math.abs(this.place.x) < SNAP && Math.abs(this.place.y) < SNAP) this.moveTo(0, 0, h.room);
			this.host.place?.set({ ...this.place });
		} else this.moveTo(h.from.x, h.from.y, h.room);
	}

	/**
	 * The app's pull-down gesture (a finger drawn down the view runs a command) has no place on a puzzle,
	 * where a hand rests and slides: a touch moving up or down is kept from the app. One moving sideways
	 * is let through, so the sidebars can still be swiped in; except in full screen, where the puzzle is
	 * alone and no swipe reaches the app at all.
	 */
	private readonly onPull = (e: TouchEvent): void => {
		const t = e.touches[0];
		if (!t) return;
		if (e.type === 'touchstart') {
			this.pullFrom = { x: t.clientX, y: t.clientY };
			return;
		}
		const from = this.pullFrom;
		if (this.host.full?.on() || (from && Math.abs(t.clientY - from.y) >= Math.abs(t.clientX - from.x))) e.stopPropagation();
	};

	private readonly onHoldDown = (e: PointerEvent): void => {
		// The pencil has come down: whatever is resting on the glass is the hand that holds it.
		if (e.pointerType === 'pen') {
			this.endHold(false);
			return;
		}
		if (e.pointerType !== 'touch' || this.hold || this.pinch || !e.isPrimary) return;
		if (performance.now() - this.board.lastPen < 500 || Math.max(e.width, e.height) > PALM_WIDTH) return;
		if (e.target instanceof Element && e.target.closest('button')) return;
		const hold: Hold = {
			id: e.pointerId,
			x: e.clientX,
			y: e.clientY,
			moving: false,
			from: { ...this.place },
			room: this.room(),
			timer: window.setTimeout(() => {
				if (this.hold !== hold) return;
				hold.moving = true;
				this.board.dropFinger();
				this.el.classList.add('is-moving');
				try {
					this.el.setPointerCapture(hold.id);
				} catch {
					// Without it the finger is still followed while it is over the view.
				}
			}, HOLD),
		};
		this.hold = hold;
	};

	private readonly onHoldMove = (e: PointerEvent): void => {
		const h = this.hold;
		if (!h || e.pointerId !== h.id) return;
		const dx = e.clientX - h.x;
		const dy = e.clientY - h.y;
		if (h.moving) this.moveTo(h.from.x + dx, h.from.y + dy, h.room);
		else if (Math.hypot(dx, dy) > HOLD_SLACK) this.endHold(false);
	};

	private readonly onHoldUp = (e: PointerEvent): void => {
		if (this.hold && e.pointerId === this.hold.id) this.endHold(e.type === 'pointerup');
	};

	private check(): void {
		const n = this.board.check();
		this.note = n === 0 ? 'Nothing wrong so far' : n === 1 ? '1 cell to look at' : `${n} cells to look at`;
		this.update();
		// Good news needs no acting on, so it goes by itself. Cells to look at stay until something is changed.
		window.clearTimeout(this.noteTimer);
		if (n === 0) {
			const said = this.note;
			this.noteTimer = window.setTimeout(() => {
				if (this.note !== said) return;
				this.note = '';
				this.update();
			}, NOTE_STAYS);
		}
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
		this.redoButton.classList.toggle('is-idle', !this.board.canRedo);
		this.padButton?.classList.toggle('is-on', this.host.padShown?.get() !== false);
	}

	private readonly onKey = (e: KeyboardEvent): void => {
		if (e.altKey) return;
		const b = this.board;
		if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
			if (e.shiftKey) b.redo();
			else b.undo();
		} else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') b.redo();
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
