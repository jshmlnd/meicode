import { defineConfig } from '@playwright/test'

export default defineConfig({ testDir: 'e2e', globalSetup: './src/main/testTemp.ts', workers: 1, timeout: 60_000, expect: { timeout: 15_000 } })
