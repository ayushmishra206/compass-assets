# compass-assets

Static asset CDN for the [Compass](https://github.com/ayushmishra206/compass) browser extension.

Serves the Stage scene manifest at:

```
https://ayushmishra206.github.io/compass-assets/scenes/manifest.v1.json
```

(Eventually moves to `https://assets.compassdash.com/scenes/manifest.v1.json` once that domain is wired up.)

## What lives here

- `scenes/manifest.v1.json` — curated Unsplash photo IDs, photographer attribution, weather affinities, and SHA-256 of photo bytes. Schema mirrors `packages/core/src/scenes/types.ts` in the extension repo.
- `scripts/curate.ts` — fetches photos from Unsplash and emits the manifest.
- `scripts/preview.ts` — renders a local HTML grid of the curated photos for visual review.
- `index.html` — bare landing page so the root URL doesn't 404.

Photos are **never re-hosted** here. The manifest only stores `images.unsplash.com` URLs; the extension hotlinks them at render time, per [Unsplash's API guidelines](https://help.unsplash.com/en/articles/2511245-unsplash-api-guidelines).

## Setup

```bash
pnpm install
cp .env.example .env.local
# paste your Unsplash Access Key into .env.local
```

Get an Unsplash key: <https://unsplash.com/developers> → New Application → copy the **Access Key**. Demo tier (50 req/hour) is plenty for one curation run.

## Re-curate the manifest

```bash
pnpm curate                  # default 10 photos per mood (50 total)
pnpm curate -- --per-mood 6  # smaller batch
```

The script:
1. Searches Unsplash with one query per mood (`dawn`, `fog`, `ocean`, `alpine`, `desert`).
2. For each candidate, fires the `/photos/:id/download` tracking endpoint per Unsplash terms.
3. Downloads photo bytes once to compute SHA-256 (manifest cache key).
4. Classifies weather affinities (`clear`, `cloudy`, `rain`, `snow`, `fog`, `storm`) by regex over tags + alt-text. Defaults to `[clear, cloudy]` if no match.
5. Emits `scenes/manifest.v1.json` (≈30 KB, pretty-printed for diff readability).

If a mood ends up with zero scenes, the script throws — the picker requires ≥1 photo per mood.

## Eyeball the curation

```bash
pnpm preview
# open file://<repo>/.preview/index.html
```

Grid view of every curated photo, grouped by mood, with photographer + affinity labels. Useful before committing the manifest.

## Publishing

GitHub Pages serves this repo. Settings → Pages → Source: `main` / root.

To deploy a new manifest: commit `scenes/manifest.v1.json` and push to `main`. Pages republishes within a minute or two.

## Unsplash compliance

- Hotlinking only — never mirror photo bytes onto this CDN.
- Photographer attribution rendered in the extension UI as `<photographer> · <attribution>`, with `?utm_source=compass&utm_medium=referral` appended to profile links.
- Each curation run hits the per-photo download tracking endpoint.

## Future: custom domain

When `assets.compassdash.com` is registered:

1. Add a `CNAME` file in this repo containing `assets.compassdash.com`.
2. In Cloudflare DNS (or whichever provider), add `CNAME assets → ayushmishra206.github.io`.
3. GitHub Pages → Settings → Pages → Custom domain: `assets.compassdash.com` → Enforce HTTPS.
4. Flip `SCENE_MANIFEST_URL` in `apps/extension/entrypoints/offscreen/main.ts` back to the custom domain.
