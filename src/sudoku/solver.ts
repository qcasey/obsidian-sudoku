// The rules of sudoku, a solver that counts solutions, and a second solver that works the
// way a person does, so a puzzle can be said to be easy or hard.
//
// A grid is 81 numbers, row by row, 0 for an empty cell. Candidates are bit sets: digit d
// is bit 1 << (d - 1).

export type Grid = number[];

const ALL = 0x1ff;

export const ROW: number[] = [];
export const COL: number[] = [];
export const BOX: number[] = [];
/** The 27 rows, columns and boxes, each as its nine cells. Rows are 0-8, columns 9-17, boxes 18-26. */
export const UNITS: number[][] = Array.from({ length: 27 }, () => []);
/** The 20 cells that share a row, column or box with each cell */
export const PEERS: number[][] = [];

for (let i = 0; i < 81; i++) {
	const r = Math.floor(i / 9);
	const c = i % 9;
	const b = Math.floor(r / 3) * 3 + Math.floor(c / 3);
	ROW.push(r);
	COL.push(c);
	BOX.push(b);
	UNITS[r]!.push(i);
	UNITS[9 + c]!.push(i);
	UNITS[18 + b]!.push(i);
}
for (let i = 0; i < 81; i++) {
	const peers: number[] = [];
	for (let j = 0; j < 81; j++) {
		if (j !== i && (ROW[j] === ROW[i] || COL[j] === COL[i] || BOX[j] === BOX[i])) peers.push(j);
	}
	PEERS.push(peers);
}

const COUNT: number[] = [];
for (let m = 0; m <= ALL; m++) COUNT.push((m & 1) + (COUNT[m >> 1] ?? 0));

function count(mask: number): number {
	return COUNT[mask] ?? 0;
}

function sees(a: number, b: number): boolean {
	return a !== b && (ROW[a] === ROW[b] || COL[a] === COL[b] || BOX[a] === BOX[b]);
}

/** Read a grid from text: digits, with 0 or a dot for an empty cell. Anything else is skipped. */
export function parseGrid(text: string): Grid | null {
	const grid: Grid = [];
	for (const ch of text) {
		if (ch >= '0' && ch <= '9') grid.push(Number(ch));
		else if (ch === '.') grid.push(0);
	}
	return grid.length === 81 ? grid : null;
}

export function gridText(grid: Grid): string {
	return grid.join('');
}

export type Random = () => number;

export function shuffle<T>(items: T[], random: Random): T[] {
	for (let i = items.length - 1; i > 0; i--) {
		const j = Math.floor(random() * (i + 1));
		const t = items[i] as T;
		items[i] = items[j] as T;
		items[j] = t;
	}
	return items;
}

export interface Solved {
	/** How many solutions were found, counting no further than asked */
	count: number;
	/** The first one found */
	solution: Grid | null;
}

/**
 * Solve by trying. Counts solutions up to `limit` (2 is enough to know whether a puzzle
 * has exactly one). With `random`, digits are tried in a shuffled order, which is how a
 * fresh filled grid is made from an empty one.
 */
export function solve(grid: Grid, limit = 2, random?: Random): Solved {
	const g = grid.slice();
	const rows = new Array<number>(9).fill(0);
	const cols = new Array<number>(9).fill(0);
	const boxes = new Array<number>(9).fill(0);
	const out: Solved = { count: 0, solution: null };
	for (let i = 0; i < 81; i++) {
		const d = g[i] ?? 0;
		if (!d) continue;
		const bit = 1 << (d - 1);
		const r = ROW[i] as number;
		const c = COL[i] as number;
		const b = BOX[i] as number;
		// The same digit twice in a row, column or box: no solution.
		if (((rows[r] as number) | (cols[c] as number) | (boxes[b] as number)) & bit) return out;
		rows[r] = (rows[r] as number) | bit;
		cols[c] = (cols[c] as number) | bit;
		boxes[b] = (boxes[b] as number) | bit;
	}
	const search = (): void => {
		// The empty cell with the fewest digits left to try.
		let best = -1;
		let bestMask = 0;
		let bestCount = 10;
		for (let i = 0; i < 81; i++) {
			if (g[i]) continue;
			const mask = ALL & ~((rows[ROW[i] as number] as number) | (cols[COL[i] as number] as number) | (boxes[BOX[i] as number] as number));
			const n = count(mask);
			if (n === 0) return;
			if (n < bestCount) {
				best = i;
				bestMask = mask;
				bestCount = n;
				if (n === 1) break;
			}
		}
		if (best < 0) {
			out.count++;
			if (!out.solution) out.solution = g.slice();
			return;
		}
		const digits: number[] = [];
		for (let d = 1; d <= 9; d++) if (bestMask & (1 << (d - 1))) digits.push(d);
		if (random) shuffle(digits, random);
		const r = ROW[best] as number;
		const c = COL[best] as number;
		const b = BOX[best] as number;
		for (const d of digits) {
			const bit = 1 << (d - 1);
			g[best] = d;
			rows[r] = (rows[r] as number) | bit;
			cols[c] = (cols[c] as number) | bit;
			boxes[b] = (boxes[b] as number) | bit;
			search();
			g[best] = 0;
			rows[r] = (rows[r]) & ~bit;
			cols[c] = (cols[c]) & ~bit;
			boxes[b] = (boxes[b]) & ~bit;
			if (out.count >= limit) return;
		}
	};
	search();
	return out;
}

/**
 * How hard a puzzle is, by the hardest step a person needs:
 *   1  only ever one place a digit can go, or one digit a cell can take
 *   2  also pairs, and a digit held to one line of a box
 *   3  also triples, X-wings, swordfish and XY-wings
 *   4  none of those is enough
 */
export type Tier = 1 | 2 | 3 | 4;

class Logic {
	readonly val: number[];
	readonly cand: number[] = new Array<number>(81).fill(0);
	left = 0;

	constructor(grid: Grid) {
		this.val = grid.slice();
		for (let i = 0; i < 81; i++) {
			if (this.val[i]) continue;
			this.left++;
			let used = 0;
			for (const p of PEERS[i] as number[]) {
				const d = this.val[p] ?? 0;
				if (d) used |= 1 << (d - 1);
			}
			this.cand[i] = ALL & ~used;
		}
	}

	private c(i: number): number {
		return this.cand[i] ?? 0;
	}

	private place(i: number, bit: number): void {
		this.val[i] = count(bit - 1) + 1;
		this.cand[i] = 0;
		this.left--;
		for (const p of PEERS[i] as number[]) this.cand[p] = this.c(p) & ~bit;
	}

	/** Take digits away from a cell's candidates. Says whether anything went. */
	private drop(i: number, mask: number): boolean {
		const before = this.c(i);
		if (!(before & mask)) return false;
		this.cand[i] = before & ~mask;
		return true;
	}

	/** A cell with nothing left to take: the puzzle (or the reasoning) has gone wrong. */
	stuck(): boolean {
		for (let i = 0; i < 81; i++) if (!this.val[i] && !this.cand[i]) return true;
		return false;
	}

	singles(): boolean {
		let moved = false;
		for (let i = 0; i < 81; i++) {
			const m = this.c(i);
			if (m && count(m) === 1) {
				this.place(i, m);
				moved = true;
			}
		}
		for (const unit of UNITS) {
			for (let bit = 1; bit <= ALL; bit <<= 1) {
				let where = -1;
				let n = 0;
				for (const i of unit) {
					if (this.c(i) & bit) {
						where = i;
						n++;
					}
				}
				if (n === 1) {
					this.place(where, bit);
					moved = true;
				}
			}
		}
		return moved;
	}

	/** A digit that, within a box, sits in one line only leaves the rest of that line, and the other way round. */
	locked(): boolean {
		let moved = false;
		for (let u = 0; u < 27; u++) {
			const unit = UNITS[u] as number[];
			for (let bit = 1; bit <= ALL; bit <<= 1) {
				const cells = unit.filter((i) => this.c(i) & bit);
				if (cells.length < 2) continue;
				const first = cells[0] as number;
				const others: number[][] = [];
				if (u >= 18) {
					if (cells.every((i) => ROW[i] === ROW[first])) others.push(UNITS[ROW[first] as number] as number[]);
					if (cells.every((i) => COL[i] === COL[first])) others.push(UNITS[9 + (COL[first] as number)] as number[]);
				} else if (cells.every((i) => BOX[i] === BOX[first])) {
					others.push(UNITS[18 + (BOX[first] as number)] as number[]);
				}
				for (const other of others) {
					for (const i of other) if (!cells.includes(i) && this.drop(i, bit)) moved = true;
				}
			}
		}
		return moved;
	}

	/** k cells of a unit that between them can hold only k digits: nothing else in the unit takes those. */
	naked(k: number): boolean {
		let moved = false;
		for (const unit of UNITS) {
			const open = unit.filter((i) => this.c(i) && count(this.c(i)) <= k);
			if (open.length < k) continue;
			each(open, k, (cells) => {
				let union = 0;
				for (const i of cells) union |= this.c(i);
				if (count(union) !== k) return;
				for (const i of unit) if (!cells.includes(i) && this.drop(i, union)) moved = true;
			});
		}
		return moved;
	}

	/** k digits of a unit with only k cells between them: those cells take nothing else. */
	hidden(k: number): boolean {
		let moved = false;
		for (const unit of UNITS) {
			const digits: number[] = [];
			const places: number[] = [];
			for (let d = 0; d < 9; d++) {
				let at = 0;
				for (let n = 0; n < 9; n++) if (this.c(unit[n] as number) & (1 << d)) at |= 1 << n;
				if (at && count(at) <= k) {
					digits.push(d);
					places.push(at);
				}
			}
			if (digits.length < k) continue;
			each(
				digits.map((_, n) => n),
				k,
				(picked) => {
					let at = 0;
					let keep = 0;
					for (const n of picked) {
						at |= places[n] as number;
						keep |= 1 << (digits[n] as number);
					}
					if (count(at) !== k) return;
					for (let n = 0; n < 9; n++) if (at & (1 << n) && this.drop(unit[n] as number, ALL & ~keep)) moved = true;
				},
			);
		}
		return moved;
	}

	/** X-wing (k = 2) and swordfish (k = 3): a digit that in k rows keeps to the same k columns leaves those columns elsewhere, and the other way round. */
	fish(k: number): boolean {
		let moved = false;
		for (let bit = 1; bit <= ALL; bit <<= 1) {
			for (const byRow of [true, false]) {
				const lines: number[] = [];
				const places: number[] = [];
				for (let a = 0; a < 9; a++) {
					let at = 0;
					for (let b = 0; b < 9; b++) if (this.c(byRow ? a * 9 + b : b * 9 + a) & bit) at |= 1 << b;
					if (count(at) >= 2 && count(at) <= k) {
						lines.push(a);
						places.push(at);
					}
				}
				if (lines.length < k) continue;
				each(
					lines.map((_, n) => n),
					k,
					(picked) => {
						let at = 0;
						for (const n of picked) at |= places[n] as number;
						if (count(at) !== k) return;
						const kept = picked.map((n) => lines[n] as number);
						for (let a = 0; a < 9; a++) {
							if (kept.includes(a)) continue;
							for (let b = 0; b < 9; b++) if (at & (1 << b) && this.drop(byRow ? a * 9 + b : b * 9 + a, bit)) moved = true;
						}
					},
				);
			}
		}
		return moved;
	}

	/** A cell of two digits xy seeing one of xz and one of yz: whatever it turns out to be, a cell that sees both of those cannot be z. */
	xyWing(): boolean {
		let moved = false;
		for (let pivot = 0; pivot < 81; pivot++) {
			const xy = this.c(pivot);
			if (count(xy) !== 2) continue;
			const wings = (PEERS[pivot] as number[]).filter((i) => count(this.c(i)) === 2 && count(this.c(i) & xy) === 1);
			for (const a of wings) {
				for (const b of wings) {
					if (a >= b) continue;
					const ca = this.c(a);
					const cb = this.c(b);
					const z = ca & cb & ~xy;
					if (count(z) !== 1 || (ca | cb | xy) !== (xy | z) || (ca & xy) === (cb & xy)) continue;
					for (let i = 0; i < 81; i++) if (i !== pivot && sees(i, a) && sees(i, b) && this.drop(i, z)) moved = true;
				}
			}
		}
		return moved;
	}
}

/** Call `visit` with every choice of k of the items. */
function each(items: number[], k: number, visit: (picked: number[]) => void): void {
	const picked: number[] = [];
	const go = (from: number): void => {
		if (picked.length === k) {
			visit(picked);
			return;
		}
		for (let n = from; n <= items.length - (k - picked.length); n++) {
			picked.push(items[n] as number);
			go(n + 1);
			picked.pop();
		}
	};
	go(0);
}

/** The hardest kind of step this puzzle needs. Always tries the easiest step that gets anywhere. */
export function grade(grid: Grid): Tier {
	const logic = new Logic(grid);
	let tier: Tier = 1;
	while (logic.left > 0) {
		if (logic.stuck()) return 4;
		if (logic.singles()) continue;
		if (logic.locked() || logic.naked(2) || logic.hidden(2)) {
			if (tier < 2) tier = 2;
			continue;
		}
		if (logic.naked(3) || logic.hidden(3) || logic.fish(2) || logic.fish(3) || logic.xyWing()) {
			tier = 3;
			continue;
		}
		return 4;
	}
	return tier;
}
