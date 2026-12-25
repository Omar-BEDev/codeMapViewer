import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';

const isWatch = process.argv.includes('--watch');
const isTests = process.argv.includes('--tests');

async function buildExtension() {
  const ctx = await esbuild.context({
    entryPoints: ['src/extension.ts'],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: 'dist/extension.js',
    external: ['vscode'],
    sourcemap: true,
    target: 'node18',
    logLevel: 'info',
  });

  if (isWatch) {
    await ctx.watch();
  } else {
    await ctx.rebuild();
    await ctx.dispose();
  }
}

async function buildTests() {
  const testDir = path.resolve('test');
  const outDir = path.resolve('out-test');
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });

  const entries = fs
    .readdirSync(testDir)
    .filter((f) => f.endsWith('.test.ts'))
    .map((f) => path.join('test', f));

  if (entries.length === 0) {
    return;
  }

  await esbuild.build({
    entryPoints: entries,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outdir: 'out-test',
    external: ['node:*'],
    target: 'node20',
    sourcemap: false,
    logLevel: 'info',
  });
}

if (isTests) {
  buildTests().catch((err) => {
    console.error(err);
    process.exit(1);
  });
} else {
  buildExtension().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
