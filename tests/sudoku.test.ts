// The parts that need no screen: the solver, the puzzles it makes, the note format, and
// the reading of handwriting. Run with `npm test`.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isScribble, read, readDigit, SURE_ENOUGH } from '../src/ink/recognize';
import { blockText, isSolved, newHead, newPuzzle, parsePuzzle, readNote, remaining, writeNote } from '../src/model/puzzle';
import { DIFFICULTIES, generate } from '../src/sudoku/generate';
import RAW_SAMPLES from './fixtures/digits.json';
import { grade, gridText, parseGrid, solve, type Grid } from '../src/sudoku/solver';

/** A random number maker that gives the same numbers every run. */
function seeded(seed: number): () => number {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

function grid(text: string): Grid {
	const g = parseGrid(text);
	assert.ok(g, 'a grid of 81');
	return g;
}

// The puzzle in the owner's picture of the app he plays (an "Expert" there).
const PICTURE = '000530947 306170800 005800000 620000090 070600000 000917000 902385071 150049386 083700050';

test('a filled grid obeys the rules', () => {
	const full: Grid = solve(new Array<number>(81).fill(0), 1, seeded(1)).solution ?? [];
	assert.equal(full.length, 81);
	for (let u = 0; u < 9; u++) {
		const row = new Set(full.slice(u * 9, u * 9 + 9));
		const col = new Set(full.filter((_, i) => i % 9 === u));
		const box = new Set(full.filter((_, i) => Math.floor(i / 27) * 3 + Math.floor((i % 9) / 3) === u));
		assert.equal(row.size, 9);
		assert.equal(col.size, 9);
		assert.equal(box.size, 9);
	}
});

test('a real puzzle has one solution, and the solver finds it', () => {
	const found = solve(grid(PICTURE), 2);
	assert.equal(found.count, 1);
	assert.ok(found.solution);
	assert.equal(gridText(found.solution).slice(0, 9), '218536947');
});

test('an empty grid has many solutions and a broken one has none', () => {
	assert.equal(solve(new Array<number>(81).fill(0), 2).count, 2);
	assert.equal(solve(grid('11' + '0'.repeat(79)), 2).count, 0);
});

test('grading: known puzzles land where they should', () => {
	// Every cell but one filled in: nothing but a single.
	const full = solve(new Array<number>(81).fill(0), 1, seeded(2)).solution as Grid;
	const one = full.slice();
	one[40] = 0;
	assert.equal(grade(one), 1);
	// "AI Escargot", famous for needing far more than pairs and triples.
	assert.equal(grade(grid('100007090030020008009600500005300900010080002600004000300000010040000007007000300')), 4);
});

for (const level of DIFFICULTIES) {
	test(`new ${level} puzzles: one solution each, and as hard as they say`, () => {
		const random = seeded(DIFFICULTIES.indexOf(level) + 10);
		const want = { easy: 1, medium: 1, hard: 2, expert: 3 }[level];
		const shown: number[] = [];
		const began = Date.now();
		for (let n = 0; n < 12; n++) {
			const made = generate(level, random);
			const g = grid(made.given);
			const found = solve(g, 2);
			assert.equal(found.count, 1);
			assert.equal(gridText(found.solution as Grid), made.solution);
			assert.equal(grade(g), want);
			shown.push(g.filter((d) => d).length);
		}
		const mean = shown.reduce((a, b) => a + b, 0) / shown.length;
		console.log(`  ${level}: ${Math.min(...shown)} to ${Math.max(...shown)} digits shown (mean ${mean.toFixed(1)}), ${((Date.now() - began) / 12).toFixed(0)} ms each`);
		if (level === 'easy') assert.ok(mean >= 36);
		if (level === 'medium') assert.ok(mean <= 34);
	});
}

test('a puzzle goes into a note and comes back the same', () => {
	const made = generate('medium', seeded(3));
	const p = newPuzzle('medium', made.given, made.solution);
	const free = p.given.indexOf(0);
	p.entry[free] = 7;
	p.ink[free] = [[100, 100, 50, 900, 900, 60]];
	const head = newHead('medium') + 'My own words above.\n\n';
	const text = writeNote(p, head, '\n\nAnd below.\n');
	const note = readNote(text);
	assert.ok(note);
	assert.equal(note.head, head);
	assert.equal(note.tail, '\n\nAnd below.\n');
	const back = parsePuzzle(note.block);
	assert.deepEqual(back, p);
	assert.equal(writeNote(back, note.head, note.tail), text);
});

test('the solved property follows the puzzle', () => {
	const made = generate('easy', seeded(4));
	const p = newPuzzle('easy', made.given, made.solution);
	assert.match(writeNote(p, newHead('easy'), ''), /^solved: false$/m);
	for (let i = 0; i < 81; i++) if (!p.given[i]) p.entry[i] = p.solution[i] as number;
	assert.ok(isSolved(p));
	assert.deepEqual(remaining(p).slice(1), new Array(9).fill(0));
	p.solved = new Date().toISOString();
	assert.match(writeNote(p, newHead('easy'), ''), /^solved: true$/m);
	assert.match(blockText(p), /"solved"/);
});

test('a puzzle typed in as a plain grid is a puzzle', () => {
	const p = parsePuzzle(PICTURE.replace(/0/g, '.').replace(/ /g, '\n'));
	assert.equal(p.given.filter((d) => d).length, 38);
	assert.equal(p.solution.join('').slice(0, 9), '218536947');
	assert.throws(() => parsePuzzle('not a puzzle'));
	assert.throws(() => parsePuzzle('11' + '.'.repeat(79)), /no solution/);
	assert.throws(() => parsePuzzle('{ "given": '), /could not be read/);
});

interface Sample {
	digit: number;
	read: number;
	sure: number;
	strokes: number[][];
}

const SAMPLES = RAW_SAMPLES as Sample[];

test('handwriting: the plugin reads pen digits as the trained network did', () => {
	let same = 0;
	let right = 0;
	let answered = 0;
	let answeredRight = 0;
	let drift = 0;
	const began = performance.now();
	for (const s of SAMPLES) {
		const r = read(s.strokes, 2);
		assert.ok(r);
		if (r.digit === s.read) same++;
		if (r.digit === s.digit) right++;
		if (r.sure >= SURE_ENOUGH) {
			answered++;
			if (r.digit === s.digit) answeredRight++;
		}
		drift = Math.max(drift, Math.abs(r.sure - s.sure));
	}
	const each = (performance.now() - began) / SAMPLES.length;
	const n = SAMPLES.length;
	console.log(`  ${n} digits from writers the network never met: ${((right / n) * 100).toFixed(1)}% read right; sure enough to answer for ${((answered / n) * 100).toFixed(1)}%, and right in ${((answeredRight / answered) * 100).toFixed(1)}% of those; ${each.toFixed(2)} ms each`);
	// The same pictures and the same sums as the training script, to within rounding.
	assert.ok(same >= n - 2, `${n - same} read differently here than in training`);
	assert.ok(drift < 0.05, `sureness differs by ${drift}`);
	assert.ok(right / n > 0.97);
});

test('handwriting: size and place do not matter, and points may carry pressure', () => {
	const s = SAMPLES.find((x) => x.digit === 8 && x.read === 8 && x.sure > 0.9);
	assert.ok(s);
	const moved = s.strokes.map((stroke) => {
		const out: number[] = [];
		for (let i = 0; i < stroke.length; i += 2) out.push((stroke[i] as number) * 0.31 + 5000, (stroke[i + 1] as number) * 0.31 - 200, 40);
		return out;
	});
	assert.equal(readDigit(moved, 3), 8);
	assert.equal(read([], 3), null);
});

test('a scribble is told from a digit', () => {
	// Back and forth across a cell, seven times.
	const scribble: number[] = [];
	for (let pass = 0; pass < 7; pass++) {
		for (let k = 0; k <= 10; k++) scribble.push(pass % 2 ? 100 - k * 10 : k * 10, pass * 4 + k * 0.4, 0.5);
	}
	assert.ok(isScribble(scribble, 3));
	// No digit anyone wrote is one, however many turns it has.
	for (const s of SAMPLES) for (const stroke of s.strokes) assert.ok(!isScribble(stroke, 2), `a ${s.digit} was taken for a scribble`);
});
