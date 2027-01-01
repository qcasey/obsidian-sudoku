#!/usr/bin/env node
// Bundle the dev harness: a puzzle in a bare browser page, no Obsidian.
//   node scripts/build-harness.mjs          build dev/harness.js once
//   node scripts/build-harness.mjs serve    build, watch and serve on http://localhost:4174/dev/harness.html
// Open dev/harness.html?dark=1&level=expert to vary the page.
import esbuild from 'esbuild';

const options = {
	entryPoints: ['dev/harness.ts'],
	bundle: true,
	format: 'iife',
	target: 'es2021',
	sourcemap: 'inline',
	outfile: 'dev/harness.js',
	logLevel: 'info',
};

if (process.argv[2] === 'serve') {
	const ctx = await esbuild.context(options);
	await ctx.watch();
	const { hosts, port } = await ctx.serve({ servedir: '.', port: 4174 });
	console.log(`http://${hosts[0] ?? 'localhost'}:${port}/dev/harness.html`);
} else {
	await esbuild.build(options);
}
