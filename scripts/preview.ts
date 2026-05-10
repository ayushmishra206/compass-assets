/**
 * Generate a local HTML page that lays out every photo in scenes/manifest.v1.json
 * grouped by mood, so you can eyeball the curation before pushing.
 *
 * Usage:  pnpm preview  →  opens .preview/index.html
 */

import { writeFile, mkdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

type Mood = 'dawn' | 'fog' | 'ocean' | 'alpine' | 'desert';
type WxAffinity = 'clear' | 'cloudy' | 'rain' | 'snow' | 'fog' | 'storm';

interface Scene {
  id: string;
  url: string;
  photographer: string;
  attribution: string;
  mood: Mood;
  weather: WxAffinity[];
  sha256: string;
  blurhash?: string;
}

interface SceneManifest {
  version: 1;
  generatedAt: string;
  scenes: Scene[];
}

const ROOT = dirname(fileURLToPath(import.meta.url));
const MANIFEST_PATH = join(ROOT, '..', 'scenes', 'manifest.v1.json');
const OUT_DIR = join(ROOT, '..', '.preview');
const OUT_PATH = join(OUT_DIR, 'index.html');

async function main(): Promise<void> {
  const manifest = JSON.parse(await readFile(MANIFEST_PATH, 'utf8')) as SceneManifest;
  const moods: Mood[] = ['dawn', 'fog', 'ocean', 'alpine', 'desert'];

  const sections = moods
    .map((mood) => {
      const items = manifest.scenes
        .filter((s) => s.mood === mood)
        .map(
          (s) => `
        <figure>
          <img src="${s.url}" alt="" loading="lazy" />
          <figcaption>
            <strong>${s.photographer}</strong>
            <span>${s.weather.join(', ')}</span>
            <code>${s.id}</code>
          </figcaption>
        </figure>`,
        )
        .join('');
      return `<section><h2>${mood}</h2><div class="grid">${items}</div></section>`;
    })
    .join('');

  const html = `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8" />
<title>Compass scene preview</title>
<style>
  :root { color-scheme: dark; }
  body { font: 14px/1.5 ui-sans-serif, system-ui, sans-serif; background: #0b0b0d; color: #ddd; margin: 2rem; }
  h1 { font-weight: 500; }
  h2 { margin-top: 2rem; text-transform: capitalize; opacity: 0.85; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(360px, 1fr)); gap: 1rem; }
  figure { margin: 0; background: #15151a; border-radius: 6px; overflow: hidden; }
  img { display: block; width: 100%; aspect-ratio: 16/9; object-fit: cover; }
  figcaption { display: flex; justify-content: space-between; gap: 0.5rem; padding: 0.5rem 0.75rem; font-size: 12px; opacity: 0.8; }
  code { font: 11px ui-monospace, monospace; opacity: 0.5; }
</style>
</head><body>
<h1>Compass scenes — ${manifest.scenes.length} photos · generated ${manifest.generatedAt}</h1>
${sections}
</body></html>`;

  await mkdir(OUT_DIR, { recursive: true });
  await writeFile(OUT_PATH, html);
  console.log(`Open file://${OUT_PATH}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
