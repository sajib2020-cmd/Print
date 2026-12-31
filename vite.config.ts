import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // Module worker for background removal needs ES output (dynamic imports inside worker).
  worker: { format: 'es' },
});
