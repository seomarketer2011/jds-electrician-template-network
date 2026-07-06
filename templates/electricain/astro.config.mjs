import { defineConfig } from 'astro/config';
import tailwind from "@astrojs/tailwind";
import critters from "astro-critters";

export default defineConfig({
  integrations: [tailwind(), critters()],
  output: 'static',
  build: {
    compressHTML: true,
  },
});
