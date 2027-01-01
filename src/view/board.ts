// The grid: drawing it, writing in it with a pencil, and picking cells with a finger.
// Plain DOM, nothing of Obsidian's, so it also runs in a bare page (dev/harness.html).
//
// How writing works. A pencil stroke is ink, drawn as it is made. When it is lifted it is
// given to the cell its middle lies in. A little after the last stroke in a cell, what is
// there is read (ink/recognize.ts) and the digit it says becomes the cell's value; the
// handwriting stays as written unless the player asked for type. Writing in a cell again
// later replaces what was there; a scribble clears it. A finger never writes: it picks a
// cell, for the number pad.

import { isScribble, readDigit } from '../ink/recognize';
import { isSolved, STRIDE, valueAt, type Ink, type Puzzle } from '../model/puzzle';
import { BOX, COL, ROW } from '../sudoku/solver';

export interface BoardOptions {
	/** A picture of the puzzle: nothing can be changed */
	readOnly: boolean;
	/** Keep handwriting as written (true), or swap it for type once read */
	keepInk: boolean;
	/** Show, small in the corner of a handwritten cell, the digit that was read */
	showRead: boolean;
	/** Colour a wrong digit as soon as it is entered */
	markMistakes: boolean;
}

export interface BoardEvents {
	/** The puzzle has changed and wants saving */
	changed(): void;
	/** Another cell is picked, or none */
	selected(): void;
	solved(): void;
}

/** After the last stroke in a cell, how long before it is read, ms */
const READ_WAIT = 700;
/** A stroke this soon after the last one in the same cell is more of the same digit, ms */
const SAME_DIGIT = 1500;
/** Touches this soon after the pencil are the hand that holds it, ms */
const PALM_QUIET = 500;

interface Step {
	cell: number;
	entry: number;
	ink: Ink | null;
}

interface Live {
	id: number;
	/** x, y, pressure: px from the grid's top left, pressure 0 to 1 */
	pts: number[];
	started: number;
	left: number;
	top: number;
}

export class Board {
	readonly el: HTMLElement;
	selected: number | null = null;
	/** When the pencil last touched, by the page's clock */
	lastPen = -Infinity;

	private readonly cells: HTMLElement[] = [];
	private readonly digitEls: HTMLElement[] = [];
	private readonly readEls: HTMLElement[] = [];
	private readonly canvas: HTMLCanvasElement;
	private readonly inkProbe: HTMLElement;
	private readonly wrongProbe: HTMLElement;
	private readonly observer: ResizeObserver | null = null;
	private readonly win: Window;
	/** Width of the grid, css px */
	private size = 0;
	private inkColor = '#2f6fde';
	private wrongColor = '#d33';
	/** Cells the player asked to have checked and that were wrong, until they change */
	private readonly flagged = new Set<number>();
	private steps: Step[] = [];
	private live: Live | null = null;
	/** The cell whose ink is waiting to be read */
	private waiting: { cell: number; timer: number } | null = null;
	private lastInk = { cell: -1, time: -Infinity };
	private finger: { id: number; x: number; y: number } | null = null;

	constructor(
		parent: HTMLElement,
		public puzzle: Puzzle,
		public options: BoardOptions,
		private readonly events: BoardEvents | null = null,
	) {
		const doc = parent.ownerDocument;
		this.win = doc.defaultView ?? window;
		this.el = doc.createElement('div');
		this.el.className = 'sudoku-board';
		for (let i = 0; i < 81; i++) {
			const cell = doc.createElement('div');
			cell.className = 'sudoku-cell';
			const digit = doc.createElement('span');
			digit.className = 'sudoku-digit';
			const read = doc.createElement('span');
			read.className = 'sudoku-read';
			cell.append(digit, read);
			this.el.append(cell);
			this.cells.push(cell);
			this.digitEls.push(digit);
			this.readEls.push(read);
		}
		this.canvas = doc.createElement('canvas');
		this.canvas.className = 'sudoku-ink';
		this.inkProbe = doc.createElement('span');
		this.inkProbe.className = 'sudoku-probe sudoku-probe-ink';
		this.wrongProbe = doc.createElement('span');
		this.wrongProbe.className = 'sudoku-probe sudoku-probe-wrong';
		this.el.append(this.canvas, this.inkProbe, this.wrongProbe);
		parent.append(this.el);

		if (options.readOnly) this.el.classList.add('is-picture');
		else {
			this.el.addEventListener('pointerdown', this.onDown);
			this.el.addEventListener('pointermove', this.onMove);
			this.el.addEventListener('pointerup', this.onUp);
			this.el.addEventListener('pointercancel', this.onUp);
			// On an iPad touch events run alongside pointer events, and it is they that scroll the
			// page and feed the app's own swipes (the sidebars). Neither should follow a pencil.
			this.el.addEventListener('touchstart', this.onTouch, { passive: false });
			this.el.addEventListener('touchmove', this.onTouch, { passive: false });
			this.el.addEventListener('contextmenu', (e) => e.preventDefault());
		}
		if (typeof ResizeObserver !== 'undefined') {
			this.observer = new ResizeObserver(() => this.resized());
			this.observer.observe(this.el);
		}
		this.resized();
		this.refresh();
	}

	destroy(): void {
		this.settle();
		this.observer?.disconnect();
		this.el.remove();
	}

	/** Show another puzzle, or this one as it now is in its file. */
	setPuzzle(puzzle: Puzzle): void {
		this.forgetWaiting();
		this.live = null;
		this.puzzle = puzzle;
		this.steps = [];
		this.flagged.clear();
		this.selected = null;
		this.refresh();
	}

	/** Read now whatever ink is still waiting to be read: before saving, before closing. */
	settle(): void {
		const w = this.waiting;
		if (w) this.readCell(w.cell);
	}

	get canUndo(): boolean {
		return this.steps.length > 0 && !this.locked;
	}

	private get locked(): boolean {
		return this.options.readOnly || !!this.puzzle.solved;
	}

	// ---------------------------------------------------------------- drawing

	/** The theme's colours may have changed. */
	restyle(): void {
		this.drawInk();
	}

	private resized(): void {
		const size = this.el.clientWidth;
		if (!size) return;
		this.size = size;
		this.el.style.setProperty('--sudoku-cell', `${size / 9}px`);
		const ratio = this.win.devicePixelRatio || 1;
		const px = Math.round(size * ratio);
		if (this.canvas.width !== px) {
			this.canvas.width = px;
			this.canvas.height = px;
		}
		this.drawInk();
	}

	private isWrong(i: number): boolean {
		const v = this.puzzle.entry[i] ?? 0;
		return this.flagged.has(i) || (this.options.markMistakes && v !== 0 && v !== this.puzzle.solution[i]);
	}

	refresh(): void {
		const p = this.puzzle;
		const sel = this.selected;
		const same = sel === null ? 0 : valueAt(p, sel);
		for (let i = 0; i < 81; i++) {
			const cell = this.cells[i] as HTMLElement;
			const given = p.given[i] ?? 0;
			const entry = p.entry[i] ?? 0;
			const inked = !given && !!p.ink[i];
			const unread = inked && !entry && this.waiting?.cell !== i;
			(this.digitEls[i] as HTMLElement).textContent = given ? String(given) : inked || !entry ? '' : String(entry);
			(this.readEls[i] as HTMLElement).textContent = inked && this.options.showRead ? (entry ? String(entry) : unread ? '?' : '') : '';
			cell.classList.toggle('is-given', !!given);
			cell.classList.toggle('is-selected', sel === i);
			cell.classList.toggle('is-peer', sel !== null && sel !== i && (ROW[sel] === ROW[i] || COL[sel] === COL[i] || BOX[sel] === BOX[i]));
			cell.classList.toggle('is-same', same !== 0 && sel !== i && (given || entry) === same);
			cell.classList.toggle('is-wrong', !given && this.isWrong(i));
			cell.classList.toggle('is-unread', unread);
		}
		this.el.classList.toggle('is-solved', !!p.solved);
		this.drawInk();
	}

	private width(pressure: number): number {
		return (this.size / 9) * 0.05 * (0.5 + Math.min(1, Math.max(0, pressure)));
	}

	/** Part of a stroke: the points from `from` on, joined smoothly to what came before. Points are x, y, pressure in css px. */
	private drawStroke(ctx: CanvasRenderingContext2D, pts: number[], from: number, whole: boolean): void {
		const n = pts.length / 3;
		if (!n) return;
		const x = (i: number): number => pts[i * 3] as number;
		const y = (i: number): number => pts[i * 3 + 1] as number;
		const w = (i: number): number => this.width(pts[i * 3 + 2] as number);
		if (n === 1) {
			ctx.beginPath();
			ctx.arc(x(0), y(0), w(0) / 2, 0, Math.PI * 2);
			ctx.fill();
			return;
		}
		for (let i = Math.max(1, from); i < n; i++) {
			const startX = i === 1 ? x(0) : (x(i - 2) + x(i - 1)) / 2;
			const startY = i === 1 ? y(0) : (y(i - 2) + y(i - 1)) / 2;
			const midX = (x(i - 1) + x(i)) / 2;
			const midY = (y(i - 1) + y(i)) / 2;
			ctx.beginPath();
			ctx.moveTo(startX, startY);
			ctx.quadraticCurveTo(x(i - 1), y(i - 1), midX, midY);
			ctx.lineWidth = w(i - 1);
			ctx.stroke();
		}
		if (whole) {
			ctx.beginPath();
			ctx.moveTo((x(n - 2) + x(n - 1)) / 2, (y(n - 2) + y(n - 1)) / 2);
			ctx.lineTo(x(n - 1), y(n - 1));
			ctx.lineWidth = w(n - 1);
			ctx.stroke();
		}
	}

	private pen(color: string): CanvasRenderingContext2D | null {
		const ctx = this.canvas.getContext('2d');
		if (!ctx) return null;
		const ratio = this.canvas.width / (this.size || 1);
		ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
		ctx.lineCap = 'round';
		ctx.lineJoin = 'round';
		ctx.strokeStyle = color;
		ctx.fillStyle = color;
		return ctx;
	}

	private drawInk(): void {
		if (!this.size) return;
		this.inkColor = this.win.getComputedStyle(this.inkProbe).color || this.inkColor;
		this.wrongColor = this.win.getComputedStyle(this.wrongProbe).color || this.wrongColor;
		const ctx = this.pen(this.inkColor);
		if (!ctx) return;
		ctx.save();
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
		ctx.restore();
		const cell = this.size / 9;
		for (const [key, ink] of Object.entries(this.puzzle.ink)) {
			const i = Number(key);
			if (this.puzzle.given[i]) continue;
			const color = this.isWrong(i) ? this.wrongColor : this.inkColor;
			ctx.strokeStyle = color;
			ctx.fillStyle = color;
			const left = (COL[i] as number) * cell;
			const top = (ROW[i] as number) * cell;
			for (const stroke of ink) {
				const pts: number[] = [];
				for (let k = 0; k + 2 < stroke.length; k += STRIDE) {
					pts.push(left + ((stroke[k] as number) / 1000) * cell, top + ((stroke[k + 1] as number) / 1000) * cell, (stroke[k + 2] as number) / 99);
				}
				this.drawStroke(ctx, pts, 0, true);
			}
		}
		if (this.live) {
			ctx.strokeStyle = this.inkColor;
			ctx.fillStyle = this.inkColor;
			this.drawStroke(ctx, this.live.pts, 0, false);
		}
	}

	// ---------------------------------------------------------------- pointers

	private cellAt(x: number, y: number): number | null {
		const cell = this.size / 9;
		const c = Math.floor(x / cell);
		const r = Math.floor(y / cell);
		return c >= 0 && c < 9 && r >= 0 && r < 9 ? r * 9 + c : null;
	}

	private readonly onTouch = (e: TouchEvent): void => {
		if (e.cancelable) e.preventDefault();
		e.stopPropagation();
	};

	private readonly onDown = (e: PointerEvent): void => {
		const rect = this.el.getBoundingClientRect();
		const left = rect.left + this.el.clientLeft;
		const top = rect.top + this.el.clientTop;
		const now = this.win.performance.now();
		if (e.pointerType === 'pen') {
			this.lastPen = now;
			this.finger = null;
			if (this.live || this.locked) return;
			e.preventDefault();
			try {
				this.el.setPointerCapture(e.pointerId);
			} catch {
				// Not every web view lets a pen be held; the stroke still arrives while it is over the grid.
			}
			const x = e.clientX - left;
			const y = e.clientY - top;
			// Starting on another cell: what was written in the last one is finished, so read it now.
			if (this.waiting && this.waiting.cell !== this.cellAt(x, y)) this.readCell(this.waiting.cell);
			this.live = { id: e.pointerId, pts: [x, y, e.pressure || 0.5], started: now, left, top };
			return;
		}
		if (e.pointerType === 'touch') {
			// The hand that holds the pencil rests on the glass.
			if (this.live || now - this.lastPen < PALM_QUIET || !e.isPrimary) return;
			this.finger = { id: e.pointerId, x: e.clientX, y: e.clientY };
			return;
		}
		if (e.button !== 0) return;
		this.pick(this.cellAt(e.clientX - left, e.clientY - top), false);
	};

	private readonly onMove = (e: PointerEvent): void => {
		const live = this.live;
		if (!live || e.pointerId !== live.id) return;
		this.lastPen = this.win.performance.now();
		const batch = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [];
		const from = live.pts.length / 3;
		for (const s of batch.length ? batch : [e]) {
			const x = s.clientX - live.left;
			const y = s.clientY - live.top;
			const n = live.pts.length;
			if (Math.hypot(x - (live.pts[n - 3] as number), y - (live.pts[n - 2] as number)) < 0.5) continue;
			live.pts.push(x, y, s.pressure || 0.5);
		}
		const ctx = this.pen(this.inkColor);
		if (ctx) this.drawStroke(ctx, live.pts, from, false);
	};

	private readonly onUp = (e: PointerEvent): void => {
		const now = this.win.performance.now();
		const live = this.live;
		if (live && e.pointerId === live.id) {
			this.lastPen = now;
			this.live = null;
			this.finishStroke(live, now);
			return;
		}
		const f = this.finger;
		if (f && e.pointerId === f.id) {
			this.finger = null;
			if (e.type !== 'pointerup' || now - this.lastPen < PALM_QUIET || Math.hypot(e.clientX - f.x, e.clientY - f.y) > 12) return;
			const rect = this.el.getBoundingClientRect();
			this.pick(this.cellAt(e.clientX - rect.left - this.el.clientLeft, e.clientY - rect.top - this.el.clientTop), true);
		}
	};

	private finishStroke(live: Live, now: number): void {
		const pts = live.pts;
		let minX = Infinity;
		let minY = Infinity;
		let maxX = -Infinity;
		let maxY = -Infinity;
		for (let k = 0; k < pts.length; k += 3) {
			minX = Math.min(minX, pts[k] as number);
			maxX = Math.max(maxX, pts[k] as number);
			minY = Math.min(minY, pts[k + 1] as number);
			maxY = Math.max(maxY, pts[k + 1] as number);
		}
		const cell = this.size / 9;
		const at = this.cellAt((minX + maxX) / 2, (minY + maxY) / 2);
		// A touch of the tip, not a stroke: the pencil picks a cell the way a finger does.
		if (Math.max(maxX - minX, maxY - minY) < cell * 0.15 && now - live.started < 400) {
			this.pick(at, true);
			return;
		}
		if (at === null || this.puzzle.given[at]) {
			this.drawInk();
			return;
		}
		if (isScribble(pts, 3)) {
			this.clearCell(at);
			return;
		}
		const left = (COL[at] as number) * cell;
		const top = (ROW[at] as number) * cell;
		const stroke: number[] = [];
		const last = pts.length - 3;
		for (let k = 0; k <= last; k += 3) {
			const x = Math.round((((pts[k] as number) - left) / cell) * 1000);
			const y = Math.round((((pts[k + 1] as number) - top) / cell) * 1000);
			const n = stroke.length;
			// Points closer than this to the one before add nothing that can be seen.
			if (n && k < last && Math.hypot(x - (stroke[n - 3] as number), y - (stroke[n - 2] as number)) < 12) continue;
			stroke.push(x, y, Math.round(Math.min(1, Math.max(0, pts[k + 2] as number)) * 99));
		}
		const more = this.lastInk.cell === at && live.started - this.lastInk.time < SAME_DIGIT && !!this.puzzle.ink[at];
		if (!more) this.remember(at);
		this.puzzle.ink[at] = more ? [...(this.puzzle.ink[at] as Ink), stroke] : [stroke];
		if (!more) this.puzzle.entry[at] = 0;
		this.flagged.delete(at);
		this.lastInk = { cell: at, time: now };
		this.forgetWaiting();
		this.waiting = { cell: at, timer: this.win.setTimeout(() => this.readCell(at), READ_WAIT) };
		if (this.selected !== null) this.selected = null;
		this.refresh();
		this.events?.selected();
	}

	private forgetWaiting(): void {
		if (this.waiting) this.win.clearTimeout(this.waiting.timer);
		this.waiting = null;
	}

	/** Read the handwriting in a cell and make what it says the cell's value. */
	private readCell(cell: number): void {
		if (this.waiting?.cell === cell) this.forgetWaiting();
		const ink = this.puzzle.ink[cell];
		if (!ink) return;
		const digit = readDigit(ink, STRIDE);
		this.puzzle.entry[cell] = digit;
		if (digit && !this.options.keepInk) delete this.puzzle.ink[cell];
		this.after();
	}

	// ---------------------------------------------------------------- moves

	private remember(cell: number): void {
		const ink = this.puzzle.ink[cell];
		this.steps.push({ cell, entry: this.puzzle.entry[cell] ?? 0, ink: ink ? ink.map((s) => s.slice()) : null });
		if (this.steps.length > 200) this.steps.shift();
	}

	/** Redraw, save, and see whether that was the last digit. */
	private after(): void {
		const p = this.puzzle;
		if (!p.solved && !this.waiting && isSolved(p)) {
			p.solved = new Date().toISOString();
			this.selected = null;
			this.refresh();
			this.events?.changed();
			this.events?.selected();
			this.events?.solved();
			return;
		}
		this.refresh();
		this.events?.changed();
	}

	pick(cell: number | null, toggle: boolean): void {
		if (this.locked) return;
		this.selected = cell !== null && toggle && this.selected === cell ? null : cell;
		this.refresh();
		this.events?.selected();
	}

	/** Step the picked cell along a row or column, for arrow keys. */
	move(dx: number, dy: number): void {
		if (this.locked) return;
		const from = this.selected ?? 40;
		const r = Math.min(8, Math.max(0, (ROW[from] as number) + dy));
		const c = Math.min(8, Math.max(0, (COL[from] as number) + dx));
		this.pick(this.selected === null ? 40 : r * 9 + c, false);
	}

	/** Put a digit in the picked cell: the number pad and the keyboard. */
	enter(digit: number): void {
		const cell = this.selected;
		if (this.locked || cell === null || this.puzzle.given[cell] || digit < 1 || digit > 9) return;
		if (this.puzzle.entry[cell] === digit && !this.puzzle.ink[cell]) return;
		if (this.waiting?.cell === cell) this.forgetWaiting();
		this.remember(cell);
		this.puzzle.entry[cell] = digit;
		delete this.puzzle.ink[cell];
		this.flagged.delete(cell);
		this.after();
	}

	/** Empty the picked cell. */
	erase(): void {
		if (this.selected !== null) this.clearCell(this.selected);
	}

	private clearCell(cell: number): void {
		if (this.locked || this.puzzle.given[cell]) return;
		if (this.waiting?.cell === cell) this.forgetWaiting();
		if (!this.puzzle.entry[cell] && !this.puzzle.ink[cell]) {
			this.drawInk();
			return;
		}
		this.remember(cell);
		this.puzzle.entry[cell] = 0;
		delete this.puzzle.ink[cell];
		this.flagged.delete(cell);
		this.lastInk = { cell: -1, time: -Infinity };
		this.after();
	}

	undo(): void {
		if (this.locked) return;
		const step = this.steps.pop();
		if (!step) return;
		if (this.waiting?.cell === step.cell) this.forgetWaiting();
		this.puzzle.entry[step.cell] = step.entry;
		if (step.ink) this.puzzle.ink[step.cell] = step.ink;
		else delete this.puzzle.ink[step.cell];
		this.flagged.delete(step.cell);
		this.lastInk = { cell: -1, time: -Infinity };
		this.after();
	}

	/**
	 * Mark what is wrong so far, and handwriting that could not be read. The marks stay
	 * until each cell is changed. Says how many there are.
	 */
	check(): number {
		this.settle();
		const p = this.puzzle;
		this.flagged.clear();
		let unread = 0;
		for (let i = 0; i < 81; i++) {
			if (p.given[i]) continue;
			const v = p.entry[i] ?? 0;
			if (v && v !== p.solution[i]) this.flagged.add(i);
			else if (!v && p.ink[i]) unread++;
		}
		this.refresh();
		return this.flagged.size + unread;
	}
}
