import { defineConfig, globalIgnores } from 'eslint/config'
import obsidianmd from 'eslint-plugin-obsidianmd'

export default defineConfig([
  globalIgnores(['node_modules', 'dist', 'build', 'macos', 'scripts', 'test', '**/*.mjs', 'vite.config.ts', 'dev']),
  ...obsidianmd.configs.recommended,
  {
    languageOptions: {
      parserOptions: { projectService: { allowDefaultProject: ['eslint.config.*'] } },
    },
  },
])
