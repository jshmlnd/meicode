import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: { alias: { '@': resolve('src/renderer') } },
  test: {
    include: ['src/**/*.test.ts'],
    passWithNoTests: true,
    globalSetup: 'src/main/testTemp.ts',
    // Monaco imports CSS files, which only Vite can load.
    server: { deps: { inline: [/monaco-editor/] } }
  }
})
