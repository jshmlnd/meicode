import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    passWithNoTests: true,
    // Monaco imports CSS files, which only Vite can load.
    server: { deps: { inline: [/monaco-editor/] } }
  }
})
