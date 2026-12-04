import { defineConfig } from 'tsup'

export default defineConfig({
  entry: { 入口: '入口.ts' },
  outDir: '产物',
  format: ['esm'],
  target: 'node20',
  platform: 'node',
  sourcemap: true,
  clean: true,
  treeshake: true,
  noExternal: [/^@deepseek-ai\//, 'zod'],
})
