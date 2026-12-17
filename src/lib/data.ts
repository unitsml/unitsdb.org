import fs from 'node:fs';
import path from 'node:path';

const DATA_DIR = path.resolve('src/data/unitsdb');

export interface Collection {
  key: string;
  route: string;
  file: string;
  label: string;
  singular: string;
  description: string;
}

export const COLLECTIONS: Collection[] = [
  { key: 'units', route: 'units', file: 'units', label: 'Units', singular: 'Unit', description: 'Units of measurement with symbols, identifiers, quantities and canonical conversions.' },
  { key: 'quantities', route: 'quantities', file: 'quantities', label: 'Quantities', singular: 'Quantity', description: 'Kinds of quantity, their dimensions and the units that measure them.' },
  { key: 'dimensions', route: 'dimensions', file: 'dimensions', label: 'Dimensions', singular: 'Dimension', description: 'Dimensional composition of the quantities in UnitsDB.' },
  { key: 'prefixes', route: 'prefixes', file: 'prefixes', label: 'Prefixes', singular: 'Prefix', description: 'Decimal and binary prefixes applied to units.' },
  { key: 'scales', route: 'scales', file: 'scales', label: 'Scales', singular: 'Scale', description: 'Scale types and their operation properties.' },
  { key: 'systems', route: 'systems', file: 'unit_systems', label: 'Unit systems', singular: 'Unit system', description: 'Unit systems and their member units.' },
  { key: 'currencies', route: 'currencies', file: 'currencies', label: 'Currencies', singular: 'Currency', description: 'ISO 4217 currency denominations and their minor-unit exponents.' },
];

export function readData<T>(file: string): T {
  return JSON.parse(fs.readFileSync(path.join(DATA_DIR, `${file}.json`), 'utf-8')) as T;
}

export function getMeta(): any { return readData('meta'); }
export function getStats(): any { return readData('stats'); }
export function getRemoved(): any[] { return readData('removed'); }

export function collectionByRoute(route: string): Collection {
  const found = COLLECTIONS.find((c) => c.route === route);
  if (!found) throw new Error(`unknown collection route: ${route}`);
  return found;
}

export function collectionByKey(key: string): Collection {
  const found = COLLECTIONS.find((c) => c.key === key);
  if (!found) throw new Error(`unknown collection key: ${key}`);
  return found;
}

export function collectionItems(collection: Collection): any[] {
  return readData<any[]>(collection.file);
}

export function slugifyId(id: string): string {
  return String(id).replace(/[^a-zA-Z0-9._-]/g, '_');
}

export function itemSlug(item: any): string {
  return item.slug ?? slugifyId(item.unitsml_id || item.id);
}

/** Map every identifier of every item in a collection to its item. */
export function identifierIndex(items: any[]): Map<string, any> {
  const map = new Map<string, any>();
  for (const item of items) {
    for (const id of [item.id, item.unitsml_id, ...(item.identifiers ?? []).map((i: any) => i.id)]) {
      if (id) map.set(id, item);
    }
  }
  return map;
}

export function displayName(item: any): string {
  return item.name ?? item.names?.[0]?.value ?? item.id;
}
