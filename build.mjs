// Copies the website into "dist" and minifies your own JS and CSS.
// File names and shared function names stay the same, so pages keep working.
import { readdir, mkdir, copyFile, readFile, writeFile, rm } from 'node:fs/promises';
import { join, extname } from 'node:path';
import { transform } from 'esbuild';

const OUT = 'dist';
const SKIP = new Set(['.git', '.github', '.vercel', 'node_modules', OUT, 'tests', 'skills', 'worker',
  'build.mjs', 'package.json', 'package-lock.json', 'wrangler.jsonc', 'middleware.ts',
  'vercel.json', '.vercelignore', '.gitignore', 'STORAGE_SETUP.md']);

async function build(dir = '.') {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (dir === '.' && SKIP.has(entry.name)) continue;
    const from = join(dir, entry.name);
    const to = join(OUT, from);
    if (entry.isDirectory()) { await build(from); continue; }
    await mkdir(join(OUT, dir), { recursive: true });
    const ext = extname(from);
    const isVendor = from.startsWith('vendor') || from.includes('.min.');
    if ((ext === '.js' || ext === '.css') && !isVendor) {
      const source = await readFile(from, 'utf8');
      const result = await transform(source, { loader: ext.slice(1), minify: true, charset: 'utf8' });
      await writeFile(to, result.code);
    } else {
      await copyFile(from, to);
    }
  }
}

await rm(OUT, { recursive: true, force: true });
await build();
console.log('Build complete');
