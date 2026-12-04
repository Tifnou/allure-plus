const test = require('node:test');
const assert = require('node:assert');
const M = require('../race_calendar_merge.js');

const th = (id, name, date, extra) => ({ id, name, nextDate: date, city: 'Annecy', region: 'Haute-Savoie', lat: 45.9, lon: 6.1, url: 'https://trailhorizon.fr/r/' + id, formats: [{ name: 'Grand', distance: 52.4, elevation: 3100, price: 85, currency: 'EUR' }, { name: 'Petit', distance: 21.2, elevation: 1100 }], ...extra });
const lr = (id, name, start, extra) => ({ id, source: 'localrun', name, city: 'Annecy', region: 'Auvergne-Rhône-Alpes', start, end: start, activities: ['Trail'], distances: [20], ...extra });

test('département → région', () => {
  assert.deepStrictEqual(M.resolveRegion('Haute-Savoie'), { dept: '74', region: 'Auvergne-Rhône-Alpes' });
  assert.deepStrictEqual(M.resolveRegion("Côtes d'Armor"), { dept: '22', region: 'Bretagne' });
  assert.strictEqual(M.resolveRegion('Bretagne').region, 'Bretagne');
  assert.strictEqual(M.resolveRegion('Atlantide').region, '');
});

test('conversion Trail Horizon → format du calendrier', () => {
  const c = M.fromTrailHorizon(th('x', 'Trail des Crêtes', '2027-06-12'));
  assert.strictEqual(c.source, 'trailhorizon');
  assert.strictEqual(c.region, 'Auvergne-Rhône-Alpes'); assert.strictEqual(c.dept, '74');
  assert.deepStrictEqual(c.distances, [21.2, 52.4]);
  assert.deepStrictEqual(c.activities, ['Trail']);
  assert.strictEqual(c.formats[0].price, 85);
  assert.strictEqual(M.fromTrailHorizon({ name: 'Sans date' }), null);
});

test('doublons : Trail Horizon remplace Localrun, les autres courses restent', () => {
  const merged = M.mergeCalendars(
    [lr(1, 'Trail des Crêtes', '2027-06-12'), lr(2, 'Corrida de Noël', '2026-12-20', { activities: ['Course à pied'] }), lr(3, 'Trail des Crêtes', '2027-09-01')],
    [th('x', 'Trail des Crêtes – Annecy', '2027-06-13')]
  );
  assert.strictEqual(merged.duplicates, 1);
  assert.deepStrictEqual(merged.courses.map(c => c.id).sort(), [2, 3, 'th:x'].map(String).sort().map(v => v === '2' ? 2 : v === '3' ? 3 : v).sort());
  assert.strictEqual(merged.trailCount, 1);
});

test('pas de faux doublon : même jour, ville différente, noms différents', () => {
  const a = lr(1, 'Foulées du Lac', '2027-06-12', { city: 'Nantes' });
  const b = M.fromTrailHorizon(th('x', 'Trail des Crêtes', '2027-06-12'));
  assert.strictEqual(M.sameRace(a, b), false);
});

test('courses vérifiées : date au mois, région par département, doublon Localrun remplacé', () => {
  const { fromCurated, mergeCalendars } = require('../race_calendar_merge.js');
  const c = fromCurated({ name: 'Trail X', start: '2027-05', dept: '78', distances: [20] });
  assert.deepStrictEqual([c.start, c.end, c.dateApprox, c.region], ['2027-05-01', '2027-05-31', true, 'Île-de-France']);
  const lr = [{ id: 1, source: 'localrun', name: 'Trail X', city: 'A', start: '2027-05-09', end: '2027-05-09', activities: ['Trail'], distances: [] }];
  const m = mergeCalendars(lr, [], [{ name: 'Trail X', start: '2027-05-09', dept: '78', url: 'https://x.fr' }]);
  assert.strictEqual(m.courses.length, 1);
  assert.strictEqual(m.courses[0].source, 'curated');
  assert.strictEqual(fromCurated({ name: 'Y', start: '2027-5-1' }), null);
});
