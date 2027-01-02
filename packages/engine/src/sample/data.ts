import type { LocationType, MapData, Place, Point, Street } from '../types.ts';

// Made-up neighbourhood for testing. Not a real place. makeData(2) is the same place after a data update.
export function makeData(version = 1): MapData {
  let s = 7;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const warp = (u: number, v: number): Point => [
    u + 70 * Math.sin(v / 420) + 28 * Math.sin(u / 260),
    v + 80 * Math.sin(u / 470) + 24 * Math.sin(v / 210),
  ];
  const en = [
    'Udyan',
    'Vidyarthi',
    'Dnyaneshwar',
    'Shri Krupa',
    'Kshitij',
    'Prabhat',
    'Swagat',
    'Nadi',
    'Granth',
    'Mitra',
  ];
  const mr = ['उद्यान', 'विद्यार्थी', 'ज्ञानेश्वर', 'श्री कृपा', 'क्षितिज', 'प्रभात', 'स्वागत', 'नदी', 'ग्रंथ', 'मित्र'];
  const R = 1500,
    streets: Street[] = [],
    buildings: Point[][] = [];
  const line = (fix: number, along: boolean) => {
    const p: Point[] = [];
    for (let t = -R; t <= R; t += 50) p.push(along ? warp(t, fix) : warp(fix, t));
    return p;
  };
  let n = 0;
  for (let i = -15; i <= 15; i++)
    for (const along of [true, false]) {
      const k = Math.abs(i),
        lvl = i === (along ? 1 : -2) ? 1 : k % 5 === 0 ? 2 : k % 2 ? 3 : 4,
        j = n % 10,
        road = lvl < 3;
      streets.push({
        id: 'st' + n,
        lvl,
        names: lvl < 4 ? { en: en[j] + (road ? ' Road' : ' Lane'), mr: mr[j] + (road ? ' रस्ता' : ' गल्ली') } : {},
        pts: line(i * 95, along),
      });
      n++;
    }
  for (let i = -15; i < 15; i++)
    for (let j = -15; j < 15; j++)
      for (let b = 0; b < 4; b++) {
        const u = i * 95 + 16 + (b % 2) * 34,
          v = j * 95 + 16 + (b >> 1) * 34,
          w = 14 + rnd() * 15,
          h = 14 + rnd() * 15;
        if (rnd() < 0.16 || (i > 0 && i < 4 && j > -4 && j < -1)) continue;
        {
          const [x, y] = warp(u + w / 2, v + h / 2);
          if (Math.abs(y - 640 - 90 * Math.sin(x / 380)) < 60) continue;
        }
        buildings.push([warp(u, v), warp(u + w, v), warp(u + w, v + h), warp(u, v + h)]);
      }
  const box = (a: number, b: number, c: number, d: number) =>
    (
      [
        [a, b],
        [c, b],
        [c, d],
        [a, d],
      ] as Point[]
    ).map((p) => warp(...p));
  const parks = [
    { id: 'pk1', rings: [box(105, -270, 370, -108)] },
    { id: 'pk2', rings: [box(-560, 300, -390, 460)] },
  ];
  const river: Point[] = [];
  for (let t = -R; t <= R; t += 40) river.push([t, 640 + 90 * Math.sin(t / 380)]);
  const P = (id: string, type: LocationType, e: string, m: string, u: number, v: number): Place => {
    const [x, y] = warp(u, v);
    return { id, type, names: { en: e, mr: m }, x, y };
  };
  const places = [
    P('m1', 'metro', 'Test Station', 'चाचणी स्थानक', -70, 60),
    P('b1', 'stop', 'Test Stop 1', 'विद्यार्थी चौक', -205, 108),
    P('b2', 'stop', 'Test Stop 2', 'क्षत्रिय निवास', 150, 85),
    P('b3', 'stop', 'Test Stop 3', 'प्रार्थना मंदिर', -178, -230),
    P('b4', 'stop', 'Test Stop 4', 'बाजार', 300, 200),
    P('t1', 'toilet', 'Toilet', 'शौचालय', 60, 145),
    P('t2', 'toilet', 'Toilet', 'शौचालय', -300, -40),
    P('h1', 'hospital', 'Hospital', 'रुग्णालय', 235, 35),
    P('h2', 'hospital', 'Clinic', 'दवाखाना', -330, 240),
    P('s1', 'school', 'School', 'शाळा', -120, 270),
    P('s2', 'school', 'Library', 'ग्रंथालय', 40, -55),
    P('g1', 'garden', 'Garden', 'उद्यान', 235, -190),
  ];
  if (version > 1) {
    Object.assign(
      places.find((p) => p.id === 's2')!,
      { names: { en: 'Central Library', mr: 'मध्यवर्ती ग्रंथालय' } },
    );
    const b = places.find((p) => p.id === 'b2')!;
    [b.x, b.y] = warp(150, 105);
    places.push(P('t3', 'toilet', 'New toilet', 'नवीन शौचालय', 215, 262));
  }
  const m = places[0],
    station: Point = [m.x, m.y],
    metroline = [-1500, -900, -400, 0, 400, 900, 1500].map((d): Point => [
      m.x + d,
      m.y + d * 0.45 + 60 * Math.sin(d / 500),
    ]);
  return {
    credit: 'Made-up data for testing. Not a real place.',
    versionLine: `Test version, data v${version}. Not for public use.`,
    station,
    metroLines: [metroline],
    streets,
    buildings,
    parks,
    waterLines: [river],
    waterAreas: [],
    places,
  };
}
