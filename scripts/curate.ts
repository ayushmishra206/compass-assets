/**
 * Curate the Compass Stage scene manifest from Unsplash.
 *
 * For each mood, search Unsplash, fetch the top N landscape-orientation photos,
 * download bytes once to compute sha256, classify weather affinities from the
 * photo's tags + alt_description, and emit scenes/manifest.v1.json.
 *
 * Triggers Unsplash's /photos/:id/download endpoint per their API guidelines:
 *   https://help.unsplash.com/en/articles/2511245-unsplash-api-guidelines
 *
 * Usage:
 *   UNSPLASH_ACCESS_KEY=xxx pnpm curate
 *   UNSPLASH_ACCESS_KEY=xxx pnpm curate -- --per-mood 12   # override count
 */

import { createHash } from 'node:crypto';
import { writeFile, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

// ── Schema (mirrors packages/core/src/scenes/types.ts) ────────────────────────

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

// ── Config ────────────────────────────────────────────────────────────────────

const MOOD_QUERIES: Record<Mood, string> = {
  dawn: 'sunrise dawn mist landscape',
  fog: 'fog forest mist morning',
  ocean: 'ocean coast seascape waves',
  alpine: 'alpine mountain peak snow',
  desert: 'desert dunes sunset warm',
};

// Photo URL transform: Unsplash Imgix params for a fullscreen background.
// Documented under "Hotlinking" in their API guidelines.
const PHOTO_PARAMS = 'w=2400&q=80&fm=jpg&fit=max&auto=format';

const UTM_PARAMS = 'utm_source=compass&utm_medium=referral';

const ROOT = dirname(fileURLToPath(import.meta.url));
const OUT_PATH = join(ROOT, '..', 'scenes', 'manifest.v1.json');

const args = parseArgs(process.argv.slice(2));
const PER_MOOD = args.perMood ?? 10;

// ── Unsplash API types (subset) ───────────────────────────────────────────────

interface UnsplashPhoto {
  id: string;
  alt_description: string | null;
  description: string | null;
  blur_hash: string | null;
  urls: { raw: string; full: string; regular: string };
  links: { download_location: string };
  user: { name: string; username: string; links: { html: string } };
  tags?: { title: string }[];
}

interface UnsplashSearchResponse {
  total: number;
  total_pages: number;
  results: UnsplashPhoto[];
}

// ── Main ──────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  const key = await loadAccessKey();
  if (!key) {
    console.error(
      'UNSPLASH_ACCESS_KEY missing.\n' +
        '  Set in environment, or copy .env.example to .env.local and fill it in.',
    );
    process.exit(1);
  }

  const moods = Object.keys(MOOD_QUERIES) as Mood[];
  const allScenes: Scene[] = [];

  for (const mood of moods) {
    const query = MOOD_QUERIES[mood];
    console.log(`\n─── ${mood} ───`);
    const photos = await searchUnsplash(key, query, PER_MOOD);
    console.log(`  ${photos.length} candidates`);

    for (const photo of photos) {
      try {
        const scene = await materializeScene(key, photo, mood);
        allScenes.push(scene);
        console.log(`  ✓ ${photo.id}  ${scene.weather.join(',').padEnd(20)}  ${scene.photographer}`);
      } catch (err) {
        console.warn(`  ✗ ${photo.id}  ${(err as Error).message}`);
      }
    }
  }

  for (const mood of moods) {
    if (!allScenes.some((s) => s.mood === mood)) {
      throw new Error(
        `mood "${mood}" has zero scenes after curation; the picker will throw at runtime`,
      );
    }
  }

  const manifest: SceneManifest = {
    version: 1,
    generatedAt: new Date().toISOString(),
    scenes: allScenes,
  };

  await writeFile(OUT_PATH, JSON.stringify(manifest, null, 2) + '\n');
  console.log(`\nWrote ${allScenes.length} scenes to ${OUT_PATH}`);
  console.log(`Size: ${(JSON.stringify(manifest).length / 1024).toFixed(1)} KB`);
}

// ── Unsplash calls ────────────────────────────────────────────────────────────

async function searchUnsplash(
  key: string,
  query: string,
  perPage: number,
): Promise<UnsplashPhoto[]> {
  const url = new URL('https://api.unsplash.com/search/photos');
  url.searchParams.set('query', query);
  url.searchParams.set('per_page', String(perPage));
  url.searchParams.set('orientation', 'landscape');
  url.searchParams.set('content_filter', 'high');

  const res = await fetch(url, { headers: { Authorization: `Client-ID ${key}` } });
  if (!res.ok) throw new Error(`Unsplash search failed: ${res.status} ${await res.text()}`);
  const json = (await res.json()) as UnsplashSearchResponse;
  return json.results;
}

/**
 * Per Unsplash API guidelines, hit /photos/:id/download (the download_location
 * tracking link) whenever a photo is "served" to a user. We fire it once per
 * curation as the manifest itself is what we serve.
 */
async function triggerDownload(key: string, downloadLocation: string): Promise<void> {
  const res = await fetch(downloadLocation, { headers: { Authorization: `Client-ID ${key}` } });
  if (!res.ok) {
    console.warn(`  download trigger failed (${res.status}) — continuing`);
  }
}

async function materializeScene(
  key: string,
  photo: UnsplashPhoto,
  mood: Mood,
): Promise<Scene> {
  await triggerDownload(key, photo.links.download_location);

  const url = `${photo.urls.raw}&${PHOTO_PARAMS}`;
  const sha256 = await fetchSha256(url);

  const photographer = photo.user.name;
  const attribution = `${photo.user.links.html}?${UTM_PARAMS}`;

  return {
    id: photo.id,
    url,
    photographer,
    attribution,
    mood,
    weather: classifyWeather(photo),
    sha256,
    ...(photo.blur_hash ? { blurhash: photo.blur_hash } : {}),
  };
}

async function fetchSha256(url: string): Promise<string> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`photo fetch failed: ${res.status}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  return createHash('sha256').update(bytes).digest('hex');
}

// ── Weather classification ────────────────────────────────────────────────────

const AFFINITY_KEYWORDS: Record<WxAffinity, RegExp> = {
  clear: /\b(clear|sunny|sun|blue ?sky|bright|sunlit|sunshine)\b/i,
  cloudy: /\b(cloud|overcast|grey ?sky|gray ?sky)\b/i,
  rain: /\b(rain|wet|drizzle|shower|rainy)\b/i,
  snow: /\b(snow|snowy|winter|frost|ice|frozen)\b/i,
  fog: /\b(fog|mist|misty|foggy|haze|hazy)\b/i,
  storm: /\b(storm|stormy|thunder|lightning)\b/i,
};

function classifyWeather(photo: UnsplashPhoto): WxAffinity[] {
  const haystack = [
    photo.alt_description ?? '',
    photo.description ?? '',
    ...(photo.tags?.map((t) => t.title) ?? []),
  ]
    .join(' ')
    .toLowerCase();

  const matches = (Object.entries(AFFINITY_KEYWORDS) as [WxAffinity, RegExp][])
    .filter(([, re]) => re.test(haystack))
    .map(([k]) => k);

  if (matches.length === 0) return ['clear', 'cloudy'];
  return matches;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

async function loadAccessKey(): Promise<string | null> {
  if (process.env.UNSPLASH_ACCESS_KEY) return process.env.UNSPLASH_ACCESS_KEY;
  const envFile = join(ROOT, '..', '.env.local');
  if (!existsSync(envFile)) return null;
  const contents = await readFile(envFile, 'utf8');
  for (const line of contents.split('\n')) {
    const m = line.match(/^UNSPLASH_ACCESS_KEY\s*=\s*(.+)$/);
    if (m) return m[1]!.trim().replace(/^["']|["']$/g, '');
  }
  return null;
}

function parseArgs(argv: string[]): { perMood?: number } {
  const out: { perMood?: number } = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--per-mood' && argv[i + 1]) {
      out.perMood = Number.parseInt(argv[i + 1]!, 10);
      i++;
    }
  }
  return out;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
