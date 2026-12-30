// Projects a UnitsDB data checkout into the site's data files and the static
// JSON / JSON-LD endpoints. The input defaults to ../unitsdb (the sibling
// checkout in the unitsml workspace); pass a directory as the first argument
// or set UNITSDB_DIR to override it.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import yaml from 'js-yaml';

const SITE_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const DATA_DIR = path.resolve(process.argv[2] || process.env.UNITSDB_DIR || path.join(SITE_ROOT, '..', 'unitsdb'));
const SRC_OUT = path.join(SITE_ROOT, 'src', 'data', 'unitsdb');
const PUBLIC_OUT = path.join(SITE_ROOT, 'public');
const REMOVED_MANIFEST = path.join(SITE_ROOT, 'config', 'removed-units.json');

const slugify = (id) => String(id).replace(/[^a-zA-Z0-9._-]/g, '_');
const firstIdentifierId = (identifiers) => identifiers?.[0]?.id ?? '?';
const findUnitsmlId = (identifiers) => identifiers?.find((i) => i.type === 'unitsml')?.id ?? null;
const firstName = (names) => names?.[0]?.value ?? '?';

function findYaml(name) {
  const fp = path.join(DATA_DIR, name);
  if (!fs.existsSync(fp)) throw new Error(`missing UnitsDB file: ${fp}`);
  return yaml.load(fs.readFileSync(fp, 'utf-8'));
}

function extractSymbols(symbols) {
  const result = {};
  if (!Array.isArray(symbols)) return result;
  for (const s of symbols) {
    for (const fmt of ['unicode', 'ascii', 'html', 'latex', 'id', 'mathml']) {
      if (s[fmt] !== undefined && s[fmt] !== null) result[fmt] = s[fmt];
    }
  }
  return result;
}

function firstSym(symbols) {
  return symbols.unicode ?? symbols.ascii ?? '';
}

function indexByIdentifiers(items) {
  const map = new Map();
  for (const item of items) {
    for (const id of [item.id, item.unitsml_id, ...(item.identifiers ?? []).map((i) => i.id)]) {
      if (id) map.set(id, item);
    }
  }
  return map;
}

function git(args) {
  try {
    const out = execFileSync('git', ['-C', DATA_DIR, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    return out || null;
  } catch {
    return null;
  }
}

const unitsData = findYaml('units.yaml');
const quantitiesData = findYaml('quantities.yaml');
const dimensionsData = findYaml('dimensions.yaml');
const prefixesData = findYaml('prefixes.yaml');
const scalesData = findYaml('scales.yaml');
const systemsData = findYaml('unit_systems.yaml');
const currenciesData = findYaml('currencies.yaml');

const files = [unitsData, quantitiesData, dimensionsData, prefixesData, scalesData, systemsData, currenciesData];
const schemaVersions = new Set(files.map((d) => d.schema_version));
if (schemaVersions.size !== 1) throw new Error(`schema_version mismatch: ${[...schemaVersions].join(', ')}`);
const schemaVersion = [...schemaVersions][0];

const DIM_KEYS = [
  'length', 'mass', 'time', 'electric_current',
  'thermodynamic_temperature', 'amount_of_substance',
  'luminous_intensity', 'plane_angle', 'currency',
];

// ── Prefixes ──
const prefixesOut = [];
const prefixByRawId = new Map();
for (const p of prefixesData.prefixes ?? []) {
  const identifiers = p.identifiers ?? [];
  const id = firstIdentifierId(identifiers);
  const unitsmlId = findUnitsmlId(identifiers);
  const sym = extractSymbols(p.symbols);
  const item = {
    id,
    unitsml_id: unitsmlId,
    slug: slugify(unitsmlId || id),
    name: firstName(p.names),
    names: (p.names ?? []).map((n) => ({ value: n.value ?? '', lang: n.lang ?? 'en' })),
    symbol: firstSym(sym),
    symbols: sym,
    base: p.base ?? 10,
    power: p.power ?? 0,
    value: (p.base ?? 10) ** (p.power ?? 0),
    factor: `${p.base ?? 10}^${p.power ?? 0}`,
    short: p.short ?? '',
    identifiers: identifiers.map((i) => ({ type: i.type ?? '', id: i.id ?? '' })),
    references: (p.references ?? []).map((r) => ({ type: r.type ?? '', authority: r.authority ?? '', uri: r.uri ?? '' })),
    units: [],
  };
  prefixesOut.push(item);
  for (const i of identifiers) if (i.id) prefixByRawId.set(i.id, item);
}

// ── Dimensions ──
const dimensionsOut = [];
const dimByRawId = new Map();
for (const d of dimensionsData.dimensions ?? []) {
  const identifiers = d.identifiers ?? [];
  const id = firstIdentifierId(identifiers);
  const unitsmlId = findUnitsmlId(identifiers);
  const components = [];
  for (const key of DIM_KEYS) {
    const comp = d[key];
    if (comp && (comp.power ?? 0) !== 0) {
      components.push({ key, symbol: comp.symbol ?? '', power: comp.power });
    }
  }
  const dimensionless = d.dimensionless === true;
  const expression = dimensionless ? '1' : (components.length ? components.map((c) => c.power === 1 ? c.symbol : `${c.symbol}${c.power}`).join('·') : '—');
  const item = {
    id,
    unitsml_id: unitsmlId,
    slug: slugify(unitsmlId || id),
    name: firstName(d.names),
    names: (d.names ?? []).map((n) => ({ value: n.value ?? '', lang: n.lang ?? 'en' })),
    short: d.short ?? '',
    expression,
    dimensionless,
    components,
    unit_count: 0,
    quantities: [],
    identifiers: identifiers.map((i) => ({ type: i.type ?? '', id: i.id ?? '' })),
    references: (d.references ?? []).map((r) => ({ type: r.type ?? '', authority: r.authority ?? '', uri: r.uri ?? '' })),
  };
  dimensionsOut.push(item);
  for (const i of identifiers) if (i.id) dimByRawId.set(i.id, item);
}
const dimInfoFor = (rawId) => {
  const d = rawId ? dimByRawId.get(rawId) : undefined;
  if (!d) return null;
  return { id: d.id, slug: d.slug, name: d.name, expression: d.expression, components: d.components, dimensionless: d.dimensionless, unit_count: d.unit_count };
};

// ── Quantities (first pass: names, type, dimension reference) ──
const quantitiesOut = [];
const qtyByRawId = new Map();
for (const q of quantitiesData.quantities ?? []) {
  const identifiers = q.identifiers ?? [];
  const id = firstIdentifierId(identifiers);
  const unitsmlId = findUnitsmlId(identifiers);
  const dimRef = q.dimension_reference?.id ?? null;
  const item = {
    id,
    unitsml_id: unitsmlId,
    slug: slugify(unitsmlId || id),
    name: firstName(q.names),
    names: (q.names ?? []).map((n) => ({ value: n.value ?? '', lang: n.lang ?? 'en' })),
    short: q.short ?? '',
    type: q.quantity_type ?? 'derived',
    dimension: dimInfoFor(dimRef),
    units: [],
    unit_count: 0,
    identifiers: identifiers.map((i) => ({ type: i.type ?? '', id: i.id ?? '' })),
    references: (q.references ?? []).map((r) => ({ type: r.type ?? '', authority: r.authority ?? '', uri: r.uri ?? '' })),
  };
  quantitiesOut.push(item);
  for (const i of identifiers) if (i.id) qtyByRawId.set(i.id, item);
}

// ── Scales ──
const scalesOut = [];
const scaleByRawId = new Map();
for (const s of scalesData.scales ?? []) {
  const identifiers = s.identifiers ?? [];
  const id = firstIdentifierId(identifiers);
  const unitsmlId = findUnitsmlId(identifiers);
  const description = (s.description ?? []).map((d) => typeof d === 'string' ? d : (d.value ?? ''));
  const item = {
    id,
    unitsml_id: unitsmlId,
    slug: slugify(unitsmlId || id),
    name: firstName(s.names),
    names: (s.names ?? []).map((n) => ({ value: n.value ?? '', lang: n.lang ?? 'en' })),
    short: s.short ?? '',
    properties: s.properties ?? {},
    operations: s.operations ?? null,
    description,
    unit_count: 0,
    identifiers: identifiers.map((i) => ({ type: i.type ?? '', id: i.id ?? '' })),
  };
  scalesOut.push(item);
  for (const i of identifiers) if (i.id) scaleByRawId.set(i.id, item);
}

// ── Unit systems ──
const systemsOut = [];
const systemByRawId = new Map();
for (const us of systemsData.unit_systems ?? []) {
  const identifiers = us.identifiers ?? [];
  const id = firstIdentifierId(identifiers);
  const unitsmlId = findUnitsmlId(identifiers);
  const info = {
    id,
    unitsml_id: unitsmlId,
    slug: slugify(unitsmlId || id),
    name: firstName(us.names),
    names: (us.names ?? []).map((n) => ({ value: n.value ?? '', lang: n.lang ?? 'en' })),
    short: us.short ?? id,
    acceptable: us.acceptable ?? null,
    unit_count: 0,
    base_units: us.base_units ?? [],
    identifiers: identifiers.map((i) => ({ type: i.type ?? '', id: i.id ?? '' })),
    references: (us.references ?? []).map((r) => ({ type: r.type ?? '', authority: r.authority ?? '', uri: r.uri ?? '' })),
  };
  systemsOut.push(info);
  for (const i of identifiers) if (i.id) systemByRawId.set(i.id, info);
  if (us.short && !systemByRawId.has(us.short)) systemByRawId.set(us.short, info);
}

// ── Unit lookup (for root-unit references) ──
const unitMetaByRawId = new Map();
for (const u of unitsData.units ?? []) {
  const identifiers = u.identifiers ?? [];
  const id = firstIdentifierId(identifiers);
  const unitsmlId = findUnitsmlId(identifiers);
  const sym = extractSymbols(u.symbols);
  const meta = {
    id,
    unitsml_id: unitsmlId,
    slug: slugify(unitsmlId || id),
    name: firstName(u.names),
    symbol: firstSym(sym),
  };
  for (const i of identifiers) if (i.id) unitMetaByRawId.set(i.id, meta);
}

// ── Units ──
const unitsOut = [];
for (const u of unitsData.units ?? []) {
  const identifiers = u.identifiers ?? [];
  const id = firstIdentifierId(identifiers);
  const unitsmlId = findUnitsmlId(identifiers);
  const sym = extractSymbols(u.symbols);
  const namesList = (u.names ?? []).map((n) => ({ value: n.value ?? '', lang: n.lang ?? 'en' }));

  let qtyRefs = u.quantity_references ?? u.quantity_reference ?? [];
  if (qtyRefs && !Array.isArray(qtyRefs)) qtyRefs = [qtyRefs];
  const quantities = [];
  for (const qr of qtyRefs ?? []) {
    const qid = qr?.id;
    const q = qid ? qtyByRawId.get(qid) : undefined;
    if (!q) continue;
    quantities.push({ id: q.id, unitsml_id: q.unitsml_id, slug: q.slug, name: q.name, type: q.type, primary: qr.primary === true });
  }

  // The dimension belongs to the primary quantity (unitsdb `primary: true`),
  // not to the first reference in file order.
  const primaryQref = (qtyRefs ?? []).find((qr) => qr?.primary === true) ?? (qtyRefs ?? [])[0];
  const explicitDim = u.dimension_reference?.id ? dimInfoFor(u.dimension_reference.id) : null;
  const dimension = explicitDim ?? (primaryQref?.id ? qtyByRawId.get(primaryQref.id)?.dimension ?? null : null);

  const scaleRef = u.scale_reference?.id ?? null;
  const scaleItem = scaleRef ? scaleByRawId.get(scaleRef) : undefined;
  const scaleInfo = scaleItem ? { id: scaleItem.id, slug: scaleItem.slug, name: scaleItem.name } : null;

  let sysRefs = u.unit_system_reference ?? [];
  if (sysRefs && !Array.isArray(sysRefs)) sysRefs = [sysRefs];
  const systems = [];
  for (const sr of sysRefs ?? []) {
    const sid = sr?.id;
    const sm = sid ? systemByRawId.get(sid) : undefined;
    if (sm && !systems.some((s) => s.id === sm.id)) {
      systems.push({ id: sm.id, unitsml_id: sm.unitsml_id, slug: sm.slug, name: sm.name, short: sm.short, acceptable: sm.acceptable });
    }
  }

  const rootUnitsRaw = u.root_units ?? u.si_derived_bases ?? null;
  let rootUnits = null;
  if (Array.isArray(rootUnitsRaw)) {
    rootUnits = rootUnitsRaw.map((ru) => {
      const unitRefId = ru.unit_reference?.id ?? null;
      const um = unitRefId ? unitMetaByRawId.get(unitRefId) : undefined;
      const unitInfo = um
        ? { id: um.id, unitsml_id: um.unitsml_id, slug: um.slug, name: um.name, symbol: um.symbol }
        : { id: unitRefId ?? '?', name: unitRefId ?? '?', symbol: '?' };
      const prefRefId = ru.prefix_reference?.id ?? null;
      const pm = prefRefId ? prefixByRawId.get(prefRefId) : undefined;
      const prefixInfo = pm ? { id: pm.id, name: pm.name, symbol: pm.symbol, slug: pm.slug } : null;
      return { power: ru.power ?? 1, unit: unitInfo, prefix: prefixInfo };
    });
  }

  const item = {
    id,
    unitsml_id: unitsmlId,
    slug: slugify(unitsmlId || id),
    name: firstName(u.names),
    names: namesList,
    symbols: sym,
    symbol_list: (u.symbols ?? []).map((s) => ({ id: s.id ?? '', unicode: s.unicode ?? null, ascii: s.ascii ?? null, latex: s.latex ?? null, html: s.html ?? null, mathml: s.mathml ?? null })),
    identifiers: identifiers.map((i) => ({ type: i.type ?? '', id: i.id ?? '' })),
    references: (u.references ?? []).map((r) => ({ type: r.type ?? '', authority: r.authority ?? '', uri: r.uri ?? '' })),
    short: u.short ?? '',
    root: u.root ?? false,
    composite: rootUnits !== null,
    status: u.status ?? null,
    canonical_conversion: u.canonical_conversion ?? null,
    logarithmic_conversion: u.logarithmic_conversion ?? null,
    quantities,
    dimension,
    scale: scaleInfo,
    systems,
    root_units: rootUnits,
  };
  unitsOut.push(item);
}

// Populate the reverse relations now that units exist.
for (const unit of unitsOut) {
  for (const q of unit.quantities) {
    const qItem = qtyByRawId.get(q.id);
    if (qItem && !qItem.units.some((u) => u.slug === unit.slug)) {
      qItem.units.push({ id: unit.id, unitsml_id: unit.unitsml_id, slug: unit.slug, name: unit.name, symbol: firstSym(unit.symbols) });
    }
  }
  for (const s of unit.systems) {
    const sItem = systemByRawId.get(s.id);
    if (sItem) sItem.unit_count += 1;
  }
  if (unit.scale) {
    const sItem = scaleByRawId.get(unit.scale.id);
    if (sItem) sItem.unit_count += 1;
  }
  if (unit.dimension) {
    const dItem = dimByRawId.get(unit.dimension.id);
    if (dItem) dItem.unit_count += 1;
  }
  for (const ru of unit.root_units ?? []) {
    if (ru.prefix) {
      const pItem = prefixByRawId.get(ru.prefix.id);
      if (pItem && !pItem.units.some((u) => u.slug === unit.slug)) {
        pItem.units.push({ id: unit.id, unitsml_id: unit.unitsml_id, slug: unit.slug, name: unit.name, symbol: firstSym(unit.symbols) });
      }
    }
  }
}
for (const q of quantitiesOut) {
  q.unit_count = q.units.length;
  if (q.dimension) {
    const dItem = dimByRawId.get(q.dimension.id);
    if (dItem && !dItem.quantities.some((x) => x.slug === q.slug)) {
      dItem.quantities.push({ id: q.id, unitsml_id: q.unitsml_id, slug: q.slug, name: q.name });
    }
  }
}

// ── Currencies ──
const currenciesOut = [];
for (const c of currenciesData.currencies ?? []) {
  const identifiers = c.identifiers ?? [];
  const id = firstIdentifierId(identifiers);
  const unitsmlId = findUnitsmlId(identifiers);
  currenciesOut.push({
    id,
    unitsml_id: unitsmlId,
    slug: slugify(unitsmlId || id),
    name: firstName(c.names),
    names: (c.names ?? []).map((n) => ({ value: n.value ?? '', lang: n.lang ?? 'en' })),
    minor_unit_exponent: c.minor_unit_exponent ?? null,
    status: c.status ?? null,
    identifiers: identifiers.map((i) => ({ type: i.type ?? '', id: i.id ?? '' })),
    quantity_references: c.quantity_references ?? [],
    unit_system_reference: c.unit_system_reference ?? [],
  });
}

// ── Removed units (resolving tombstones) ──
const removedManifest = fs.existsSync(REMOVED_MANIFEST) ? JSON.parse(fs.readFileSync(REMOVED_MANIFEST, 'utf-8')) : [];
const currentUnitIds = new Set(unitsOut.map((u) => u.unitsml_id));
const removedOut = [];
for (const r of removedManifest) {
  if (!r.id) throw new Error('removed-units.json: entry without id');
  if (currentUnitIds.has(r.id)) throw new Error(`removed-units.json: ${r.id} is still present in units.yaml`);
  const slug = slugify(r.id);
  const replacement = r.replaced_by ? unitMetaByRawId.get(r.replaced_by) : undefined;
  removedOut.push({
    id: r.id,
    slug,
    names: r.names ?? [],
    name: firstName(r.names),
    identifiers: r.identifiers ?? [{ type: 'unitsml', id: r.id }],
    symbols: r.symbols ?? {},
    status: r.status ?? 'deprecated',
    replaced_by: r.replaced_by ?? null,
    replacement: replacement
      ? { id: replacement.unitsml_id ?? replacement.id, slug: replacement.slug, url: `/units/${replacement.slug}/`, name: replacement.name }
      : null,
    removed_in: r.removed_in ?? null,
    reason: r.reason ?? null,
  });
}

// ── Stats and metadata ──
const stats = {
  units: unitsOut.length,
  quantities: quantitiesOut.length,
  dimensions: dimensionsOut.length,
  prefixes: prefixesOut.length,
  scales: scalesOut.length,
  unit_systems: systemsOut.length,
  currencies: currenciesOut.length,
  total: unitsOut.length + quantitiesOut.length + dimensionsOut.length + prefixesOut.length + scalesOut.length + systemsOut.length + currenciesOut.length,
  units_root: unitsOut.filter((u) => u.root).length,
  units_composite: unitsOut.filter((u) => u.composite).length,
  quantities_base: quantitiesOut.filter((q) => q.type === 'base').length,
  quantities_derived: quantitiesOut.filter((q) => q.type === 'derived').length,
  prefixes_decimal: prefixesOut.filter((p) => p.base === 10).length,
  prefixes_binary: prefixesOut.filter((p) => p.base === 2).length,
  currencies_active: currenciesOut.filter((c) => c.status === 'active').length,
  removed_units: removedOut.length,
};
const meta = {
  source: 'https://github.com/unitsml/unitsdb',
  schema_version: schemaVersion,
  version: schemaVersion,
  release: process.env.UNITSDB_RELEASE || git(['describe', '--tags', '--exact-match', 'HEAD']),
  commit: process.env.UNITSDB_COMMIT || git(['rev-parse', 'HEAD']),
  site: 'https://www.unitsdb.org',
};

const collections = {
  units: unitsOut,
  quantities: quantitiesOut,
  dimensions: dimensionsOut,
  prefixes: prefixesOut,
  scales: scalesOut,
  unit_systems: systemsOut,
  currencies: currenciesOut,
};
const routes = {
  units: 'units',
  quantities: 'quantities',
  dimensions: 'dimensions',
  prefixes: 'prefixes',
  scales: 'scales',
  unit_systems: 'systems',
  currencies: 'currencies',
};

function writeJson(root, rel, data) {
  const fp = path.join(root, rel);
  fs.mkdirSync(path.dirname(fp), { recursive: true });
  fs.writeFileSync(fp, `${JSON.stringify(data, null, 2)}\n`, 'utf-8');
}

// 1. Astro build data.
writeJson(SRC_OUT, 'meta.json', meta);
writeJson(SRC_OUT, 'stats.json', stats);
writeJson(SRC_OUT, 'removed.json', removedOut);
for (const [key, items] of Object.entries(collections)) writeJson(SRC_OUT, `${key}.json`, items);

// 2. Static collection JSON endpoints.
for (const [key, items] of Object.entries(collections)) writeJson(PUBLIC_OUT, `${key}.json`, items);
writeJson(PUBLIC_OUT, 'stats.json', stats);
writeJson(PUBLIC_OUT, 'removed-units.json', removedOut);
const fullIndex = { meta, stats, ...collections };
writeJson(PUBLIC_OUT, 'index.json', fullIndex);

// 3. Per-entity JSON endpoints.
for (const [key, items] of Object.entries(collections)) {
  const route = routes[key];
  for (const item of items) writeJson(PUBLIC_OUT, path.join(route, `${item.slug}.json`), item);
}
const currentUnitSlugs = new Set(unitsOut.map((u) => u.slug));
for (const removed of removedOut) {
  if (currentUnitSlugs.has(removed.slug)) throw new Error(`removed unit ${removed.id} collides with a current unit route`);
  writeJson(PUBLIC_OUT, path.join(routes.units, `${removed.slug}.json`), removed);
}

// 4. JSON-LD (canonical unitsdb.org URLs).
const BASE = 'https://www.unitsdb.org';
const CTX = `${BASE}/context.jsonld`;
const byIdentifier = {};
for (const [key, items] of Object.entries(collections)) {
  byIdentifier[key] = indexByIdentifiers(items);
}
const urlFor = (route, item) => `${BASE}/${route}/${item.slug}/`;
const refTo = (route, map, rawId, extra = {}) => {
  const item = rawId ? map.get(rawId) : undefined;
  return item ? { '@id': urlFor(route, item), name: item.name, ...extra } : { '@id': rawId };
};
const ldType = {
  units: 'Unit', quantities: 'Quantity', dimensions: 'Dimension',
  prefixes: 'Prefix', scales: 'Scale', unit_systems: 'UnitSystem',
  currencies: 'Currency',
};
function toLd(key, e) {
  const route = routes[key];
  const o = {
    '@context': CTX,
    '@id': urlFor(route, e),
    '@type': ldType[key],
    name: e.name,
    identifier: (e.identifiers ?? []).map((i) => ({ '@type': 'PropertyValue', propertyID: i.type, value: i.id })),
  };
  if (key === 'units') {
    if (e.symbols?.unicode) o.symbol = e.symbols.unicode;
    o.rootUnit = e.root;
    if (e.status) o.status = e.status;
    if (e.quantities?.length) o.quantityReference = e.quantities.map((q) => refTo('quantities', byIdentifier.quantities, q.id));
    if (e.dimension) o.dimensionReference = refTo('dimensions', byIdentifier.dimensions, e.dimension.id, { expression: e.dimension.expression });
    if (e.scale) o.scaleReference = refTo('scales', byIdentifier.scales, e.scale.id);
    if (e.systems?.length) o.unitSystemReference = e.systems.map((s) => refTo('systems', byIdentifier.unit_systems, s.id));
    if (e.root_units?.length) {
      o.rootUnits = e.root_units.map((ru) => {
        const entry = { power: ru.power, unitReference: refTo('units', byIdentifier.units, ru.unit.id, { symbol: ru.unit.symbol }) };
        if (ru.prefix) entry.prefixReference = refTo('prefixes', byIdentifier.prefixes, ru.prefix.id, { symbol: ru.prefix.symbol });
        return entry;
      });
    }
  } else if (key === 'quantities') {
    o.quantityType = e.type;
    if (e.dimension) o.dimensionReference = refTo('dimensions', byIdentifier.dimensions, e.dimension.id, { expression: e.dimension.expression });
  } else if (key === 'dimensions') {
    o.expression = e.expression;
    if (e.components?.length) o.dimensionalComposition = e.components;
    if (e.dimensionless) o.dimensionless = true;
  } else if (key === 'prefixes') {
    o.symbol = e.symbol; o.base = e.base; o.power = e.power; o.value = e.value;
  } else if (key === 'scales') {
    o.properties = e.properties;
  } else if (key === 'unit_systems') {
    o.short = e.short;
  } else if (key === 'currencies') {
    o.minorUnitExponent = e.minor_unit_exponent;
    if (e.status) o.status = e.status;
  }
  return o;
}
for (const [key, items] of Object.entries(collections)) {
  writeJson(PUBLIC_OUT, `${routes[key]}.jsonld`, { '@context': CTX, '@graph': items.map((e) => toLd(key, e)) });
}
writeJson(PUBLIC_OUT, 'unitsdb.jsonld', {
  '@context': CTX,
  '@graph': Object.entries(collections).flatMap(([key, items]) => items.map((e) => toLd(key, e))),
});

// 5. Global search index for the site.
const SEARCH_LABEL = { units: 'Unit', quantities: 'Quantity', dimensions: 'Dimension', prefixes: 'Prefix', scales: 'Scale', unit_systems: 'Unit system', currencies: 'Currency' };
const searchOut = [];
for (const [key, items] of Object.entries(collections)) {
  const route = routes[key];
  for (const item of items) {
    let symbol = '';
    if (key === 'units' || key === 'prefixes') symbol = item.symbols?.unicode ?? item.symbols?.ascii ?? item.symbol ?? '';
    else if (key === 'dimensions') symbol = item.expression ?? '';
    else if (key === 'quantities') symbol = item.unitsml_id ?? '';
    else if (key === 'currencies') symbol = item.status ?? '';
    else if (key === 'systems') symbol = item.short ?? '';
    else if (key === 'scales') symbol = item.unitsml_id ?? '';
    searchOut.push({ collection: route, label: SEARCH_LABEL[key], slug: item.slug, name: item.name, unitsml_id: item.unitsml_id ?? null, symbol, status: item.status ?? null });
  }
}
for (const removed of removedOut) {
  searchOut.push({ collection: 'units', label: 'Unit', slug: removed.slug, name: removed.name, unitsml_id: removed.id, symbol: removed.symbols?.unicode ?? removed.symbols?.ascii ?? '', status: removed.status });
}
fs.writeFileSync(path.join(PUBLIC_OUT, 'search.json'), JSON.stringify(searchOut), 'utf-8');

console.log(`projected UnitsDB ${meta.release ?? meta.commit ?? 'checkout'} (schema ${schemaVersion}): ${JSON.stringify(stats)}`);
