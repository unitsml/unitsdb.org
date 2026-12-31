# unitsdb.org

The UnitsDB register website: <https://www.unitsdb.org>. The apex domain unitsdb.org redirects to www.unitsdb.org, and unitsdb.net forwards there.

The site is built from a tagged [UnitsDB](https://github.com/unitsml/unitsdb) data release and
publishes the register as browseable pages plus static JSON and JSON-LD endpoints at stable URLs.

## URL scheme

- `/` — home page and collection summary
- `/units/`, `/quantities/`, `/dimensions/`, `/prefixes/`, `/scales/`, `/systems/`, `/currencies/` —
  collection indexes
- `/<collection>/<slug>/` — entity pages (the slug is the UnitsML identifier with characters
  other than letters, digits, `.`, `_` and `-` replaced by `_`, for example `u:meter` → `u_meter`)
- `/<collection>/<slug>.json` — per-entity JSON
- `/units.json`, `/quantities.json`, `/dimensions.json`, `/prefixes.json`, `/scales.json`,
  `/unit_systems.json`, `/currencies.json`, `/index.json`, `/stats.json` — collection JSON
- `/units.jsonld`, `/<collection>.jsonld`, `/unitsdb.jsonld`, `/context.jsonld` — JSON-LD
- `/removed/` and `/removed-units.json` — deprecated/removed units

## Removed units

Removed units keep resolving pages at `/units/<slug>/` and `/units/<slug>.json`. The manifest is
`config/removed-units.json`; each entry records the identifier, status, removal release, reason
and optional `replaced_by` identifier. The projector refuses a manifest entry whose identifier
is still present in the current units data.

## Development

The projector reads a UnitsDB checkout from `UNITSDB_DIR` (default `../unitsdb`, the sibling
checkout in the unitsml workspace):

```sh
npm install
npm run data        # or: node scripts/project-unitsdb.mjs /path/to/unitsdb
npm run dev
npm run build
```

`npm run build` runs the projector and then the Astro static build. Generated data lives in
`src/data/unitsdb/` and generated JSON endpoints in `public/`; both are gitignored.

The GitHub Pages workflow checks out the `v2.2.13` release of `unitsml/unitsdb` into
`unitsdb-data` and projects it at build time. Update `UNITSDB_REF` in
`.github/workflows/pages.yml` when a new UnitsDB data release is published.
