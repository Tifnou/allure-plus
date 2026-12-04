const test = require('node:test');
const assert = require('node:assert');
const C = require('../frontend/js/stats_compare_calc.js');

const run = a => /run/i.test(a.activityType || '');
const mk = (date, km, min, extra) => ({ date, distanceKm: km, durationSec: min * 60, elevationGain: 0, activityType: 'running', ...extra });

test('année en cours : la période s\'arrête à aujourd\'hui', () => {
  const now = new Date(2026, 11, 4, 10);
  const p = C.makePeriod({ kind: 'year', year: 2026 }, now);
  assert.strictEqual(C.periodDays(p), 338);
  assert.strictEqual(C.makePeriod({ kind: 'year', year: 2025 }, now).end.getMonth(), 11);
});

test('même période : l\'année passée est coupée au même jour (29 février → 28)', () => {
  const p = C.makePeriod({ kind: 'year', year: 2025, samePeriodUntil: new Date(2024, 1, 29) }, new Date(2026, 11, 4));
  assert.strictEqual(p.end.getMonth(), 1);
  assert.strictEqual(p.end.getDate(), 28);
});

test('filtre par période et par sport', () => {
  const p = C.makePeriod({ kind: 'custom', start: new Date(2026, 0, 1), end: new Date(2026, 0, 31) });
  const all = [mk('2026-01-10 08:00:00', 10, 50), mk('2026-02-01 08:00:00', 10, 50), mk('2026-01-12 08:00:00', 5, 30, { activityType: 'cycling' })];
  assert.strictEqual(C.filterActivities(all, p, ['all'], null).length, 2);
  assert.strictEqual(C.filterActivities(all, p, 'running', (t, f) => t === f).length, 1);
});

test('résumé : totaux, allure moyenne (course seulement), FC pondérée, bandes', () => {
  const p = C.makePeriod({ kind: 'custom', start: new Date(2026, 0, 1), end: new Date(2026, 0, 31) });
  const acts = [
    mk('2026-01-03 08:00:00', 10, 50, { avgHR: 150, maxHR: 170, elevationGain: 100 }),
    mk('2026-01-04 08:00:00', 21, 120, { avgHR: 140, maxHR: 165, elevationGain: 200 }),
    mk('2026-01-05 08:00:00', 40, 90, { activityType: 'cycling', avgHR: 120 }),
  ];
  const s = C.summarize(acts, p, run);
  assert.strictEqual(s.totals.count, 3);
  assert.ok(Math.abs(s.totals.km - 71) < 1e-9);
  assert.ok(Math.abs(s.avgPace - (170 * 60 / 31)) < 1e-6); // 31 km de course en 170 min
  assert.strictEqual(s.maxHR, 170);
  assert.ok(s.avgHR > 125 && s.avgHR < 150);
  assert.strictEqual(s.paceBands.find(b => b.key === '10k').count, 1);
  assert.strictEqual(s.paceBands.find(b => b.key === 'semi').count, 1);
  assert.strictEqual(s.longest.km, 40);
  assert.strictEqual(s.consistency.longestStreak, 3);
  assert.strictEqual(s.consistency.activeDays, 3);
});

test('semaines vides et plus longue série', () => {
  const p = C.makePeriod({ kind: 'custom', start: new Date(2026, 0, 5), end: new Date(2026, 0, 25) }); // 3 semaines lun→dim
  const s = C.summarize([mk('2026-01-05 08:00:00', 60, 300)], p, run);
  assert.strictEqual(s.consistency.weeks, 3);
  assert.strictEqual(s.consistency.weeksEmpty, 2);
  assert.strictEqual(s.consistency.weeksOver50, 1);
});

test('série cumulée : s\'arrête à aujourd\'hui, mensuelle sur 12 valeurs', () => {
  const now = new Date(2026, 0, 3, 12);
  const p = C.makePeriod({ kind: 'year', year: 2026 }, now);
  const acts = [mk('2026-01-01 08:00:00', 5, 30), mk('2026-01-03 08:00:00', 7, 40)];
  const cum = C.buildSeries(acts, p, 'km', 'cumul', now);
  assert.strictEqual(cum[0], 5);
  assert.strictEqual(cum[2], 12);
  assert.strictEqual(C.buildSeries(acts, C.makePeriod({ kind: 'year', year: 2025 }, now), 'km', 'cumul', now).filter(v => v != null).length, 365);
  const m = C.buildSeries(acts, p, 'km', 'month', now);
  assert.strictEqual(m.length, 12);
  assert.strictEqual(m[0], 12);
});

test('écarts : sens du « mieux » selon l\'indicateur', () => {
  assert.strictEqual(C.delta(110, 100, 'up').verdict, 'better');
  assert.strictEqual(C.delta(330, 340, 'down').verdict, 'better'); // allure plus rapide
  assert.strictEqual(C.delta(335, 330, 'down').verdict, 'worse');
  assert.strictEqual(C.delta(150, 148, 'neutral').verdict, 'neutral');
  assert.strictEqual(C.delta(5, null, 'up'), null);
  assert.ok(Math.abs(C.delta(84, 100, 'up').pct + 16) < 1e-9);
});
