// @ts-check
import js from '@eslint/js'
import globals from 'globals'
import tseslint from 'typescript-eslint'
import pluginVue from 'eslint-plugin-vue'

export default tseslint.config(
  { ignores: ['**/node_modules/**', '**/dist/**', '**/.nuxt/**', '**/.nuxt-demo/**', '**/.output/**', '**/.output-demo/**', '**/playwright-report/**', '**/test-results/**', '**/target/**', '**/coverage/**', '**/src-tauri/gen/**'] },
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }],
    },
  },
  {
    // The core stays platform-free: no Node, Tauri or Vue imports.
    files: ['packages/core/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [
          { group: ['node:*', 'fs', 'path', 'os', 'child_process'], message: 'core must not import Node built-ins; use a port.' },
          { group: ['@tauri-apps/*', 'vue', 'nuxt', '#*', '@backlog-exorcist/adapters*'], message: 'core must not import UI or platform code.' },
        ],
      }],
    },
  },
  // Vue SFCs: Vue rules plus syntax-level TS rules. Type-aware linting of .vue files would need the
  // Vue language plugin in the TS server; `vue-tsc` (pnpm typecheck) covers the types instead.
  ...pluginVue.configs['flat/recommended'],
  {
    files: ['**/*.vue'],
    extends: [tseslint.configs.disableTypeChecked],
    languageOptions: {
      parserOptions: { parser: tseslint.parser, extraFileExtensions: ['.vue'], sourceType: 'module' },
      globals: globals.browser,
    },
    rules: {
      // Nuxt auto-imports (ref, computed, useToast, …) are globals the linter can't see; vue-tsc checks them.
      'no-undef': 'off',
      'vue/max-attributes-per-line': 'off',
      'vue/singleline-html-element-content-newline': 'off',
    },
  },
  {
    // Nuxt routes and the root component are named by file convention.
    files: ['apps/desktop/app/pages/**/*.vue', 'apps/desktop/app/app.vue'],
    rules: { 'vue/multi-word-component-names': 'off' },
  },
  {
    files: ['**/*.js', '*.config.ts', 'packages/*/vitest.config.ts', 'scripts/vitest.config.ts'],
    extends: [tseslint.configs.disableTypeChecked],
    languageOptions: { globals: globals.node },
  },
)
