// A puzzle, and the note it is kept in.
//
// The note is Markdown so that it syncs, searches and embeds like any other:
//
//   ---
//   sudoku: true          what tells the plugin to open the note as a puzzle
//   difficulty: expert
//   solved: false
//   ---
//
//   ```sudoku
//   { "given": "...", "entry": "...", "solution": "...", "ink": { ... } }
//   ```
//
// Anything else in the note, before or after the block, is kept as it is. A block holding
// nothing but a grid of digits (dots or zeros for the empty cells) is a puzzle too: that
// is how to type one in from a book.

import { isDifficulty, solutionOf, type Difficulty } from '../sudoku/generate';
import { parseGrid } from '../sudoku/solver';

export const PROPERTY = 'sudoku';

/** Numbers to a point of ink: x, y and the width of the nib there, all in thousandths of a cell, from its top left. */
export const STRIDE = 3;
/** One cell's ink: its strokes, each a flat list of points */
export type Ink = number[][];

export interface Puzzle {
	difficulty: Difficulty | '';
	/** 81 digits, 0 for empty: what the puzzle starts with */
	given: number[];
	solution: number[];
	/** What the player has put in each cell, 0 for nothing (or for ink that could not be read) */
	entry: number[];
	/** Handwriting, by cell */
	ink: Record<number, Ink>;
	started: string;
	solved: string;
}

export function newPuzzle(difficulty: Difficulty | '', given: string, solution: string): Puzzle {
	return {
		difficulty,
		given: digits(given),
		solution: digits(solution),
		entry: new Array<number>(81).fill(0),
		ink: {},
		started: new Date().toISOString(),
		solved: '',
	};
}

function digits(text: unknown): number[] {
	const out = new Array<number>(81).fill(0);
	if (typeof text !== 'string') return out;
	for (let i = 0; i < 81 && i < text.length; i++) {
		const d = text.charCodeAt(i) - 48;
		out[i] = d >= 1 && d <= 9 ? d : 0;
	}
	return out;
}

/** The digit in a cell: printed, or the player's. 0 for none. */
export function valueAt(p: Puzzle, i: number): number {
	return p.given[i] || p.entry[i] || 0;
}

export function isSolved(p: Puzzle): boolean {
	for (let i = 0; i < 81; i++) if (valueAt(p, i) !== p.solution[i]) return false;
	return true;
}

/** How many of each digit are still to be placed; index 1 to 9. */
export function remaining(p: Puzzle): number[] {
	const left = new Array<number>(10).fill(9);
	for (let i = 0; i < 81; i++) {
		const d = valueAt(p, i);
		if (d) left[d] = (left[d] as number) - 1;
	}
	return left;
}

function cleanInk(raw: unknown): Record<number, Ink> {
	const ink: Record<number, Ink> = {};
	if (!raw || typeof raw !== 'object') return ink;
	for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
		const i = Number(key);
		if (!Number.isInteger(i) || i < 0 || i > 80 || !Array.isArray(value)) continue;
		const strokes: Ink = [];
		for (const s of value as unknown[]) {
			if (Array.isArray(s) && s.length >= STRIDE && s.every((n) => typeof n === 'number' && Number.isFinite(n))) strokes.push(s as number[]);
		}
		if (strokes.length) ink[i] = strokes;
	}
	return ink;
}

/** A puzzle from the inside of its block. Throws, with words for the player, when it is not one. */
export function parsePuzzle(block: string): Puzzle {
	let raw: Record<string, unknown> | null = null;
	const text = block.trim();
	if (text.startsWith('{')) {
		try {
			raw = JSON.parse(text) as Record<string, unknown>;
		} catch {
			throw new Error('The puzzle in this note could not be read. It may have been edited by hand, or cut short.');
		}
	}
	const givenGrid = raw ? (typeof raw.given === 'string' ? parseGrid(raw.given) : null) : parseGrid(text);
	if (!givenGrid) throw new Error('This note has no puzzle in it: a puzzle is 81 digits, with 0 or a dot for each empty cell.');
	const given = givenGrid.join('');
	let solution = raw && typeof raw.solution === 'string' && raw.solution.length === 81 ? raw.solution : null;
	solution ??= solutionOf(givenGrid);
	if (!solution) throw new Error('This puzzle has no solution: a digit is repeated somewhere, or it was copied wrongly.');
	const p = newPuzzle(raw && isDifficulty(raw.difficulty) ? raw.difficulty : '', given, solution);
	if (!raw) return p;
	p.entry = digits(raw.entry);
	p.ink = cleanInk(raw.ink);
	for (let i = 0; i < 81; i++) {
		if (p.given[i]) {
			p.entry[i] = 0;
			delete p.ink[i];
		}
	}
	if (typeof raw.started === 'string') p.started = raw.started;
	if (typeof raw.solved === 'string') p.solved = raw.solved;
	return p;
}

/** The inside of the block: JSON, a line to each part so that a sync conflict or a diff can be read. */
export function blockText(p: Puzzle): string {
	const parts: [string, unknown][] = [
		['v', 1],
		['difficulty', p.difficulty],
		['given', p.given.join('')],
		['entry', p.entry.join('')],
		['solution', p.solution.join('')],
		['started', p.started],
	];
	if (p.solved) parts.push(['solved', p.solved]);
	parts.push(['ink', p.ink]);
	return '{\n' + parts.map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(',\n') + '\n}';
}

const FENCE = /^```sudoku[^\n]*\n([\s\S]*?)\n?```[ \t]*$/m;

export interface Note {
	/** Everything before the block, as found */
	head: string;
	block: string;
	/** Everything after it */
	tail: string;
}

export function readNote(text: string): Note | null {
	const m = FENCE.exec(text);
	if (!m) return null;
	return { head: text.slice(0, m.index), block: m[1] ?? '', tail: text.slice(m.index + m[0].length) };
}

export function newHead(difficulty: Difficulty | ''): string {
	return `---\n${PROPERTY}: true\n${difficulty ? `difficulty: ${difficulty}\n` : ''}solved: false\n---\n\n`;
}

/** The note again, with the puzzle as it now stands. The `solved` property, if the note has one, follows the puzzle. */
export function writeNote(p: Puzzle, head: string, tail: string): string {
	let top = head;
	const props = /^---\n[\s\S]*?\n---(\n|$)/.exec(head);
	if (props) top = props[0].replace(/^solved:.*$/m, `solved: ${p.solved ? 'true' : 'false'}`) + head.slice(props[0].length);
	return `${top}\`\`\`sudoku\n${blockText(p)}\n\`\`\`${tail || '\n'}`;
}
