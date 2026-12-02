# Philippine address data

The enrollment address selector bundles a transformed copy of the Philippine
Statistics Authority's [Philippine Standard Geographic Code (PSGC)](https://psa.gov.ph/classification/psgc),
as of 30 September 2026. The PSA publishes its data under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) unless otherwise stated.

The generator uses `barangay/data/barangay_flat.json` from the
[`barangay` release v2026.10.12.0](https://github.com/bendlikeabamboo/barangay/releases/tag/v2026.10.12.0).
It groups the data into region, province, city or municipality, and barangay
options. Cities outside the region's listed provinces appear directly under
their region, and Manila barangays include their district in the label.

To refresh the bundled data, download the new release's flat snapshot, run
`node scripts/generate-psgc-addresses.mjs path/to/barangay_flat.json`, and
update the source and date above.

## `barangay` MIT license

Copyright (c) 2025 Manuel B.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
