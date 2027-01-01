// New puzzles, made on the device: nothing is downloaded. A filled grid is made at random,
// then digits are taken away for as long as the puzzle still has one solution and is still
// as hard as asked and no harder (see `grade` in solver.ts).

import { grade, gridText, shuffle, solve, type Grid, type Random, type Tier } from './solver';

export const DIFFICULTIES = ['easy', 'medium', 'hard', 'expert'] as const;
export type Difficulty = (typeof DIFFICULTIES)[number];

export const DIFFICULTY_NAME: Record<Difficulty, string> = { easy: 'Easy', medium: 'Medium', hard: 'Hard', expert: 'Expert' };

export function isDifficulty(value: unknown): value is Difficulty {
	return typeof value === 'string' && (DIFFICULTIES as readonly string[]).includes(value);
}

/** The hardest step each needs, and for the two that need only the simplest, how many digits are left showing. */
const WANT: Record<Difficulty, { tier: Tier; shown: number }> = {
	easy: { tier: 1, shown: 38 },
	medium: { tier: 1, shown: 30 },
	hard: { tier: 2, shown: 0 },
	expert: { tier: 3, shown: 0 },
};

export interface Made {
	given: string;
	solution: string;
}

/** One try. Null when the grid it started from did not lead to a puzzle of this kind. */
export function attempt(difficulty: Difficulty, random: Random): Made | null {
	const full = solve(new Array<number>(81).fill(0), 1, random).solution;
	if (!full) return null;
	const want = WANT[difficulty];
	const grid = full.slice();
	let shown = 81;

	if (want.tier === 1) {
		// Taken away in pairs across the middle, which gives the pattern printed puzzles have.
		for (const i of shuffle(Array.from({ length: 41 }, (_, n) => n), random)) {
			const j = 80 - i;
			const gone = i === j ? 1 : 2;
			if (shown - gone < want.shown) continue;
			grid[i] = 0;
			grid[j] = 0;
			if (grade(grid) === 1) shown -= gone;
			else {
				grid[i] = full[i] as number;
				grid[j] = full[j] as number;
			}
		}
		return shown <= want.shown + 3 ? { given: gridText(grid), solution: gridText(full) } : null;
	}

	// Down to where no digit can go without a second solution appearing.
	const taken: number[] = [];
	for (const i of shuffle(Array.from({ length: 81 }, (_, n) => n), random)) {
		grid[i] = 0;
		if (solve(grid, 2).count === 1) taken.push(i);
		else grid[i] = full[i] as number;
	}
	// Harder than asked: digits go back, one at a time, until it is not.
	let tier = grade(grid);
	shuffle(taken, random);
	while (tier > want.tier && taken.length) {
		const i = taken.pop() as number;
		grid[i] = full[i] as number;
		tier = grade(grid);
	}
	return tier === want.tier ? { given: gridText(grid), solution: gridText(full) } : null;
}

const TRIES = 400;

export function generate(difficulty: Difficulty, random: Random = Math.random): Made {
	for (let n = 0; n < TRIES; n++) {
		const made = attempt(difficulty, random);
		if (made) return made;
	}
	throw new Error(`no ${difficulty} puzzle came out of ${TRIES} tries`);
}

/** The same, a few tries at a time with a breath between, so the screen does not freeze on a slow phone. */
export async function generateSoon(difficulty: Difficulty, random: Random = Math.random): Promise<Made> {
	let since = Date.now();
	for (let n = 0; n < TRIES; n++) {
		const made = attempt(difficulty, random);
		if (made) return made;
		if (Date.now() - since > 30) {
			await new Promise((done) => window.setTimeout(done, 0));
			since = Date.now();
		}
	}
	throw new Error(`no ${difficulty} puzzle came out of ${TRIES} tries`);
}

/** The solution of a puzzle typed in by hand. Null when it has none; when it has several, the first found. */
export function solutionOf(given: Grid): string | null {
	const found = solve(given, 1).solution;
	return found ? gridText(found) : null;
}
