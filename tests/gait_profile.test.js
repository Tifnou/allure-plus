'use strict';
// Tests du profil de foulée (cahier des charges « Analyse de la foulée », §8 Recette).
// Lancer : node --test tests/*.test.js
const test = require('node:test');
const assert = require('node:assert');
const G = require('../gait_profile.js');

/**
 * Fabrique une réponse Garmin /details synthétique : `seconds` secondes à 1 s, vitesse constante `kmh`,
 * cadence `cad` (pas/min, deux pieds), longueur du pas dérivée (cohérente avec la vitesse) sauf `strideCm`.
 * opts.noGct : pas de contact au sol (T02) ; opts.grade : pente en % ; opts.walkSeconds : début en marche.
 */
function fakeDetails({ seconds = 600, kmh = 10, cad = 155, strideCm, grade = 0, noGct = false, walkSeconds = 0 } = {}) {
  const keys = ['sumDuration', 'sumDistance', 'directSpeed', 'directElevation', 'directDoubleCadence',
    'directStrideLength', 'directGroundContactTime', 'directVerticalOscillation', 'directVerticalRatio',
    'directHeartRate', 'directPower'];
  const metricDescriptors = keys.map((key, metricsIndex) => ({ key, metricsIndex }));
  const rows = [];
  let dist = 0, elev = 100;
  for (let t = 0; t < seconds; t++) {
    const walking = t < walkSeconds;
    const v = walking ? 1.2 : kmh / 3.6;
    const c = walking ? 105 : cad;
    dist += v;
    elev += v * grade / 100;
    const stride = strideCm != null ? strideCm : (kmh / 0.06) / cad * 100; // cm par pas : v(km/h)=c×L×0,06
    rows.push({ metrics: [t, dist, v, elev, c, walking ? 70 : stride, noGct ? null : 290, 9.5, 8.2, 150, 380] });
  }
  return { metricDescriptors, activityDetailMetrics: rows };
}
const meta = (id, typeKey = 'running', date = '2026-11-01 08:00:00') => ({ id, typeKey, date, distance: 10000 });

test('T01 unités : 153 pas/min × 1,10 m = 10,098 km/h ≈ 5:56/km, longueur lue en cm → m, aucune confusion pas/foulée', () => {
  const kmh = 153 * 1.10 * 0.06;
  assert.ok(Math.abs(kmh - 10.098) < 1e-9);
  const d = fakeDetails({ kmh, cad: 153, strideCm: 110 });
  const s = G.summarizeActivity(d, meta('a'));
  const cells = Object.values(s.cells);
  assert.ok(cells.length >= 1);
  const c = cells[0];
  assert.equal(c.cad, 153);
  assert.equal(c.stride, 1.1);          // mètres par pas
  assert.equal(c.band, 330);            // 5:56/km → plage 5:30–6:00
  assert.equal(s.qc.flagged, false);    // cadence × pas cohérents avec la vitesse
});

test('T02 données absentes : contact au sol absent = null (pas 0), le reste du profil est utilisable', () => {
  const s = G.summarizeActivity(fakeDetails({ noGct: true }), meta('a'));
  const c = Object.values(s.cells)[0];
  assert.strictEqual(c.gct, null);
  assert.ok(c.cad > 0 && c.stride > 0);
  const p = G.buildProfile([s]);
  const row = p.contexts.route.plat.bands[0];
  assert.strictEqual(row.gct, null);
  assert.ok(row.cad && row.cad.median > 0);
});

test('T03 référence insuffisante : 3 séances → point visible, mais pas de bande P10/P90, confiance « insuffisant »', () => {
  const sums = [1, 2, 3].map(i => G.summarizeActivity(fakeDetails({ cad: 150 + i }), meta('s' + i)));
  const row = G.buildProfile(sums).contexts.route.plat.bands[0];
  assert.equal(row.sessions, 3);
  assert.equal(row.confidence, 'insuffisant');
  assert.ok(row.cad.median > 0);
  assert.strictEqual(row.cad.p10, null);
  assert.strictEqual(row.cad.p90, null);
});

test('confiance : 5 séances et ≥ 15 min = provisoire ; ≥ 10 séances et ≥ 30 min = exploitable', () => {
  assert.equal(G.confidenceOf(4, 60), 'insuffisant');
  assert.equal(G.confidenceOf(8, 10), 'insuffisant');
  assert.equal(G.confidenceOf(5, 15), 'provisoire');
  assert.equal(G.confidenceOf(12, 20), 'provisoire');
  assert.equal(G.confidenceOf(10, 30), 'exploitable');
});

test('T04 robustesse : une longue séance ne domine pas la médiane inter-séances ; la marche est exclue', () => {
  const normal = [0, 1, 2, 3, 4].map(i => G.summarizeActivity(fakeDetails({ seconds: 300, cad: 154 + (i % 2) }), meta('n' + i)));
  const long = G.summarizeActivity(fakeDetails({ seconds: 6000, cad: 170, walkSeconds: 120 }), meta('long'));
  const walkCells = Object.values(long.cells).filter(c => c.band >= 600);
  assert.equal(walkCells.length, 0);                       // la marche ne forme aucune plage
  const row = G.buildProfile([...normal, long]).contexts.route.plat.bands[0];
  assert.equal(row.sessions, 6);
  assert.ok(row.cad.median < 160, 'la médiane des médianes reste proche des séances ordinaires, pas de la longue');
  assert.ok(row.cad.p90 != null && row.cad.p10 != null);   // 6 séances ≥ 5 : bande disponible
});

test('T05 contextes : trail, tapis et route ne partagent pas le même référentiel ; pente inconnue ≠ plat', () => {
  const road = G.summarizeActivity(fakeDetails(), meta('r', 'running'));
  const trail = G.summarizeActivity(fakeDetails({ cad: 148 }), meta('t', 'trail_running'));
  const tread = G.summarizeActivity(fakeDetails({ cad: 160 }), meta('m', 'treadmill_running'));
  const p = G.buildProfile([road, trail, tread]);
  assert.deepEqual(Object.keys(p.contexts).sort(), ['route', 'tapis', 'trail']);
  assert.equal(p.contexts.route.plat.bands[0].sessions, 1);
  assert.equal(p.contexts.trail.plat.bands[0].sessions, 1);
  assert.ok(p.contexts.tapis.inconnue, 'le tapis (pente inconnue) n\'entre jamais dans « plat »');
  assert.equal(p.contexts.tapis.plat, undefined);
  assert.equal(G.classifyContext('hiking'), null);
});

test('pente : montée / descente / plat classés d\'après l\'altitude de la fenêtre, jamais « plat » si la pente est inconnue', () => {
  const up = G.summarizeActivity(fakeDetails({ grade: 6 }), meta('u'));
  const down = G.summarizeActivity(fakeDetails({ grade: -6 }), meta('d'));
  assert.equal(Object.values(up.cells)[0].grade, 'montee');
  assert.equal(Object.values(down.cells)[0].grade, 'descente');
  assert.equal(G.gradeClassOf(null, 'route'), 'inconnue');
  assert.equal(G.gradeClassOf(1.5, 'route'), 'plat');
});

test('T08 doublons : une activité réimportée ne compte qu\'une fois', () => {
  const s = G.summarizeActivity(fakeDetails(), meta('same'));
  const p = G.buildProfile([s, { ...s }, s]);
  assert.equal(p.activities, 1);
  assert.equal(p.contexts.route.plat.bands[0].sessions, 1);
});

test('activité sans dynamique de course (pas de cadence) : signalée, jamais convertie en zéro', () => {
  const d = fakeDetails();
  d.metricDescriptors = d.metricDescriptors.filter(m => m.key !== 'directDoubleCadence');
  const s = G.summarizeActivity(d, meta('x'));
  assert.equal(s.noDynamics, true);
  assert.equal(G.buildProfile([s]).quality.noDynamics, 1);
});

test('décomposition fréquence / amplitude : ln(v2/v1) = ln(c2/c1) + ln(L2/L1), parts seulement si les deux sont positives', () => {
  // exemple du cahier : 5:56 (153 ppm, 1,10 m) → 3:56 (167 ppm, 1,52 m)
  const mk = (band, cad, stride) => ({
    band, confidence: 'provisoire', cad: { median: cad }, stride: { median: stride },
  });
  const d = G.decompose([mk(240, 167, 1.52), mk(330, 153, 1.10)]);
  assert.ok(d);
  assert.ok(Math.abs(d.shareAmplitudePct - 79) <= 1);
  assert.ok(Math.abs(d.shareFrequencyPct - 21) <= 1);
  assert.equal(d.shareAmplitudePct + d.shareFrequencyPct, 100);
  // une cadence qui baisse quand on accélère : pas de « part » inventée
  const odd = G.decompose([mk(240, 150, 1.6), mk(330, 153, 1.10)]);
  assert.strictEqual(odd.shareFrequencyPct, null);
  // écart de vitesse trop faible : pas de décomposition
  assert.strictEqual(G.decompose([mk(300, 154, 1.0), mk(330, 153, 1.0)]), null);
});

test('percentile : interpolation linéaire documentée (type 7)', () => {
  assert.equal(G.percentile([1, 2, 3, 4, 5], 0.5), 3);
  assert.equal(G.percentile([1, 2, 3, 4, 5], 0.1), 1.4);
  assert.equal(G.percentile([1, 2, 3, 4, 5], 0.9), 4.6);
  assert.equal(G.percentile([], 0.5), null);
  assert.equal(G.median([1, null, 3]), 2);
});

test('contrôle qualité : un écart persistant cadence × pas ↔ vitesse est signalé, pas corrigé', () => {
  // longueur de pas volontairement incohérente (+20 %) : la valeur n'est pas « réparée »
  const kmh = 10;
  const d = fakeDetails({ kmh, cad: 155, strideCm: (kmh / 0.06 / 155) * 1.2 * 100 });
  const s = G.summarizeActivity(d, meta('qc'));
  assert.equal(s.qc.flagged, true);
  const c = Object.values(s.cells)[0];
  assert.ok(Math.abs(c.stride - (kmh / 0.06 / 155) * 1.2) < 0.002);
});
