# Pencil Sudoku

An Obsidian plugin: sudoku to write in by hand. On a tablet you write the digits with a pencil, in the middle of the screen, and your handwriting stays as you wrote it. On a phone you tap a cell and a number. Each puzzle is a note, so it syncs like any other and a game begun on one device is carried on from another.

## Playing

- **New puzzle**: the grid icon in the ribbon, or the command *New puzzle*. Easy, Medium, Hard or Expert. *New* above a puzzle makes another of the same kind in its place.
- **Pencil**: write a digit in a cell. A moment after you lift, it is read, and the digit it was taken for shows small in the cell's corner (a red `?` if it could not be told). The cell you write in becomes the picked cell, so the pad is ready if it was misread. Write in the cell again to replace it. Scribble over a cell to clear it. A touch of the tip picks a cell.
- **Finger, mouse, keyboard**: pick a cell, then a digit on the pad (or type it; arrows move, Backspace clears, Ctrl/Cmd+Z undoes). A finger never writes, so a resting hand does nothing.
- **The pen** is Foolscap's fountain pen (its shaper and painter, unchanged), set for small digits: pressure 3, thinnest 40%, width smoothing 30%, motion smoothing 2, smooth without trailing, a medium tail. Its size (0.9 mm) and ink (navy) are settings.
- **Full screen**: the arrows beside *New*, or the command *Full screen on or off*. The app's tabs, bars and sidebars go; the arrows, Escape or leaving the puzzle bring them back.
- **Moving the puzzle**: hold a finger still on it for a moment, then drag. Grid and pad go together and stay in the view; let go near the middle and it centres again. Where you leave it is remembered on that device.
- **Appearance**: *Plain* follows your theme. *Paper* (in the settings) is a page from a puzzle book: warm paper with a grain, printed digits, and a grid whose lines waver a little. In a dark theme the page turns dark, with pale print.
- **Digit font**: the printed digits can be set in your theme's font, Helvetica, Avenir, a rounded face, a typewriter face or Times, in either appearance.
- **Title bar**: hidden on a tablet or computer, so only the tabs sit above the puzzle. *Title bar* in the settings brings it back. A phone always has it.
- **Highlights**: the picked cell's row, column and box are shaded and cells with the same digit tinted. *Still puzzle* in the settings turns all of it off, and the ring round a cell you have written in too: only a cell you tap shows a ring, for the pad.
- **Undo, redo, erase** are above the grid beside *Check* when the pad stands beside the grid, and head the pad when it lies under. Beside the grid the pad can be put away and brought back with the nine-keys button (remembered on that device).
- **Pinch** the grid with two fingers to make it larger or smaller; the *Grid size* setting follows.
- **Check** marks what is wrong so far and stays quiet otherwise. *Mark mistakes as I go* in the settings does it at once.
- **Continue the last unfinished puzzle** (command): for picking up on another device.
- A misread digit: tap the cell and use the pad.

The grid is a little larger than a puzzle in a printed book and no wider (468 points; *Grid size* in the settings). The pad stands beside the grid when there is room (a tablet on its side) and lies under it when there is not. The grid is in the middle either way.

## Puzzles

Made on the device; nothing is downloaded. Every puzzle has exactly one solution, and its level says the hardest step it needs:

| Level | Needs | Digits shown |
| --- | --- | --- |
| Easy | only singles (one place a digit can go, or one digit a cell can take) | about 38 |
| Medium | only singles | about 30 |
| Hard | pairs, and a digit held to one line of a box | 23 to 27 |
| Expert | triples, X-wings, swordfish or XY-wings | 23 to 28 |

No puzzle needs guessing. There are no corner notes.

## The note

New puzzles go in `Attachments/Sudoku` (a setting), named `Sudoku 2027-01-01 Expert`. The note has properties (`sudoku: true`, `difficulty`, `solved`) and one `sudoku` block holding the puzzle, what you have entered and your ink. Embed it like a picture, `![[Sudoku 2027-01-01 Expert]]`, and it is drawn as it stands; a tap opens it. *Open as Markdown* in the pane's menu shows the text.

To type a puzzle in from a book, make a note with `sudoku: true` in its properties and a `sudoku` block of nine rows of digits, with `.` or `0` for the empty cells.

## Reading handwriting

A small network (about 20,000 numbers, in `src/ink/weights.ts`) that runs on the device. It was trained by `dev/train/train.py` on MNIST and on the UCI *Pen-Based Recognition of Handwritten Digits* set (E. Alpaydin and F. Alimoglu, CC BY 4.0), whose pen paths are drawn to pictures the same way the plugin draws yours. On pen digits from 14 writers it never saw it reads 98.5% right, and 99.4% of those it is sure enough to answer. `tests/fixtures/digits.json` holds 450 of those digits.

## Working on it

```
npm run build      type-check, then bundle main.js
npm test           solver, puzzles, the note, the reader (tests/sudoku.test.ts)
npm run lint       eslint; two warnings are expected
npm run harness    bundle dev/harness.js: the game in a bare page, no Obsidian
node dev/check.mjs plays puzzles in headless Chrome with a made-up pencil (see its head)
```

`src/sudoku` is the solver and the maker of puzzles, `src/model` the puzzle and its note, `src/ink` the reader and the pen (`shaper.ts`, `painter.ts` and `pens.ts` are copies of Foolscap's: change them there first), `src/view` the grid and the pad (plain DOM), `src/obsidian` and `src/main.ts` the only parts that know about Obsidian.

A release is a git tag equal to the version number; pushing it runs `.github/workflows/release.yml`.
