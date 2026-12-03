const test = require('node:test');
const assert = require('node:assert');
const RC = require('../frontend/js/race_conditions');

test('temps frais : aucun ralentissement dû à la chaleur', () => {
  assert.strictEqual(RC.heatPct({ tempC: 8, dewC: 3, sun: 'none' }), 0);
});

test('la chaleur ralentit de plus en plus, l\u2019humidité aggrave', () => {
  const dry = RC.heatPct({ tempC: 25, dewC: 10, sun: 'none', durationSec: 7200 });
  const humid = RC.heatPct({ tempC: 25, dewC: 21, sun: 'none', durationSec: 7200 });
  const hotter = RC.heatPct({ tempC: 32, dewC: 21, sun: 'none', durationSec: 7200 });
  assert.ok(dry < humid && humid < hotter);
});

test('le soleil aggrave, l\u2019acclimatation atténue (×0,65)', () => {
  const o = { tempC: 26, dewC: 16, durationSec: 7200 };
  const shade = RC.heatPct({ ...o, sun: 'none' });
  const sun = RC.heatPct({ ...o, sun: 'full' });
  assert.ok(sun > shade);
  const acc = RC.heatPct({ ...o, sun: 'full', acclimated: true });
  assert.ok(Math.abs(acc - sun * 0.65) < 1e-9);
});

test('effort court : l\u2019effet de la chaleur est réduit', () => {
  const o = { tempC: 30, dewC: 20, sun: 'full' };
  assert.ok(RC.heatPct({ ...o, durationSec: 1500 }) < RC.heatPct({ ...o, durationSec: 7200 }));
});

test('altitude : rien sous 500 m, 5,5 % par 1 000 m au-dessus', () => {
  assert.strictEqual(RC.altitudePct({ altitudeM: 400 }), 0);
  assert.ok(Math.abs(RC.altitudePct({ altitudeM: 1500 }) - 5.5) < 1e-9);
  assert.ok(Math.abs(RC.altitudePct({ altitudeM: 1500, acclimated: true }) - 2.75) < 1e-9);
});

test('adjust : effets additionnés, fourchette autour de l\u2019estimation', () => {
  const r = RC.adjust({ movingSec: 3 * 3600, tempC: 28, dewC: 18, sun: 'partial', altitudeM: 1500 });
  assert.ok(Math.abs(r.totalPct - (r.heatPct + r.altPct)) < 1e-9);
  assert.ok(r.lowSec < r.adjustedSec && r.adjustedSec < r.highSec);
  assert.strictEqual(r.deltaSec, r.adjustedSec - 3 * 3600);
});

test('adjust : entrée invalide, pas de résultat', () => {
  assert.strictEqual(RC.adjust({ movingSec: 0 }), null);
});

test('sunFromCloud', () => {
  assert.strictEqual(RC.sunFromCloud(10), 'full');
  assert.strictEqual(RC.sunFromCloud(50), 'partial');
  assert.strictEqual(RC.sunFromCloud(90), 'none');
});
