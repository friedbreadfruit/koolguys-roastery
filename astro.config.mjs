import { defineConfig } from 'astro/config';

// Static site. All live data comes from Supabase in the browser.
export default defineConfig({
  output: 'static',
  trailingSlash: 'always',
  build: { format: 'directory' },
});
