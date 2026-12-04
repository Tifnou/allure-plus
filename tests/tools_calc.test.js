const test = require('node:test');
const assert = require('node:assert');
const T = require('../frontend/js/tools_calc.js');

test('lecture des durées', () => {
  assert.strictEqual(T.parseDuration('1:23:45'), 5025);
  assert.strictEqual(T.parseDuration('1h23\'45'), 5025);
  assert.strictEqual(T.parseDuration('45:30'), 2730);
  assert.strictEqual(T.parseDuration("4'27"), 267);
  assert.strictEqual(T.parseDuration('4:27/km'), 267);
  assert.strictEqual(T.parseDuration('5'), 300);
  assert.strictEqual(T.parseDuration('abc'), null);
  assert.strictEqual(T.parseDuration(''), null);
});

test('formats', () => {
  assert.strictEqual(T.fmtTime(3725), '1:02:05');
  assert.strictEqual(T.fmtTime(267), '4:27');
  assert.strictEqual(T.fmtPace(267), '4:27/km');
  assert.ok(Math.abs(T.speedFromPace(267) - 13.4831) < 1e-3);
  assert.ok(Math.abs(T.paceFromSpeed(12) - 300) < 1e-9);
});

test('temps à allure constante (4:27/km)', () => {
  const rows = T.timesAtPace(267, 12.5);
  assert.strictEqual(T.fmtTime(rows.find(r => r.key === '10k').sec), '44:30');
  assert.strictEqual(T.fmtTime(rows.find(r => r.key === 'mara').sec), '3:07:46');
  assert.strictEqual(rows[rows.length - 1].free, true);
});

test('équivalences de Riegel', () => {
  const rows = T.equivalences(10, 2700); // 45:00 au 10 km
  const semi = rows.find(r => r.key === 'semi');
  assert.ok(Math.abs(semi.sec - 2700 * Math.pow(2.10975, 1.06)) < 1e-6);
  assert.strictEqual(rows.find(r => r.key === '10k').same, true);
  assert.ok(rows.find(r => r.key === 'mara').sec > rows.find(r => r.key === 'semi').sec * 2);
});

test('plan de passages : total exact, négatif split plus rapide à la fin', () => {
  const flat = T.splitsPlan(10, 2700, 0, 1);
  assert.strictEqual(flat.length, 10);
  assert.ok(Math.abs(flat[9].cumSec - 2700) < 1e-6);
  assert.ok(Math.abs(flat[0].paceSec - 270) < 1e-6);
  const neg = T.splitsPlan(10, 2700, -0.04, 1);
  assert.ok(Math.abs(neg[9].cumSec - 2700) < 1e-6);
  assert.ok(neg[9].paceSec < neg[0].paceSec);
  const semi = T.splitsPlan(21.0975, 6000, 0, 5);
  assert.strictEqual(semi.length, 5);
  assert.ok(Math.abs(semi[4].len - 1.0975) < 1e-9);
  assert.ok(Math.abs(semi[4].cumSec - 6000) < 1e-6);
});

test('zone d\'allure d\'après les zones fournies', () => {
  const zones = {
    EF: { pctLow: 0.62, pctHigh: 0.70, label: 'EF' }, TEMPO: { pctLow: 0.71, pctHigh: 0.75, label: 'Tempo' },
    AS42: { pctLow: 0.76, pctHigh: 0.79, label: 'AS42' }, RECOVER: { pctLow: 0.55, pctHigh: 0.62, label: 'R', noTarget: true },
  };
  assert.strictEqual(T.zoneForPace(3600 / (15 * 0.77), 15, zones).key, 'AS42');
  const gap = T.zoneForPace(3600 / (15 * 0.705), 15, zones);
  assert.strictEqual(gap.key, 'EF'); assert.strictEqual(gap.between, true);
  assert.strictEqual(T.zoneForPace(3600 / (15 * 0.5), 15, zones).key, null);
  assert.strictEqual(T.zoneForPace(300, null, zones), null);
});

test('masque de saisie des durées', () => {
  assert.strictEqual(T.maskTime('4', 2), '4');
  assert.strictEqual(T.maskTime('427', 2), '4:27');
  assert.strictEqual(T.maskTime('4:27', 2), '4:27');
  assert.strictEqual(T.maskTime('4527', 3), '45:27');
  assert.strictEqual(T.maskTime('14500', 3), '1:45:00');
  assert.strictEqual(T.maskTime('1h45\'00', 3), '1:45:00');
  assert.strictEqual(T.maskTime('1234567', 2), '45:67');
  assert.strictEqual(T.maskTime('abc', 3), '');
  assert.strictEqual(T.parseDuration(T.maskTime('14500', 3)), 6300);
});
