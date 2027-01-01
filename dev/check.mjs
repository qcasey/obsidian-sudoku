// Play a puzzle in the dev harness with a made-up pencil and finger, in headless Chrome.
//
//   npm run harness && node dev/check.mjs [folder for pictures]
//
// The pencil writes real handwriting: the pen digits in tests/fixtures/digits.json, from
// writers the reader never met. It prints what it found and stops with an error if the
// game did not behave. This is Chrome standing in for the iPad: it says nothing about
// how the Pencil feels.
//
// Needs Playwright and a Chrome, neither a dependency of the plugin:
//   npm i --no-save playwright-core      and CHROME=/path/to/chrome

import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = resolve(process.argv[2] ?? '/tmp/sudoku-shots');
mkdirSync(SHOTS, { recursive: true });
const SAMPLES = JSON.parse(readFileSync(ROOT + '/tests/fixtures/digits.json', 'utf8'));

const require = createRequire(import.meta.url);
let chromium;
try {
	({ chromium } = require('playwright'));
} catch {
	({ chromium } = require('playwright-core'));
}
const browser = await chromium.launch({ ...(process.env.CHROME ? { executablePath: process.env.CHROME } : {}), args: ['--no-sandbox'] });

async function open(query, viewport, scale) {
	const page = await browser.newPage({ viewport, deviceScaleFactor: scale });
	page.on('console', (m) => console.log('[page]', m.text()));
	page.on('pageerror', (e) => {
		console.log('[pageerror]', e.message);
		process.exitCode = 1;
	});
	await page.goto('file://' + ROOT + '/dev/harness.html' + query);
	await page.waitForTimeout(200);
	await page.evaluate(() => {
		// A made-up pencil reports every 6 ms, as a slow real one does; the pen works from those times.
		let clock = 1000;
		const fire = (target, type, kind, x, y, id) => {
			const e = new PointerEvent(type, { pointerId: id, pointerType: kind, clientX: x, clientY: y, pressure: type === 'pointerup' ? 0 : 0.35, bubbles: true, cancelable: true, isPrimary: true, button: 0 });
			Object.defineProperty(e, 'timeStamp', { value: (clock += 6) });
			target.dispatchEvent(e);
		};
		const board = () => document.querySelector('.sudoku-board');
		/** Strokes are lists of [x, y] in the page. */
		window.penWrite = (strokes) => {
			for (const s of strokes) {
				fire(board(), 'pointerdown', 'pen', s[0][0], s[0][1], 7);
				for (const [x, y] of s.slice(1)) fire(board(), 'pointermove', 'pen', x, y, 7);
				const last = s[s.length - 1];
				fire(board(), 'pointerup', 'pen', last[0], last[1], 7);
			}
		};
		window.touch = (type, x, y) => fire(board(), type, 'touch', x, y, 3);
		window.tap = (kind, x, y) => {
			fire(board(), 'pointerdown', kind, x, y, 3);
			fire(board(), 'pointerup', kind, x, y, 3);
		};
		window.cellBox = (i) => {
			const r = document.querySelectorAll('.sudoku-cell')[i].getBoundingClientRect();
			return { x: r.left, y: r.top, w: r.width, h: r.height };
		};
		window.state = () => {
			const p = window.sudoku.game.puzzle;
			return { given: p.given, entry: p.entry, solution: p.solution, solved: p.solved, inked: Object.keys(p.ink).map(Number), selected: window.sudoku.game.board.selected };
		};
	});
	return page;
}

/** A sample's strokes, fitted into a cell the way a hand would: about two thirds of its height, a little off centre. */
function handwriting(sample, box, n) {
	let minX = Infinity;
	let minY = Infinity;
	let maxX = -Infinity;
	let maxY = -Infinity;
	for (const s of sample.strokes) {
		for (let i = 0; i < s.length; i += 2) {
			minX = Math.min(minX, s[i]);
			maxX = Math.max(maxX, s[i]);
			minY = Math.min(minY, s[i + 1]);
			maxY = Math.max(maxY, s[i + 1]);
		}
	}
	const scale = (box.h * 0.64) / Math.max(maxX - minX, maxY - minY, 1);
	const cx = box.x + box.w * (0.5 + 0.06 * Math.sin(n * 1.7));
	const cy = box.y + box.h * (0.52 + 0.05 * Math.cos(n * 2.3));
	return sample.strokes.map((s) => {
		const out = [];
		for (let i = 0; i < s.length; i += 2) out.push([cx + (s[i] - (minX + maxX) / 2) * scale, cy + (s[i + 1] - (minY + maxY) / 2) * scale]);
		return out;
	});
}

function pick(digit, n) {
	const of = SAMPLES.filter((s) => s.digit === digit);
	return of[(n * 7) % of.length];
}

/** One the reader is known to get right: for checks that are about something else. */
function pickClear(digit, n) {
	const of = SAMPLES.filter((s) => s.digit === digit && s.read === digit && s.sure > 0.9);
	return of[(n * 7) % of.length];
}

// ---------------------------------------------------------------- a tablet on its side: write the whole puzzle

{
	const page = await open('?level=expert', { width: 1194, height: 834 }, 2);
	const start = await page.evaluate(() => window.state());
	const empty = start.given.map((d, i) => (d ? -1 : i)).filter((i) => i >= 0);
	const layout = await page.evaluate(() => {
		const g = document.querySelector('.sudoku-game');
		const b = document.querySelector('.sudoku-board').getBoundingClientRect();
		const p = document.querySelector('.sudoku-pad').getBoundingClientRect();
		return { beside: g.classList.contains('is-beside'), view: g.clientWidth, left: b.left, right: b.right, size: b.width, padLeft: p.left, padRight: p.right };
	});
	console.log(`tablet on its side: grid ${layout.size} px, pad ${layout.beside ? 'beside' : 'under'} it`);
	assert.ok(layout.beside, 'the pad should stand beside the grid');
	assert.ok(Math.abs((layout.left + layout.right) / 2 - layout.view / 2) < 1, 'the grid should be in the middle');
	assert.ok(layout.padLeft > layout.right && layout.padRight <= layout.view, 'the pad should be clear of the grid and on the screen');

	// Beside the grid, undo, redo and erase are above it with Check, and the pad can be put away and brought back.
	assert.equal(await page.locator('.sudoku-top button[aria-label="Undo"], .sudoku-top button[aria-label="Redo"], .sudoku-top button[aria-label="Erase"]').count(), 3);
	const fitsTop = await page.evaluate(() => { const t = document.querySelector('.sudoku-top'); return t.scrollWidth <= t.clientWidth; });
	assert.ok(fitsTop, 'the buttons above the grid fit its width');
	const icons = await page.evaluate(() => [...document.querySelectorAll('.sudoku-top .sudoku-icon-button')].filter((b) => b.offsetWidth).map((b) => [b.offsetWidth, b.querySelector('svg').getBoundingClientRect().width]));
	assert.ok(icons.length === 5 && icons.every(([w, s]) => w === 36 && s === 18), 'every icon button keeps its picture: ' + JSON.stringify(icons));
	await page.locator('button[aria-label="Number pad"]').click();
	assert.ok(!(await page.locator('.sudoku-pad').isVisible()), 'the pad is put away');
	await page.screenshot({ path: SHOTS + '/tablet-padless.png' });
	// With the pad away a tap picks neither an empty cell nor a printed one.
	for (const sel of ['.sudoku-cell:not(.is-given)', '.sudoku-cell.is-given']) {
		const b = await page.locator(sel).first().boundingBox();
		await page.evaluate(([x, y]) => window.tap('touch', x, y), [b.x + b.width / 2, b.y + b.height / 2]);
		assert.equal(await page.locator('.sudoku-cell.is-selected').count(), 0, 'no pick with the pad away: ' + sel);
	}
	await page.locator('button[aria-label="Number pad"]').click();
	assert.ok(await page.locator('.sudoku-pad').isVisible(), 'and brought back');
	// Two fingers pinch the grid smaller, and it stays that size.
	const pinched = await page.evaluate(() => {
		const el = document.querySelector('.sudoku-board');
		const r = el.getBoundingClientRect();
		const send = (type, d) => {
			const mk = (id, x) => new Touch({ identifier: id, target: el, clientX: x, clientY: r.top + 100, radiusX: 10, radiusY: 10 });
			const touches = type === 'touchend' ? [] : [mk(1, r.left + 200 - d), mk(2, r.left + 200 + d)];
			el.dispatchEvent(new TouchEvent(type, { touches, changedTouches: touches, bubbles: true, cancelable: true }));
		};
		send('touchstart', 100);
		send('touchmove', 80);
		const during = el.getBoundingClientRect().width;
		send('touchend', 80);
		return { before: r.width, during, after: el.getBoundingClientRect().width };
	});
	console.log(`pinched: grid ${pinched.before} px to ${pinched.after} px`);
	assert.ok(pinched.during < pinched.before && pinched.after === pinched.during);
	assert.equal((await page.evaluate(() => window.state())).selected, null, 'a pinch picks no cell');
	// Half of it first, for a picture of a game under way.
	const half = empty.slice(0, Math.floor(empty.length / 2));
	let n = 0;
	for (const i of empty) {
		const box = await page.evaluate((c) => window.cellBox(c), i);
		await page.evaluate((s) => window.penWrite(s), handwriting(pick(start.solution[i], n), box, n));
		n++;
		if (i === half[half.length - 1]) {
			await page.waitForTimeout(800);
			await page.screenshot({ path: SHOTS + '/tablet-side.png' });
		}
	}
	await page.waitForTimeout(900);
	let now = await page.evaluate(() => window.state());
	const misread = empty.filter((i) => now.entry[i] !== now.solution[i]);
	const unread = misread.filter((i) => !now.entry[i]);
	console.log(`wrote ${empty.length} digits by hand: ${empty.length - misread.length} read right, ${unread.length} not sure enough to say, ${misread.length - unread.length} read as another digit`);
	assert.equal(now.inked.length, empty.length, 'every written cell keeps its ink');
	assert.ok(misread.length <= empty.length * 0.1, 'too many misread');

	if (misread.length) {
		assert.equal(now.solved, '', 'not solved while a cell is misread');
		const said = await page.evaluate(() => {
			[...document.querySelectorAll('.sudoku-top .sudoku-button')].find((b) => b.textContent === 'Check').click();
			return document.querySelector('.sudoku-status').textContent;
		});
		console.log(`check says: "${said}"`);
		assert.equal(await page.locator('.sudoku-cell.is-wrong, .sudoku-cell.is-unread').count(), misread.length);
		await page.screenshot({ path: SHOTS + '/tablet-checked.png' });
		// Put each right with a finger and the pad.
		await page.waitForTimeout(600);
		for (const i of misread) {
			const box = await page.evaluate((c) => window.cellBox(c), i);
			await page.evaluate(([x, y]) => window.tap('touch', x, y), [box.x + box.w / 2, box.y + box.h / 2]);
			await page.locator('.sudoku-key').nth(start.solution[i] - 1).click();
		}
	}
	now = await page.evaluate(() => window.state());
	assert.notEqual(now.solved, '', 'solved once every cell is right');
	assert.equal(await page.locator('.sudoku-status').textContent(), 'Solved');
	const kept = await page.evaluate(() => {
		const back = window.sudoku.parsePuzzle(window.sudoku.saved.text);
		return { saves: window.sudoku.saved.count, same: window.sudoku.blockText(back) === window.sudoku.saved.text, solved: !!back.solved, bytes: window.sudoku.saved.text.length };
	});
	console.log(`solved; saved ${kept.saves} times, the last ${kept.bytes} bytes, and it reads back the same: ${kept.same}`);
	assert.ok(kept.same && kept.solved);
	await page.screenshot({ path: SHOTS + '/tablet-solved.png' });
	await page.close();
}

// ---------------------------------------------------------------- a tablet upright, dark: scribble, replace, undo, palm

{
	const page = await open('?level=hard&dark=1&size=900', { width: 834, height: 1194 }, 2);
	const start = await page.evaluate(() => window.state());
	const empty = start.given.map((d, i) => (d ? -1 : i)).filter((i) => i >= 0);
	const beside = await page.evaluate(() => document.querySelector('.sudoku-game').classList.contains('is-beside'));
	assert.ok(!beside, 'upright, the pad lies under the grid');
	const cell = empty[3];
	const box = await page.evaluate((c) => window.cellBox(c), cell);
	const write = async (digit, k) => {
		await page.evaluate((s) => window.penWrite(s), handwriting(pickClear(digit, k), box, k));
		await page.waitForTimeout(900);
		return (await page.evaluate(() => window.state())).entry[cell];
	};
	const first = await write(4, 1);
	// Written again after a pause, a digit takes the place of the one before.
	await page.waitForTimeout(800);
	const second = await write(8, 2);
	const strokes = await page.evaluate((c) => window.sudoku.game.puzzle.ink[c].length, cell);
	console.log(`wrote a 4 (read ${first}), then an 8 over it (read ${second}, ${strokes} stroke${strokes === 1 ? '' : 's'} kept)`);
	assert.equal(first, 4);
	assert.equal((await page.evaluate(() => window.state())).selected, cell, 'writing in a cell picks it');
	assert.equal(second, 8);
	// Undo brings back the 4 and its ink.
	await page.locator('button[aria-label="Undo"]').click();
	assert.equal((await page.evaluate(() => window.state())).entry[cell], 4);
	// Redo puts the 8 back, and undo takes it away again.
	await page.locator('button[aria-label="Redo"]').click();
	assert.equal((await page.evaluate(() => window.state())).entry[cell], 8);
	await page.locator('button[aria-label="Undo"]').click();
	assert.equal((await page.evaluate(() => window.state())).entry[cell], 4);
	// A scribble clears the cell.
	const scribble = [];
	for (let pass = 0; pass < 7; pass++) for (let k = 0; k <= 8; k++) scribble.push([box.x + box.w * (pass % 2 ? 0.85 - k * 0.09 : 0.13 + k * 0.09), box.y + box.h * (0.3 + pass * 0.06)]);
	await page.evaluate((s) => window.penWrite([s]), scribble);
	let now = await page.evaluate(() => window.state());
	assert.equal(now.entry[cell], 0);
	assert.ok(!now.inked.includes(cell), 'a scribble takes the ink away');
	console.log('a scribble cleared the cell');
	// A touch of the pencil's tip picks a cell; a palm landing just after the pencil does nothing.
	assert.equal((await page.evaluate(() => window.state())).selected, cell, 'the scribbled cell stays picked');
	await page.evaluate(() => window.sudoku.game.board.pick(null, false));
	await page.evaluate(([x, y]) => window.tap('pen', x, y), [box.x + box.w / 2, box.y + box.h / 2]);
	assert.equal((await page.evaluate(() => window.state())).selected, cell);
	const other = await page.evaluate((c) => window.cellBox(c), empty[10]);
	await page.evaluate(([x, y]) => window.tap('touch', x, y), [other.x + other.w / 2, other.y + other.h / 2]);
	assert.equal((await page.evaluate(() => window.state())).selected, cell, 'a palm must not move the pick');
	// A printed digit cannot be written over.
	const printed = start.given.findIndex((d) => d);
	const pbox = await page.evaluate((c) => window.cellBox(c), printed);
	await page.evaluate((s) => window.penWrite(s), handwriting(pickClear(5, 3), pbox, 3));
	now = await page.evaluate(() => window.state());
	assert.ok(!now.inked.includes(printed));
	// Some digits for the picture, one of them wrong and then checked.
	for (let k = 0; k < 14; k++) {
		const i = empty[5 + k * 2];
		const b = await page.evaluate((c) => window.cellBox(c), i);
		const digit = k === 6 ? (start.solution[i] % 9) + 1 : start.solution[i];
		await page.evaluate((s) => window.penWrite(s), handwriting(pickClear(digit, k + 20), b, k));
	}
	await page.waitForTimeout(900);
	await page.evaluate(() => [...document.querySelectorAll('.sudoku-top .sudoku-button')].find((b) => b.textContent === 'Check').click());
	await page.screenshot({ path: SHOTS + '/tablet-upright-dark.png' });
	console.log('replace, undo, pencil tap, palm and printed digits behave');

	// A finger held still picks the puzzle up and carries it; writing still lands in the right cell afterwards.
	await page.waitForTimeout(600);
	const spot = await page.evaluate((c) => window.cellBox(c), empty[40]);
	const fx = spot.x + spot.w / 2;
	const fy = spot.y + spot.h / 2;
	const before = await page.evaluate(() => window.state().selected);
	await page.evaluate(([x, y]) => window.touch('pointerdown', x, y), [fx, fy]);
	await page.waitForTimeout(450);
	await page.evaluate(([x, y]) => { window.touch('pointermove', x, y + 80); window.touch('pointerup', x, y + 80); }, [fx, fy]);
	const moved = await page.evaluate((c) => window.cellBox(c), empty[40]);
	console.log(`held and dragged 80 px down: the grid moved ${Math.round(moved.y - spot.y)} px`);
	assert.equal(Math.round(moved.y - spot.y), 80);
	assert.equal(await page.evaluate(() => window.state().selected), before, 'carrying the puzzle picks no cell');
	await page.evaluate((s) => window.penWrite(s), handwriting(pickClear(6, 2), moved, 2));
	await page.waitForTimeout(900);
	assert.equal((await page.evaluate(() => window.state())).entry[empty[40]], 6, 'after a move the pencil still writes where it points');
	// A quick swipe is not a hold, and a drag past the edge stops at the edge.
	await page.evaluate(([x, y]) => { window.touch('pointerdown', x, y); window.touch('pointermove', x + 60, y); window.touch('pointerup', x + 60, y); }, [moved.x + 5, moved.y + 5]);
	assert.equal(Math.round((await page.evaluate((c) => window.cellBox(c), empty[40])).x), Math.round(moved.x));
	await page.evaluate(([x, y]) => window.touch('pointerdown', x, y), [moved.x + 5, moved.y + 5]);
	await page.waitForTimeout(450);
	await page.evaluate(([x, y]) => { window.touch('pointermove', x, y + 3000); window.touch('pointerup', x, y + 3000); }, [moved.x + 5, moved.y + 5]);
	const kept = await page.evaluate(() => { const p = document.querySelector('.sudoku-pad').getBoundingClientRect(); return p.bottom <= window.innerHeight; });
	assert.ok(kept, 'the puzzle stays in the view');
	await page.screenshot({ path: SHOTS + '/tablet-moved.png' });
	await page.close();
}

// ---------------------------------------------------------------- a phone: finger and pad only

{
	const page = await open('?level=medium&marks=1', { width: 390, height: 760 }, 3);
	const start = await page.evaluate(() => window.state());
	const empty = start.given.map((d, i) => (d ? -1 : i)).filter((i) => i >= 0);
	const fits = await page.evaluate(() => {
		const g = document.querySelector('.sudoku-game').getBoundingClientRect();
		const b = document.querySelector('.sudoku-board').getBoundingClientRect();
		const p = document.querySelector('.sudoku-pad').getBoundingClientRect();
		const t = document.querySelector('.sudoku-top').getBoundingClientRect();
		return { ok: t.top >= 0 && p.bottom <= g.bottom && b.left >= 0 && b.right <= g.right, size: b.width, key: document.querySelector('.sudoku-key').getBoundingClientRect().width };
	});
	assert.equal(await page.locator('.sudoku-pad button[aria-label="Undo"]').count(), 1, 'under the grid, undo is with the pad');
	assert.ok(!(await page.locator('button[aria-label="Number pad"]').isVisible()), 'and the pad cannot be put away');
	console.log(`phone: grid ${fits.size} px, keys ${fits.key.toFixed(0)} px wide, everything on the screen: ${fits.ok}`);
	assert.ok(fits.ok);
	const enter = async (i, digit) => {
		const b = await page.evaluate((c) => window.cellBox(c), i);
		await page.evaluate(([x, y]) => window.tap('touch', x, y), [b.x + b.w / 2, b.y + b.h / 2]);
		await page.locator('.sudoku-key').nth(digit - 1).click();
	};
	for (const i of empty.slice(0, 18)) await enter(i, start.solution[i]);
	const wrongCell = empty[20];
	await enter(wrongCell, (start.solution[wrongCell] % 9) + 1);
	assert.equal(await page.locator('.sudoku-cell.is-wrong').count(), 1, 'with marks on, a wrong digit shows at once');
	await page.screenshot({ path: SHOTS + '/phone.png' });
	await page.locator('button[aria-label="Erase"]').click();
	assert.equal((await page.evaluate(() => window.state())).entry[wrongCell], 0);
	for (const i of empty.slice(18)) await enter(i, start.solution[i]);
	assert.notEqual((await page.evaluate(() => window.state())).solved, '');
	console.log('phone: solved with finger and pad');
	await page.close();
}

// ---------------------------------------------------------------- a still puzzle: nothing lights up

{
	const page = await open('?level=easy&still=1', { width: 1194, height: 834 }, 2);
	const start = await page.evaluate(() => window.state());
	const cell = start.given.indexOf(0);
	const box = await page.evaluate((c) => window.cellBox(c), cell);
	await page.evaluate((s) => window.penWrite(s), handwriting(pickClear(start.solution[cell], 1), box, 1));
	await page.waitForTimeout(900);
	assert.equal((await page.evaluate(() => window.state())).selected, cell);
	assert.equal(await page.locator('.sudoku-cell.is-selected, .sudoku-cell.is-peer, .sudoku-cell.is-same').count(), 0, 'written in, a still puzzle shows nothing');
	await page.locator('button[aria-label="Erase"]').click();
	assert.equal((await page.evaluate(() => window.state())).entry[cell], 0, 'the pad still works on the cell written in');
	await page.waitForTimeout(600);
	await page.evaluate(([x, y]) => window.tap('touch', x, y), [box.x + box.w / 2, box.y + box.h / 2]);
	assert.equal(await page.locator('.sudoku-cell.is-selected').count(), 1, 'tapped, the cell gets its ring');
	assert.equal(await page.locator('.sudoku-cell.is-peer, .sudoku-cell.is-same').count(), 0);
	console.log('still puzzle: no marks after writing, a ring only on a tapped cell');
	await page.close();
}

// ---------------------------------------------------------------- the picture another note shows

{
	const page = await open('?embed=1&level=easy', { width: 700, height: 460 }, 2);
	const size = await page.evaluate(() => document.querySelector('.sudoku-board').getBoundingClientRect().width);
	assert.ok(size > 300 && size <= 360);
	await page.screenshot({ path: SHOTS + '/embed.png' });
	await page.close();
}

await browser.close();
console.log(process.exitCode ? 'FAILED' : `all good; pictures in ${SHOTS}`);
