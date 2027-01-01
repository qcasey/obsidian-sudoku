#!/usr/bin/env node
// Bundle tests/sudoku.test.ts and run it with Node's own test runner. No extra dependencies.
import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import esbuild from 'esbuild';

const out = join(mkdtempSync(join(tmpdir(), 'sudoku-')), 'sudoku.test.mjs');
await esbuild.build({ entryPoints: ['tests/sudoku.test.ts'], bundle: true, platform: 'node', format: 'esm', outfile: out, logLevel: 'warning' });
process.exit(spawnSync(process.execPath, ['--test', out], { stdio: 'inherit' }).status ?? 1);
