// The game in a bare page, no Obsidian: for looking at it in a desktop browser and for
// dev/check.mjs, which writes in it with a made-up pencil.
//
//   ?level=easy|medium|hard|expert   which puzzle to make (default medium)
//   ?dark=1                          the dark stand-in theme
//   ?type=1                          swap handwriting for type once read
//   ?marks=1                         mark mistakes as they are made
//   ?embed=1                         the picture an embedding note shows, not the game

import { blockText, newPuzzle, parsePuzzle, type Puzzle } from '../src/model/puzzle';
import { generate, isDifficulty, type Difficulty } from '../src/sudoku/generate';
import type { BoardOptions } from '../src/view/board';
import { Game, picture } from '../src/view/game';

const query = new URLSearchParams(location.search);
if (query.get('dark')) document.body.classList.add('theme-dark');
const asked = query.get('level');
const level: Difficulty = isDifficulty(asked) ? asked : 'medium';
const options: BoardOptions = { readOnly: false, keepInk: !query.get('type'), showRead: true, markMistakes: !!query.get('marks'), still: !!query.get('still'), look: query.get('look') ?? 'plain', font: query.get('font') ?? 'theme', penSize: 0.9, ink: query.get('ink') ?? 'navy' };

function fresh(): Puzzle {
	const made = generate(level);
	return newPuzzle(level, made.given, made.solution);
}

const view = document.getElementById('view') as HTMLElement;
const saved = { count: 0, text: '' };
let padShown = true;
let biggest = Number(query.get('size')) || 468;
let placed = { x: 0, y: 0 };
let game: Game | null = null;
if (query.get('embed')) {
	const frame = document.createElement('div');
	frame.className = 'sudoku-embed';
	view.append(frame);
	picture(frame, fresh(), options);
} else {
	game = new Game(view, fresh(), {
		options: () => options,
		changed: () => {
			saved.count++;
			saved.text = game ? blockText(game.puzzle) : '';
		},
		another: () => game?.setPuzzle(fresh()),
		padShown: { get: () => padShown, set: (on) => (padShown = on) },
		place: { get: () => placed, set: (at) => (placed = at) },
		biggest: () => biggest,
		resize: (px) => (biggest = px),
		full: {
			on: () => document.body.classList.contains('sudoku-full'),
			set: (on) => {
				document.body.classList.toggle('sudoku-full', on);
				game?.restyle();
			},
		},
	});
}

// For the check script and the console.
Object.assign(window, { sudoku: { game, saved, parsePuzzle, blockText } });
