import { defineConfig } from '@playwright/test';

export default defineConfig({ testDir: 'test', testMatch: '*.window.ts', timeout: 60_000 });
