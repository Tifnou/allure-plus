const test = require('node:test');
const assert = require('node:assert');
const C = require('../frontend/js/race_calendar_calc.js');

const mk = (id, name, start, extra) => ({ id, name, city: 'Ville', postcode: '37000', dept: '37', region: 'Bretagne', start, end: start, activities: ['Trail'], distances: [10], ...extra });
const list = [
  mk(1, 'Trail des Vignes', '2026-12-10', { region: 'Occitanie', distances: [12, 25] }),
  mk(2, 'Corrida de Noël', '2026-12-20', { activities: ['Course à pied'], distances: [5, 10] }),
  mk(3, 'Marathon d\'hiver', '2027-02-14', { activities: ['Course à pied'], distances: [42.2], region: '' }),
  mk(4, 'Course passée', '2026-11-01'),
  mk(5, 'Ultra en cours', '2026-12-03', { end: '2026-12-06', distances: [100] }),
];
const today = '2026-12-04';

test('exclut les courses terminées, garde celles en cours, trie par date', () => {
  const r = C.filterRaces(list, {}, today);
  assert.deepStrictEqual(r.map(x => x.id), [5, 1, 2, 3]);
});

test('période', () => {
  const r = C.filterRaces(list, { from: '2026-12-05', to: '2026-12-31' }, today);
  assert.deepStrictEqual(r.map(x => x.id), [5, 1, 2]);
});

test('région, y compris « non précisée »', () => {
  assert.deepStrictEqual(C.filterRaces(list, { regions: ['Occitanie'] }, today).map(x => x.id), [1]);
  assert.deepStrictEqual(C.filterRaces(list, { regions: [C.NO_REGION] }, today).map(x => x.id), [3]);
});

test('activité et plage de distance', () => {
  assert.deepStrictEqual(C.filterRaces(list, { activities: ['Course à pied'] }, today).map(x => x.id), [2, 3]);
  assert.deepStrictEqual(C.filterRaces(list, { bands: ['mara'] }, today).map(x => x.id), [3]);
  assert.deepStrictEqual(C.filterRaces(list, { bands: ['ultra'] }, today).map(x => x.id), [5]);
  assert.deepStrictEqual(C.filterRaces(list, { bands: ['5k', 'semi'] }, today).map(x => x.id), [2]);
});

test('texte : sans accents ni casse', () => {
  assert.deepStrictEqual(C.filterRaces(list, { text: 'noel' }, today).map(x => x.id), [2]);
  assert.deepStrictEqual(C.filterRaces(list, { text: 'MARATHON' }, today).map(x => x.id), [3]);
});

test('facettes', () => {
  const f = C.facets(list);
  assert.strictEqual(f.regions[f.regions.length - 1].value, C.NO_REGION);
  assert.strictEqual(f.activities[0].value, 'Trail');
});

test('formats', () => {
  assert.deepStrictEqual(C.formatDistances([21.0975, 10, 5.5]), ['5,5 km', '10 km', '21,1 km']);
  assert.match(C.formatDateRange('2026-12-06', '2026-12-07'), /^6 → 7 déc\.? 2026$/);
  assert.ok(Math.abs(C.distanceKm(48.8566, 2.3522, 45.764, 4.8357) - 392) < 5);
});

test('autour d\'une ville : rayon', () => {
  const near = [
    mk(10, 'Proche', '2026-12-10', { lat: 48.72, lon: 2.25 }),   // ~Palaiseau
    mk(11, 'Loin', '2026-12-11', { lat: 43.6, lon: 1.44 }),      // Toulouse
    mk(12, 'SansGPS', '2026-12-12', { lat: null, lon: null }),
  ];
  const c = { near: { lat: 48.7, lon: 2.25, radiusKm: 30 } };
  assert.deepStrictEqual(C.filterRaces(near, c, today).map(x => x.id), [10]);
  assert.deepStrictEqual(C.filterRaces(near, { near: { lat: 48.7, lon: 2.25, radiusKm: 800 } }, today).map(x => x.id), [10, 11]);
});
