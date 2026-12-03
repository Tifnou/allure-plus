const test = require('node:test');
const assert = require('node:assert');
const T = require('../frontend/js/trail_segments');

test('modèle générique : plat = 1, montée plus lente, descente plus rapide mais plafonnée', () => {
  assert.ok(Math.abs(T.priorRatio(0) - 1) < 1e-9);
  assert.ok(T.priorRatio(10) < 0.7 && T.priorRatio(10) > 0.5);
  assert.ok(T.priorRatio(20) < T.priorRatio(10));
  assert.ok(T.priorRatio(-8) > 1);
  assert.ok(T.priorRatio(-8) <= T.CFG.downGainCap + 1e-9);
  assert.ok(T.priorRatio(-35) < T.priorRatio(-12)); // très raide : on freine
});

// sortie synthétique : 3 km à plat à 3 m/s, puis 1 km de montée à 8 % à 1,6 m/s
function synth() {
  const s = []; let t = 0, d = 0, e = 100;
  for (let i = 0; i < 3000; i += 10) { s.push({ t, dist: d, elev: e }); t += 10 / 3; d += 10; }
  for (let i = 0; i < 1000; i += 10) { s.push({ t, dist: d, elev: e }); t += 10 / 1.6; d += 10; e += 0.8; }
  s.push({ t, dist: d, elev: e });
  return s;
}

test('résumé de pente : retrouve vitesse à plat et ratio en montée', () => {
  const sm = T.summarizeSlope(synth());
  assert.ok(Math.abs(sm.flatV - 3) < 0.05);
  const curve = T.buildCurve([{ ...sm, id: 1 }]);
  const data8 = curve.pts.find(p => p.g === 8);
  assert.ok(data8.dataM > 500);
  // ratio mesuré 1,6/3 = 0,533 ; mêlé au générique (poids 1500 m contre ~1000 m) : entre les deux
  assert.ok(data8.r > 0.5 && data8.r < 0.7);
});

test('exclusion d’une sortie : retombe sur le générique', () => {
  const sm = { ...T.summarizeSlope(synth()), id: 'x' };
  const c = T.buildCurve([sm], ['x']);
  assert.strictEqual(c.activities, 0);
  const p = c.pts.find(q => q.g === 8);
  assert.ok(Math.abs(p.r - p.prior) < 1e-9);
});

test('parcours plat : facteur de forme borné, temps répartis = total', () => {
  const pts = []; for (let i = 0; i <= 50; i++) pts.push({ lat: 45 + i * 0.0009, lon: 5, ele: 200 });
  const segs = T.segmentsFromPoints(pts);
  assert.ok(segs.length >= 4);
  const dist = T.distribute(segs, null, 3600);
  assert.ok(Math.abs(dist.segments[dist.segments.length - 1].cumSec - 3600) < 1e-6);
  assert.ok(Math.abs(T.shapeFactor(segs, null, 1.4) - 1) < 0.02);
});

test('parcours en montée régulière : plus lent en montée qu’à plat', () => {
  const pts = []; for (let i = 0; i <= 50; i++) pts.push({ lat: 45 + i * 0.0009, lon: 5, ele: 200 + i * 8 });
  const segs = T.segmentsFromPoints(pts);
  const d = T.distribute(segs, null, 3600);
  assert.ok(d.byTerrain.montee.paceSecKm > 0);
  assert.strictEqual(d.byTerrain.plat.km, 0);
});
