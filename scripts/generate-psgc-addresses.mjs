import { readFileSync, writeFileSync } from 'node:fs';

// Usage: node scripts/generate-psgc-addresses.mjs path/to/barangay_flat.json
// Dataset and attribution: docs/psgc-address-data.md
const source = process.argv[2];
if (!source) throw new Error('Provide the path to the PSGC barangay_flat.json snapshot.');

const rows = JSON.parse(readFileSync(source, 'utf8'));
const byCode = new Map(rows.map(row => [row.psgc_id, row]));
const regions = new Map();
const provinces = new Map();
const cities = new Map();
const collator = new Intl.Collator('en-PH', { numeric: true });
const byName = (first, second) => collator.compare(first.name, second.name);
const provinceTypes = ['province', 'special_geographic_area'];
const independentCityTypes = ['highly_urbanized_city', 'independent_component_city'];
const cityTypes = [...independentCityTypes, 'component_city', 'municipality'];

for (const row of rows.filter(row => row.type === 'region')) {
  regions.set(row.psgc_id, { code: row.psgc_id, name: row.name, provinces: [], cities: [] });
}
for (const row of rows.filter(row => provinceTypes.includes(row.type))) {
  const province = { code: row.psgc_id, name: row.name, cities: [] };
  provinces.set(row.psgc_id, province);
  regions.get(row.parent_psgc_id).provinces.push(province);
}
for (const row of rows.filter(row => cityTypes.includes(row.type))) {
  // The Isabela City grouping row has no barangays. Its city record is 0990101000.
  if (row.psgc_id === '0990100000') continue;
  const city = { code: row.psgc_id, name: row.name, barangays: [] };
  cities.set(row.psgc_id, city);
  const region = regions.get(row.psgc_id.slice(0, 2) + '00000000');
  const parent = independentCityTypes.includes(row.type) ? region : provinces.get(row.parent_psgc_id) ?? region;
  parent.cities.push(city);
}
for (const row of rows.filter(row => row.type === 'barangay')) {
  const parent = byCode.get(row.parent_psgc_id);
  const district = parent.type === 'submunicipality' ? parent : undefined;
  const city = cities.get(district?.parent_psgc_id ?? row.parent_psgc_id);
  const name = district ? row.name + ' (' + district.name + ')' : row.name;
  city.barangays.push({ code: row.psgc_id, name });
}

for (const region of regions.values()) {
  region.provinces.sort(byName);
  region.cities.sort(byName);
}
for (const province of provinces.values()) province.cities.sort(byName);
for (const city of cities.values()) city.barangays.sort(byName);

const orderedRegions = [...regions.values()].sort(byName);
const output = new URL('../src/features/enrollment/psgc-addresses.json', import.meta.url);
const serializedRegions = orderedRegions.map(region => JSON.stringify(region));
writeFileSync(output, '[\n' + serializedRegions.join(',\n') + '\n]\n');
