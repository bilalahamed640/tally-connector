import { cp, readFile, rm } from 'node:fs/promises';
import { build } from 'esbuild';

// The trial program is the only one that can write to Tally. The connector is built without that part.
const trial = process.argv.includes('--trial');
const shared = {
  bundle: true,
  logLevel: 'warning',
  target: 'es2023',
  define: { TRIAL: String(trial) },
  minifySyntax: true,
};
await rm('dist', { recursive: true, force: true });
await Promise.all([
  build({
    ...shared,
    entryPoints: { main: 'src/main.ts', preload: 'src/preload.ts' },
    platform: 'node',
    format: 'cjs',
    external: ['electron'],
    outdir: 'dist',
    outExtension: { '.js': '.cjs' },
  }),
  build({ ...shared, entryPoints: ['src/window/window.ts'], format: 'iife', outdir: 'dist' }),
  cp('src/window/window.html', 'dist/window.html'),
  cp('src/window/window.css', 'dist/window.css'),
  cp('icon.png', 'dist/icon.png'),
]);
const built = await readFile('dist/main.cjs', 'utf8');
if (built.includes('<TALLYREQUEST>Import') !== trial) {
  throw new Error('Only the trial program may be able to write to Tally');
}
