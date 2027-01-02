// Writes the made-up neighbourhood as GeoJSON files, to try imports with: pnpm sample-data [folder]
// "first" is the place as it was, and "update" is the same place after a few changes.
import fs from 'node:fs';
import path from 'node:path';
import { makeData } from './data.ts';
import type { Point } from '../types.ts';

const folder = path.resolve(process.argv[2] ?? '../../out/sample-data');
// The middle of the test town, which lies in the open sea so that nobody takes it for a real place.
const [LON, LAT] = [72.5, 17];
const east = 111_320 * Math.cos((LAT * Math.PI) / 180);
const position = ([x, y]: Point) => [+(LON + x / east).toFixed(7), +(LAT + y / 110_650).toFixed(7)];
const line = (pts: Point[]) => ({ type: 'LineString', coordinates: pts.map(position) });
const area = (pts: Point[]) => ({ type: 'Polygon', coordinates: [[...pts, pts[0]].map(position)] });
const feature = (geometry: object, properties: object) => ({ type: 'Feature', properties, geometry });

fs.mkdirSync(folder, { recursive: true });
for (const [name, version] of [
  ['first', 1],
  ['update', 2],
] as const) {
  const d = makeData(version);
  const files = {
    places: d.places.map((p) =>
      feature(
        { type: 'Point', coordinates: position([p.x, p.y]) },
        { id: p.id, name_en: p.names.en, name_mr: p.names.mr, type: p.type },
      ),
    ),
    streets: d.streets.map((s) =>
      feature(line(s.pts), { id: s.id, name_en: s.names.en ?? '', name_mr: s.names.mr ?? '', level: s.lvl }),
    ),
    buildings: d.buildings.map((b) => feature(area(b), {})),
    parks: d.parks.map((p) => feature(area(p.rings[0]), { id: p.id })),
    water: [feature(line(d.waterLines[0]), { id: 'river' })],
    metro: [feature(line(d.metroLines[0]), { id: 'metro' })],
  };
  // Everything in one file, described with the words of OpenStreetMap, plus two things that Darsh does not
  // know. They stand outside the neighbourhood, so that they are not on its maps.
  const tags: Record<string, (own: Record<string, unknown>) => object> = {
    streets: (own) => ({
      highway: ['', 'primary', 'secondary', 'residential', 'footway'][Number(own.level)],
      level: null,
    }),
    buildings: () => ({ building: 'yes' }),
    parks: () => ({ leisure: 'park' }),
    water: () => ({ waterway: 'river' }),
    metro: () => ({ railway: 'subway' }),
  };
  const mixed = Object.entries(files).flatMap(([layer, features]) =>
    features.map((f) => ({
      ...f,
      properties: { ...f.properties, ...tags[layer]?.(f.properties as Record<string, unknown>) },
    })),
  );
  const extra = [
    feature({ type: 'Point', coordinates: position([1500, 1500]) }, { id: 'bench-1', amenity: 'bench' }),
    feature({ type: 'Point', coordinates: position([1525, 1500]) }, { id: 'bench-2', amenity: 'bench' }),
  ];
  fs.writeFileSync(
    path.join(folder, `mixed-${name}.geojson`),
    JSON.stringify({ type: 'FeatureCollection', features: [...mixed, ...extra] }),
  );
  for (const [layer, features] of Object.entries(files)) {
    const file = path.join(folder, `${layer}-${name}.geojson`);
    fs.writeFileSync(file, JSON.stringify({ type: 'FeatureCollection', features }));
  }
}
console.log(`Sample files written to ${folder}`);
