import {defineConfig} from 'tsdown';

export default defineConfig({
  entry: ['src/index.ts'],
  format: 'esm',
  platform: 'node',
  target: 'node22',
  outDir: '../../../dist/dsh-plugin-exam/lib',
  clean: true,
  dts: false,
  outExtensions: () => ({js: '.mjs'}),
});
