// Reading a handwritten digit.
//
// What was written in a cell is drawn to a small picture, 28 by 28, the way the digits
// the network learned from were drawn (dev/train/train.py, `picture`; keep the two in
// step), and a small network says which of 1 to 9 it is and how sure it is. It all runs
// here, on the device: about twenty thousand numbers (weights.ts) and a few loops.

import { WEIGHTS, type Layer } from './weights';

const SIDE = 28;
const BOX = 20;
const RADIUS = 1.2;

/** Below this the reader says it cannot tell, and the cell is left for the player to settle. */
export const SURE_ENOUGH = 0.6;

/**
 * Strokes are flat lists of numbers, `stride` to a point, x then y first (the ink in a
 * puzzle keeps pressure third). Units do not matter, only the shape; y grows downwards.
 */
function segments(strokes: number[][], stride: number): Float64Array | null {
	let minX = Infinity;
	let minY = Infinity;
	let maxX = -Infinity;
	let maxY = -Infinity;
	let total = 0;
	for (const s of strokes) {
		const n = Math.floor(s.length / stride);
		total += Math.max(n - 1, n ? 1 : 0);
		for (let i = 0; i < n; i++) {
			const x = s[i * stride] as number;
			const y = s[i * stride + 1] as number;
			if (x < minX) minX = x;
			if (x > maxX) maxX = x;
			if (y < minY) minY = y;
			if (y > maxY) maxY = y;
		}
	}
	if (!total) return null;
	const scale = BOX / Math.max(maxX - minX, maxY - minY, 1e-6);
	const midX = (minX + maxX) / 2;
	const midY = (minY + maxY) / 2;
	const segs = new Float64Array(total * 4);
	let at = 0;
	for (const s of strokes) {
		const n = Math.floor(s.length / stride);
		if (!n) continue;
		const px = (i: number): number => ((s[i * stride] as number) - midX) * scale + SIDE / 2;
		const py = (i: number): number => ((s[i * stride + 1] as number) - midY) * scale + SIDE / 2;
		if (n === 1) {
			segs.set([px(0), py(0), px(0), py(0)], at);
			at += 4;
		}
		for (let i = 0; i + 1 < n; i++) {
			segs.set([px(i), py(i), px(i + 1), py(i + 1)], at);
			at += 4;
		}
	}
	return segs;
}

function draw(segs: Float64Array, dx: number, dy: number): Float32Array {
	const img = new Float32Array(SIDE * SIDE);
	const reach = RADIUS + 0.5;
	for (let k = 0; k < segs.length; k += 4) {
		const ax = (segs[k] as number) + dx;
		const ay = (segs[k + 1] as number) + dy;
		const bx = (segs[k + 2] as number) + dx;
		const by = (segs[k + 3] as number) + dy;
		const abx = bx - ax;
		const aby = by - ay;
		const len = Math.max(abx * abx + aby * aby, 1e-9);
		const x0 = Math.max(0, Math.floor(Math.min(ax, bx) - reach));
		const x1 = Math.min(SIDE - 1, Math.ceil(Math.max(ax, bx) + reach));
		const y0 = Math.max(0, Math.floor(Math.min(ay, by) - reach));
		const y1 = Math.min(SIDE - 1, Math.ceil(Math.max(ay, by) + reach));
		for (let y = y0; y <= y1; y++) {
			for (let x = x0; x <= x1; x++) {
				const px = x + 0.5 - ax;
				const py = y + 0.5 - ay;
				const t = Math.min(1, Math.max(0, (px * abx + py * aby) / len));
				const ex = px - t * abx;
				const ey = py - t * aby;
				const v = reach - Math.sqrt(ex * ex + ey * ey);
				const i = y * SIDE + x;
				if (v > (img[i] as number)) img[i] = v > 1 ? 1 : v;
			}
		}
	}
	return img;
}

/** What was written, as the picture the network is shown: fitted to a 20 px box and centred by its weight. */
export function picture(strokes: number[][], stride: number): Float32Array | null {
	const segs = segments(strokes, stride);
	if (!segs) return null;
	const first = draw(segs, 0, 0);
	let mass = 0;
	let cx = 0;
	let cy = 0;
	for (let i = 0; i < first.length; i++) {
		const v = first[i] as number;
		mass += v;
		cx += v * ((i % SIDE) + 0.5);
		cy += v * (Math.floor(i / SIDE) + 0.5);
	}
	if (mass <= 0) return first;
	return draw(segs, SIDE / 2 - cx / mass, SIDE / 2 - cy / mass);
}

interface Ready {
	w: Float32Array;
	b: number[];
}

let net: Record<keyof typeof WEIGHTS, Ready> | null = null;

function unpack(layer: Layer): Ready {
	const text = atob(layer.w);
	const w = new Float32Array(text.length);
	for (let i = 0; i < text.length; i++) {
		const byte = text.charCodeAt(i);
		w[i] = (byte > 127 ? byte - 256 : byte) * layer.scale;
	}
	return { w, b: layer.b };
}

/** A layer of 5 by 5 filters, then only what is above zero, then the largest of each 2 by 2. */
function filters(input: Float32Array, side: number, chIn: number, layer: Ready): { out: Float32Array; side: number } {
	const chOut = layer.b.length;
	const size = side - 4;
	const half = size / 2;
	const out = new Float32Array(chOut * half * half);
	const full = new Float32Array(size * size);
	for (let o = 0; o < chOut; o++) {
		full.fill(layer.b[o] as number);
		for (let c = 0; c < chIn; c++) {
			const wAt = (o * chIn + c) * 25;
			const inAt = c * side * side;
			for (let ky = 0; ky < 5; ky++) {
				for (let kx = 0; kx < 5; kx++) {
					const w = layer.w[wAt + ky * 5 + kx] as number;
					if (w === 0) continue;
					for (let y = 0; y < size; y++) {
						const row = inAt + (y + ky) * side + kx;
						const to = y * size;
						for (let x = 0; x < size; x++) full[to + x] = (full[to + x] as number) + w * (input[row + x] as number);
					}
				}
			}
		}
		for (let y = 0; y < half; y++) {
			for (let x = 0; x < half; x++) {
				const a = y * 2 * size + x * 2;
				const m = Math.max(full[a] as number, full[a + 1] as number, full[a + size] as number, full[a + size + 1] as number);
				out[o * half * half + y * half + x] = m > 0 ? m : 0;
			}
		}
	}
	return { out, side: half };
}

function weigh(input: Float32Array, layer: Ready, positive: boolean): Float32Array {
	const n = layer.b.length;
	const width = input.length;
	const out = new Float32Array(n);
	for (let o = 0; o < n; o++) {
		let sum = layer.b[o] as number;
		const at = o * width;
		for (let i = 0; i < width; i++) sum += (layer.w[at + i] as number) * (input[i] as number);
		out[o] = positive && sum < 0 ? 0 : sum;
	}
	return out;
}

export interface Reading {
	/** 1 to 9: the likeliest digit, however unsure */
	digit: number;
	/** 0 to 1 */
	sure: number;
}

export function read(strokes: number[][], stride: number): Reading | null {
	const img = picture(strokes, stride);
	if (!img) return null;
	net ??= { c1: unpack(WEIGHTS.c1), c2: unpack(WEIGHTS.c2), f1: unpack(WEIGHTS.f1), f2: unpack(WEIGHTS.f2) };
	const a = filters(img, SIDE, 1, net.c1);
	const b = filters(a.out, a.side, net.c1.b.length, net.c2);
	const scores = weigh(weigh(b.out, net.f1, true), net.f2, false);
	let best = 0;
	for (let i = 1; i < scores.length; i++) if ((scores[i] as number) > (scores[best] as number)) best = i;
	let sum = 0;
	for (let i = 0; i < scores.length; i++) sum += Math.exp((scores[i] as number) - (scores[best] as number));
	return { digit: best + 1, sure: 1 / sum };
}

/** The digit written, or 0 when the reader is not sure enough to say. */
export function readDigit(strokes: number[][], stride: number): number {
	const r = read(strokes, stride);
	return r && r.sure >= SURE_ENOUGH ? r.digit : 0;
}

/**
 * Is this stroke a scribble, the way something is crossed out? It goes back and forth at
 * least five times and is far longer than anything it could be spelling.
 */
export function isScribble(stroke: number[], stride: number): boolean {
	const n = Math.floor(stroke.length / stride);
	if (n < 8) return false;
	let minX = Infinity;
	let minY = Infinity;
	let maxX = -Infinity;
	let maxY = -Infinity;
	let length = 0;
	for (let i = 0; i < n; i++) {
		const x = stroke[i * stride] as number;
		const y = stroke[i * stride + 1] as number;
		minX = Math.min(minX, x);
		maxX = Math.max(maxX, x);
		minY = Math.min(minY, y);
		maxY = Math.max(maxY, y);
		if (i) length += Math.hypot(x - (stroke[(i - 1) * stride] as number), y - (stroke[(i - 1) * stride + 1] as number));
	}
	const size = Math.max(maxX - minX, maxY - minY);
	if (size <= 0 || length < size * 4.5) return false;
	// Turns along one axis, counting only those that come back a fair way.
	const turns = (axis: number, span: number): number => {
		const slack = span * 0.25;
		if (slack <= 0) return 0;
		let count = 0;
		let dir = 0;
		let hi = stroke[axis] as number;
		let lo = hi;
		for (let i = 1; i < n; i++) {
			const v = stroke[i * stride + axis] as number;
			if (v > hi) hi = v;
			if (v < lo) lo = v;
			if (dir >= 0 && hi - v > slack) {
				if (dir > 0) count++;
				dir = -1;
				hi = lo = v;
			} else if (dir <= 0 && v - lo > slack) {
				if (dir < 0) count++;
				dir = 1;
				hi = lo = v;
			}
		}
		return count;
	};
	return Math.max(turns(0, maxX - minX), turns(1, maxY - minY)) >= 5;
}
