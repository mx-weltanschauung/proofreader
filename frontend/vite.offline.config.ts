import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { defineConfig } from 'vite';

const resolve = createRequire(import.meta.url).resolve;

export default defineConfig({
  base: './',
  publicDir: false,
  build: {
    // Сохраняем набор целевых браузеров из Vite 5.
    target: ['es2020', 'edge88', 'firefox78', 'chrome87', 'safari14'],
    outDir: 'dist-offline',
    assetsInlineLimit: 0,
    cssCodeSplit: false,
    modulePreload: false,
    rollupOptions: {
      input: 'src/offline/main.ts',
      output: {
        format: 'iife',
        entryFileNames: 'reader.js',
        assetFileNames: (asset) =>
          asset.name === 'style.css' ? 'reader.css' : 'fonts/[name][extname]',
      },
    },
  },
  plugins: [
    {
      name: 'offline-font-licenses',
      buildStart() {
        for (const font of ['literata', 'fira-sans', 'andika']) {
          this.emitFile({
            type: 'asset',
            fileName: `LICENSE-${font}.txt`,
            source: readFileSync(resolve(`@fontsource/${font}/LICENSE`)),
          });
        }
      },
    },
  ],
});
