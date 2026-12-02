import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// `base: './'` zodat de pagina op elke plek kan staan, bijvoorbeeld onder
// /streepje/beheer/ op scoutingjwf.nl, zonder dat de paden aan één adres hangen.
export default defineConfig({
  base: './',
  plugins: [react()],
  server: { fs: { allow: ['..'] } },
  build: { outDir: 'dist', sourcemap: false },
});
