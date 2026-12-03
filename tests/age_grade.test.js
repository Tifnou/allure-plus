const test = require('node:test');
const assert = require('node:assert');
const data = require('../frontend/age_grade_2025.json');
const AG = require('../frontend/js/age_grade');

// valeurs lues dans MaleRoadStd2025.xlsx / FemaleRoadStd2025.xlsx (feuille des facteurs)
test('données : standards open 2025 lus dans les fichiers officiels', () => {
  const i10 = data.distances.findIndex(d => d.label === '10 km');
  const iM = data.distances.findIndex(d => d.label === 'Marathon');
  assert.strictEqual(data.oc.M[i10], 1584);      // 26:24
  assert.strictEqual(data.oc.F[i10], 1726);      // 28:46
  assert.strictEqual(data.oc.M[iM], 7235);       // 2:00:35
  assert.strictEqual(data.oc.F[iM], 7796);       // 2:09:56
  assert.strictEqual(data.factors.M[42][i10], 0.9486);
});

test('homme 42 ans, 10 km en 45:30 → 61,2 % (calcul à la main : 1584 / 0,9486 / 2730)', () => {
  const p = AG.ageGrade(data, { sex: 'M', age: 42, distKm: 10, timeSec: 2730 });
  assert.ok(Math.abs(p - 61.166) < 0.01, String(p));
});

test('un temps égal au standard open, à un âge où le facteur vaut 1 (homme, 30 ans), donne 100 %', () => {
  assert.ok(Math.abs(AG.ageGrade(data, { sex: 'M', age: 30, distKm: 42.195, timeSec: 7235 }) - 100) < 1e-6);
});

test('plus on est âgé, plus le même chrono vaut un indice élevé', () => {
  const a = AG.ageGrade(data, { sex: 'M', age: 30, distKm: 10, timeSec: 3000 });
  const b = AG.ageGrade(data, { sex: 'M', age: 60, distKm: 10, timeSec: 3000 });
  assert.ok(b > a);
});

test('interpolation : 11 km est entre le 10 km et le 12 km', () => {
  const s10 = AG.ageStandard(data, { sex: 'M', age: 40, distKm: 10 });
  const s11 = AG.ageStandard(data, { sex: 'M', age: 40, distKm: 11 });
  const s12 = AG.ageStandard(data, { sex: 'M', age: 40, distKm: 12 });
  assert.ok(s10 < s11 && s11 < s12);
});

test('hors table ou données manquantes : pas d\u2019indice', () => {
  assert.strictEqual(AG.ageGrade(data, { sex: 'M', age: 40, distKm: 0.8, timeSec: 200 }), null);
  assert.strictEqual(AG.ageGrade(data, { sex: 'M', age: 40, distKm: 400, timeSec: 99999 }), null);
  assert.strictEqual(AG.ageGrade(data, { sex: 'X', age: 40, distKm: 10, timeSec: 2700 }), null);
  assert.strictEqual(AG.ageGrade(data, { sex: 'M', age: null, distKm: 10, timeSec: 2700 }), null);
  assert.strictEqual(AG.ageGrade(data, { sex: 'M', age: 40, distKm: 10, timeSec: 0 }), null);
});

test('ageAt : anniversaire pas encore passé', () => {
  assert.strictEqual(AG.ageAt('1984-06-15', '2026-06-14'), 41);
  assert.strictEqual(AG.ageAt('1984-06-15', '2026-06-15'), 42);
  assert.strictEqual(AG.ageAt('xx', '2026-06-15'), null);
});
