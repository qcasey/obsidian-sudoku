// The grid: drawing it, writing in it with a pencil, and picking cells with a finger.
// Plain DOM, nothing of Obsidian's, so it also runs in a bare page (dev/harness.html).
//
// How writing works. A pencil stroke is ink, drawn as it is made. When it is lifted it is
// given to the cell its middle lies in. A little after the last stroke in a cell, what is
// there is read (ink/recognize.ts) and the digit it says becomes the cell's value; the
// handwriting stays as written unless the player asked for type. Writing in a cell again
// later replaces what was there; a scribble clears it. A finger never writes: it picks a
// cell, for the number pad.

import { strokePath } from '../ink/painter';
import { PENS, type PenTuning } from '../ink/pens';
import { isScribble, readDigit } from '../ink/recognize';
import { Q, Shaper } from '../ink/shaper';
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
	/** A puzzle as still as one on paper: nothing is shaded or tinted, and writing in a cell leaves no mark round it */
	still: boolean;
	/** How the puzzle is drawn: 'plain' in the theme's colours, or 'paper' like a page scanned from a puzzle book */
	look: string;
	/** The type the digits are set in: one of the settings' FONTS */
	font: string;
	/** Tip size of the pen, mm, on a tablet's grid */
	penSize: number;
	/** The ink, by Foolscap's name for it (ink/colors.ts) */
	ink: string;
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

// The pen is Foolscap's fountain pen (ink/shaper.ts, painter.ts and pens.ts are its own,
// unchanged), set the way its owner keeps a pen for sudoku: pressure 3, thinnest 40%,
// width smoothing 30%, motion smoothing 2, smooth without trailing, a medium tail.
const PEN = PENS.fountain;
const TUNING: PenTuning = { pressure: 3, minWidth: 0.4, widthSmoothing: 0.3, motionSmoothing: 2 };
const TAIL_WAIT = 0.7;
/** Css px to a millimetre of glass on an iPad. Elsewhere it is near enough. */
const PX_PER_MM = 5.2;
/** The cell, css px, at which the pen is the size it says. On a larger or smaller grid it grows or shrinks with the cell. */
const USUAL_CELL = 52;
/** Longest gap between placements of the nib when a stroke is drawn, css px */
const NIB_STEP = 0.75;

interface Step {
	cell: number;
	entry: number;
	ink: Ink | null;
}

interface Live {
	id: number;
	shaper: Shaper;
	started: number;
	left: number;
	top: number;
	/** How far the tip has been from where it landed, css px */
	strayed: number;
	x0: number;
	y0: number;
}

export class Board {
	readonly el: HTMLElement;
	selected: number | null = null;
	/** Was the picked cell picked by writing in it, rather than by a tap or a key? A still puzzle then shows nothing round it. */
	private written = false;
	/** When the pencil last touched, by the page's clock */
	lastPen = -Infinity;
	/** The number pad is put away: taps then pick only cells the player has filled (see pick). */
	padless = false;
	private readonly print: HTMLCanvasElement;
	private printKey = '';
	private printTimer = 0;

	private readonly cells: HTMLElement[] = [];
	private readonly digitEls: HTMLElement[] = [];
	private readonly readEls: HTMLElement[] = [];
	private readonly canvas: HTMLCanvasElement;
	/** The stroke being written, over the ink already there */
	private readonly liveCanvas: HTMLCanvasElement;
	/** Each stored stroke's outline at the size last drawn */
	private readonly paths = new WeakMap<number[], { cell: number; path: Path2D }>();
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
	private undone: Step[] = [];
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
		this.print = doc.createElement('canvas');
		this.print.className = 'sudoku-print';
		this.print.hidden = true;
		this.el.append(this.print);
		this.canvas = doc.createElement('canvas');
		this.canvas.className = 'sudoku-ink';
		this.liveCanvas = doc.createElement('canvas');
		this.liveCanvas.className = 'sudoku-ink';
		this.inkProbe = doc.createElement('span');
		this.inkProbe.className = 'sudoku-probe sudoku-probe-ink';
		this.wrongProbe = doc.createElement('span');
		this.wrongProbe.className = 'sudoku-probe sudoku-probe-wrong';
		this.el.append(this.canvas, this.liveCanvas, this.inkProbe, this.wrongProbe);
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
		this.win.clearTimeout(this.printTimer);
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
		this.undone = [];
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

	get canRedo(): boolean {
		return this.undone.length > 0 && !this.locked;
	}

	private get locked(): boolean {
		return this.options.readOnly || !!this.puzzle.solved;
	}

	// ---------------------------------------------------------------- drawing

	/** The theme's colours may have changed. */
	restyle(options?: BoardOptions): void {
		if (options) {
			this.options = options;
			this.refresh();
			return;
		}
		this.printed();
		this.drawInk();
	}

	private resized(): void {
		const size = this.el.clientWidth;
		if (!size) return;
		this.size = size;
		this.el.style.setProperty('--sudoku-cell', `${size / 9}px`);
		const ratio = this.win.devicePixelRatio || 1;
		const px = Math.round(size * ratio);
		for (const canvas of [this.canvas, this.liveCanvas]) {
			if (canvas.width === px) continue;
			canvas.width = px;
			canvas.height = px;
		}
		this.printed();
		this.drawInk();
	}

	private isWrong(i: number): boolean {
		const v = this.puzzle.entry[i] ?? 0;
		return this.flagged.has(i) || (this.options.markMistakes && v !== 0 && v !== this.puzzle.solution[i]);
	}

	refresh(): void {
		const p = this.puzzle;
		const sel = this.selected;
		const still = this.options.still;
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
			cell.classList.toggle('is-selected', sel === i && !(still && this.written));
			cell.classList.toggle('is-peer', !still && sel !== null && sel !== i && (ROW[sel] === ROW[i] || COL[sel] === COL[i] || BOX[sel] === BOX[i]));
			cell.classList.toggle('is-same', !still && same !== 0 && sel !== i && (given || entry) === same);
			cell.classList.toggle('is-wrong', !given && this.isWrong(i));
			cell.classList.toggle('is-unread', unread);
		}
		this.el.classList.toggle('is-solved', !!p.solved);
		this.el.dataset.look = this.options.look;
		this.el.dataset.font = this.options.font;
		this.printed();
		this.drawInk();
	}

	/**
	 * The paper look: the grid and the printed digits as one drawing, pushed about a little by a
	 * filter so the lines waver and the edges are rough, like a page scanned from a puzzle book.
	 * The filter is slow, so the drawing is made once, as a picture on a canvas, and the canvas is
	 * what is moved and stretched when the puzzle is dragged or pinched. It is made again when the
	 * digits, the colours or (once it has settled) the size change.
	 */
	private printed(): void {
		const paper = this.options.look === 'paper';
		const canvas = this.print;
		canvas.hidden = !paper;
		this.win.clearTimeout(this.printTimer);
		if (!paper || !this.size) {
			this.printKey = '';
			return;
		}
		const style = this.win.getComputedStyle(this.el);
		const color = (name: string, or: string): string => style.getPropertyValue(name).trim() || or;
		const line = color('--sudoku-print-line', '#5b544d');
		const thinLine = color('--sudoku-print-thin', '#7d756c');
		const ink = color('--sudoku-print-digit', '#6f675f');
		const px = Math.round(this.size * Math.min(3, this.win.devicePixelRatio || 1));
		// The type is whatever the cells are set in, so the printed digits follow the Digit font setting (and the theme's own font).
		const family = this.win.getComputedStyle(this.cells[0] as HTMLElement).fontFamily || 'sans-serif';
		const weight = color('--sudoku-given-weight', '600');
		const what = [this.puzzle.given.join(''), line, thinLine, ink, weight, family].join(' ');
		const key = `${what} ${px}`;
		if (key === this.printKey) return;
		// Only the size is new (a pinch, most likely): the picture there is stretches meanwhile, and a sharp one follows.
		if (this.printKey.startsWith(what + ' ')) {
			this.printTimer = this.win.setTimeout(() => this.print1(key, px, line, thinLine, ink, weight, family), 250);
			return;
		}
		this.print1(key, px, line, thinLine, ink, weight, family);
	}

	private print1(key: string, px: number, line: string, thinLine: string, ink: string, weight: string, family: string): void {
		this.printKey = key;
		// Each type stands at its own height: measure a digit, and set the baseline so it sits in the middle of its cell.
		const SIZE = 56;
		const measure = this.el.ownerDocument.createElement('canvas').getContext('2d');
		let rise = SIZE * 0.7;
		if (measure) {
			measure.font = `${weight} ${SIZE}px ${family}`;
			rise = measure.measureText('8').actualBoundingBoxAscent || rise;
		}
		const base = 50 + rise / 2;
		const esc = (t: string): string => t.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
		// In the drawing's own units (a cell is 100), so the look is the same at every size of grid.
		// Two filters share one slow wave, so lines and digits lean together; only the lines get the
		// rough edge as well, which on digits this small reads as blur.
		const wave =
			'<feTurbulence type="fractalNoise" baseFrequency="0.006" numOctaves="2" seed="7" result="wave"/>' +
			'<feDisplacementMap in="SourceGraphic" in2="wave" scale="9" xChannelSelector="R" yChannelSelector="G" result="wavy"/>';
		const rough =
			'<feTurbulence type="fractalNoise" baseFrequency="0.06" numOctaves="2" seed="3" result="grain"/>' +
			'<feDisplacementMap in="wavy" in2="grain" scale="3" xChannelSelector="G" yChannelSelector="R"/>';
		const region = 'x="0" y="0" width="900" height="900" filterUnits="userSpaceOnUse"';
		let thin = '';
		let thick = '';
		for (let k = 1; k < 9; k++) {
			const d = `M${k * 100} 0V900M0 ${k * 100}H900`;
			if (k % 3) thin += d;
			else thick += d;
		}
		let digits = '';
		for (let i = 0; i < 81; i++) {
			const v = this.puzzle.given[i];
			if (v) digits += `<text x="${(i % 9) * 100 + 50}" y="${(Math.floor(i / 9) * 100 + base).toFixed(1)}">${v}</text>`;
		}
		const svg =
			`<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="0 0 900 900">` +
			`<defs><filter id="l" ${region}>${wave}${rough}</filter><filter id="d" ${region}>${wave}</filter></defs>` +
			`<g filter="url(#l)" fill="none" stroke="${line}">` +
			`<path d="${thin}" stroke="${thinLine}" stroke-width="2.6"/><path d="${thick}" stroke-width="7"/>` +
			`<rect x="5" y="5" width="890" height="890" stroke-width="10"/></g>` +
			`<g filter="url(#d)" fill="${ink}" text-anchor="middle" font-family="${esc(family)}" font-weight="${esc(weight)}" font-size="${SIZE}">${digits}</g>` +
			`</svg>`;
		const img = this.el.ownerDocument.createElement('img');
		img.onload = () => {
			// A later drawing may have been asked for while this one loaded.
			if (this.printKey !== key) return;
			const canvas = this.print;
			canvas.width = px;
			canvas.height = px;
			canvas.getContext('2d')?.drawImage(img, 0, 0, px, px);
		};
		img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
	}

	private pen(canvas: HTMLCanvasElement, color: string): CanvasRenderingContext2D | null {
		const ctx = canvas.getContext('2d');
		if (!ctx || !this.size) return null;
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.clearRect(0, 0, canvas.width, canvas.height);
		const ratio = canvas.width / this.size;
		ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
		ctx.fillStyle = color;
		return ctx;
	}

	private drawInk(): void {
		this.el.dataset.ink = this.options.ink;
		if (!this.size) return;
		this.inkColor = this.win.getComputedStyle(this.inkProbe).color || this.inkColor;
		this.wrongColor = this.win.getComputedStyle(this.wrongProbe).color || this.wrongColor;
		const ctx = this.pen(this.canvas, this.inkColor);
		if (!ctx) return;
		const cell = this.size / 9;
		for (const [key, ink] of Object.entries(this.puzzle.ink)) {
			const i = Number(key);
			if (this.puzzle.given[i]) continue;
			ctx.fillStyle = this.isWrong(i) ? this.wrongColor : this.inkColor;
			ctx.save();
			ctx.translate((COL[i] as number) * cell, (ROW[i] as number) * cell);
			for (const stroke of ink) {
				let kept = this.paths.get(stroke);
				if (!kept || kept.cell !== cell) {
					kept = { cell, path: strokePath(stroke, PEN, NIB_STEP, cell / 1000) };
					this.paths.set(stroke, kept);
				}
				ctx.fill(kept.path);
			}
			ctx.restore();
		}
		this.drawLive();
	}

	/** The stroke being written: what the pen has settled, and the tail still settling behind the tip. */
	private drawLive(): void {
		const ctx = this.pen(this.liveCanvas, this.inkColor);
		const live = this.live;
		if (!ctx || !live) return;
		const shaper = live.shaper;
		ctx.fill(strokePath(shaper.tail.length ? shaper.out.concat(shaper.tail) : shaper.out, PEN, NIB_STEP, PX_PER_MM / Q));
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
			// An iPad's web view rounds the pencil's positions to a device pixel; told so, the pen irons the steps out.
			const ratio = this.win.devicePixelRatio || 1;
			const rounded = ratio > 1 && Math.abs(e.clientX * ratio - Math.round(e.clientX * ratio)) < 2e-3 && Math.abs(e.clientY * ratio - Math.round(e.clientY * ratio)) < 2e-3;
			const size = this.options.penSize * (this.size / 9 / USUAL_CELL);
			const shaper = new Shaper(PEN, TUNING, size, true, { settle: true, grain: rounded ? 1 / ratio / PX_PER_MM : 0, wait: TAIL_WAIT });
			this.live = { id: e.pointerId, shaper, started: now, left, top, strayed: 0, x0: x, y0: y };
			this.feed(this.live, [e]);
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
		this.feed(live, batch.length ? batch : [e]);
	};

	private feed(live: Live, samples: readonly PointerEvent[]): void {
		for (const s of samples) {
			const x = s.clientX - live.left;
			const y = s.clientY - live.top;
			live.strayed = Math.max(live.strayed, Math.hypot(x - live.x0, y - live.y0));
			// Some browsers report a pressed pen at zero force for its first sample.
			live.shaper.push(x / PX_PER_MM, y / PX_PER_MM, s.pressure > 0 ? s.pressure : 0.02, s.timeStamp);
		}
		this.drawLive();
	}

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
		live.shaper.finish();
		this.drawLive();
		// What the pen made of it: x, y and nib width, in hundredths of a millimetre.
		const pts = live.shaper.out;
		const px = PX_PER_MM / Q;
		let minX = Infinity;
		let minY = Infinity;
		let maxX = -Infinity;
		let maxY = -Infinity;
		for (let k = 0; k < pts.length; k += 3) {
			minX = Math.min(minX, (pts[k] as number) * px);
			maxX = Math.max(maxX, (pts[k] as number) * px);
			minY = Math.min(minY, (pts[k + 1] as number) * px);
			maxY = Math.max(maxY, (pts[k + 1] as number) * px);
		}
		const cell = this.size / 9;
		const at = this.cellAt((minX + maxX) / 2, (minY + maxY) / 2);
		// A touch of the tip, not a stroke: the pencil picks a cell the way a finger does.
		if (live.strayed < cell * 0.15 && now - live.started < 400) {
			this.pick(at, true);
			return;
		}
		if (at === null || this.puzzle.given[at]) {
			this.drawInk();
			return;
		}
		if (isScribble(pts, 3)) {
			this.selected = at;
			this.written = true;
			this.clearCell(at);
			this.events?.selected();
			return;
		}
		// Kept in thousandths of the cell, so it is the same writing on a grid of any size.
		const left = (COL[at] as number) * cell;
		const top = (ROW[at] as number) * cell;
		const stroke: number[] = [];
		for (let k = 0; k + 2 < pts.length; k += 3) {
			stroke.push(
				Math.round((((pts[k] as number) * px - left) / cell) * 1000),
				Math.round((((pts[k + 1] as number) * px - top) / cell) * 1000),
				Math.max(1, Math.round((((pts[k + 2] as number) * px) / cell) * 1000)),
			);
		}
		const more = this.lastInk.cell === at && live.started - this.lastInk.time < SAME_DIGIT && !!this.puzzle.ink[at];
		if (!more) this.remember(at);
		this.puzzle.ink[at] = more ? [...(this.puzzle.ink[at] as Ink), stroke] : [stroke];
		if (!more) this.puzzle.entry[at] = 0;
		this.flagged.delete(at);
		this.lastInk = { cell: at, time: now };
		this.forgetWaiting();
		this.waiting = { cell: at, timer: this.win.setTimeout(() => this.readCell(at), READ_WAIT) };
		// The cell written in is the cell picked: the pad is then ready to put right a digit that was misread.
		this.selected = at;
		this.written = true;
		this.refresh();
		this.events?.selected();
	}

	/** The finger that is down is doing something else (moving the puzzle): lifting it picks no cell. */
	dropFinger(): void {
		this.finger = null;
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

	/** A cell as it stands, to go back to. */
	private snapshot(cell: number): Step {
		const ink = this.puzzle.ink[cell];
		return { cell, entry: this.puzzle.entry[cell] ?? 0, ink: ink ? ink.map((s) => s.slice()) : null };
	}

	private remember(cell: number): void {
		this.steps.push(this.snapshot(cell));
		if (this.steps.length > 200) this.steps.shift();
		// A new move: what was undone before it can no longer be done again.
		this.undone = [];
	}

	private restore(step: Step): void {
		if (this.waiting?.cell === step.cell) this.forgetWaiting();
		this.puzzle.entry[step.cell] = step.entry;
		if (step.ink) this.puzzle.ink[step.cell] = step.ink;
		else delete this.puzzle.ink[step.cell];
		this.flagged.delete(step.cell);
		this.lastInk = { cell: -1, time: -Infinity };
		// Ink that was undone before it had been read is read now.
		if (step.ink && !step.entry) this.readCell(step.cell);
		else this.after();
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
		// With the pad put away a tap (a finger's or the pencil's) picks only a cell the player has filled, to erase it:
		// an empty cell has nothing to be filled from, and a printed one nothing to be done to it.
		if (toggle && this.padless && cell !== null && !this.pickable(cell)) cell = null;
		this.selected = cell !== null && toggle && this.selected === cell && !(this.options.still && this.written) ? null : cell;
		this.written = false;
		this.refresh();
		this.events?.selected();
	}

	/** Can this cell be picked by a tap while the pad is put away? Only one holding the player's own digit or writing. */
	pickable(cell: number): boolean {
		return !this.puzzle.given[cell] && (!!this.puzzle.entry[cell] || !!this.puzzle.ink[cell]);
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
		this.undone.push(this.snapshot(step.cell));
		this.restore(step);
	}

	/** Do again what was last undone. */
	redo(): void {
		if (this.locked) return;
		const step = this.undone.pop();
		if (!step) return;
		this.steps.push(this.snapshot(step.cell));
		this.restore(step);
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
