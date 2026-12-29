import { cp, rm } from 'node:fs/promises';
import { build } from 'esbuild';

const shared = { bundle: true, logLevel: 'warning', target: 'es2023' };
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
