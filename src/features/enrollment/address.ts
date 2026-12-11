import psgc from './psgc-addresses.json';

type LocationOption = { code: string; name: string };
export type AddressPart = 'region' | 'province' | 'city' | 'barangay';
export type AddressSelection = Record<AddressPart, string>;
type AddressField = { key: AddressPart; label: string; options: LocationOption[] };

export const addressParts: AddressPart[] = ['region', 'province', 'city', 'barangay'];
export const outsidePhilippines = 'outside-philippines';
const noProvince = 'no-province';
const regionOptions = [
  ...psgc.map(({ code, name }) => ({ code, name })),
  { code: outsidePhilippines, name: 'Outside the Philippines' },
];

export function addressFieldsFor(selection: AddressSelection): AddressField[] {
  const fields: AddressField[] = [{ key: 'region', label: 'Region', options: regionOptions }];
  if (selection.region === outsidePhilippines) return fields;

  const region = psgc.find(region => region.code === selection.region);
  const province = region?.provinces.find(province => province.code === selection.province);
  const provinces = region?.provinces ?? [];
  if (provinces.length) {
    fields.push({
      key: 'province',
      label: 'Province',
      options: region?.cities.length
        ? [...provinces, { code: noProvince, name: 'City outside the listed provinces' }]
        : provinces,
    });
  }
  const cities = provinces.length && selection.province !== noProvince
    ? province?.cities ?? []
    : region?.cities ?? [];
  const city = cities.find(city => city.code === selection.city);
  fields.push(
    { key: 'city', label: 'City or municipality', options: cities },
    { key: 'barangay', label: 'Barangay', options: city?.barangays ?? [] },
  );
  return fields;
}

export function completeAddress(selection: AddressSelection, fields: AddressField[], line: string): string {
  if (selection.region === outsidePhilippines) return line.trim();
  const selected = fields.map(field => field.options.find(option => option.code === selection[field.key]));
  if (selected.some(option => !option)) return '';
  const names = selected.reverse().filter(option => option?.code !== noProvince).map(option => option?.name);
  return [line.trim(), ...names].filter(Boolean).join(', ');
}
