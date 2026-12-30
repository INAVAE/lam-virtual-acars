import { describe, expect, it } from 'vitest';
import { continuousLongitudes, nearLongitude, normalizeLongitude, splitAtAntimeridian, unwrapPath, unwrapTrack } from './map-geo';

describe('normalizeLongitude / nearLongitude', () => {
  it('lleva cualquier longitud a [−180, 180)', () => {
    expect(normalizeLongitude(190)).toBe(-170);
    expect(normalizeLongitude(-190)).toBe(170);
    expect(normalizeLongitude(540)).toBe(-180);
    expect(normalizeLongitude(-99.07)).toBeCloseTo(-99.07);
  });

  it('mueve la longitud a la copia más cercana de la referencia', () => {
    expect(nearLongitude(179.75, -179.78)).toBeCloseTo(-180.25);
    expect(nearLongitude(-179.78, 179.75)).toBeCloseTo(180.22);
    expect(nearLongitude(127.6, -232)).toBeCloseTo(-232.4);
    expect(nearLongitude(-51, 309)).toBeCloseTo(309);
  });
});

describe('continuousLongitudes', () => {
  it('no cambia una ruta que no cruza el meridiano 180', () => {
    expect(continuousLongitudes([-99, -100, -101])).toEqual([-99, -100, -101]);
  });

  it('sigue de corrido al cruzar hacia el oeste (BGJN → ROAH por el polo)', () => {
    const lons = continuousLongitudes([-150, -179.78, 179.75, 150, 127.6]);
    expect(lons[2]).toBeCloseTo(-180.25);
    expect(lons[4]).toBeCloseTo(-232.4);
    for (let i = 1; i < lons.length; i++) expect(Math.abs(lons[i]! - lons[i - 1]!)).toBeLessThanOrEqual(180);
  });

  it('sigue de corrido al cruzar hacia el este (Japón → Alaska)', () => {
    const lons = continuousLongitudes([170, 179.9, -179.9, -160]);
    expect(lons).toEqual([170, 179.9, expect.closeTo(180.1), expect.closeTo(200)]);
  });
});

describe('unwrapTrack', () => {
  const pts = [
    { latitude: 83.6, longitude: -179.78, seq: 1 },
    { latitude: 83.54, longitude: 179.75, seq: 2 },
    { latitude: 60, longitude: 150, seq: 3 },
  ];

  it('devuelve el mismo arreglo si no hay cruce', () => {
    const flat = [
      { latitude: 19, longitude: -99 },
      { latitude: 20, longitude: -100 },
    ];
    expect(unwrapTrack(flat)).toBe(flat);
  });

  it('desenrolla desde el inicio y conserva los demás datos', () => {
    const out = unwrapTrack(pts);
    expect(out[0]!.longitude).toBe(-179.78);
    expect(out[1]!.longitude).toBeCloseTo(-180.25);
    expect(out[2]!.longitude).toBeCloseTo(-210);
    expect(out[2]!.seq).toBe(3);
  });

  it('con anchor end deja el final en [−180, 180] (junto al avión en vivo)', () => {
    const out = unwrapTrack(pts, 'end');
    expect(out[2]!.longitude).toBeCloseTo(150);
    expect(out[1]!.longitude).toBeCloseTo(179.75);
    expect(out[0]!.longitude).toBeCloseTo(180.22);
  });
});

describe('unwrapPath', () => {
  it('empieza junto a la referencia y sigue de corrido', () => {
    const out = unwrapPath(
      [
        [70, -170],
        [72, 175],
        [40, 127.6],
      ],
      190,
    );
    expect(out[0]![1]).toBeCloseTo(190);
    expect(out[1]![1]).toBeCloseTo(175);
    expect(out[2]![1]).toBeCloseTo(127.6);
  });
});

describe('splitAtAntimeridian', () => {
  it('no parte una ruta sin cruce', () => {
    expect(
      splitAtAntimeridian([
        [19, -99],
        [20, -100],
      ]),
    ).toEqual([
      [
        [19, -99],
        [20, -100],
      ],
    ]);
  });

  it('parte en el borde con la latitud interpolada', () => {
    const parts = splitAtAntimeridian([
      [50, 170],
      [52, -170],
    ]);
    expect(parts).toHaveLength(2);
    expect(parts[0]![parts[0]!.length - 1]).toEqual([51, 180]);
    expect(parts[1]![0]).toEqual([51, -180]);
    expect(parts[1]![1]).toEqual([52, -170]);
  });

  it('acepta rutas ya desenrolladas (fuera de [−180, 180])', () => {
    const parts = splitAtAntimeridian([
      [50, 170],
      [52, 190],
    ]);
    expect(parts).toHaveLength(2);
    expect(parts[1]![1]).toEqual([52, -170]);
  });
});
