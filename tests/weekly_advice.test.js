const test = require('node:test');
const assert = require('node:assert');
const W = require('../frontend/js/weekly_advice_calc.js');

const NOW = new Date('2026-12-06T12:00:00').getTime();
const ago = n => new Date(NOW - n * 86400000).toISOString().slice(0, 10);
const run = (n, km) => ({ activityType: 'running', date: ago(n) + ' 09:00:00', distanceKm: km });

test('charge : forte hausse signalée, volume stable ou trop faible ignoré', () => {
  const base = [8, 15, 22, 29].map(n => run(n, 30));
  assert.deepStrictEqual(W.loadRule([...base, run(1, 45)], NOW), { lastKm: 45, avgKm: 30, pct: 50 });
  assert.strictEqual(W.loadRule([...base, run(1, 33)], NOW), null);
  assert.strictEqual(W.loadRule([run(10, 8), run(1, 20)], NOW), null);
});

test('FC repos : +5 bpm sur 3 jours, données récentes seulement', () => {
  const pts = (offset, recent) => Array.from({ length: 20 }, (_, i) => ({ date: ago(19 - i + offset), bpm: i >= 17 ? recent : 52 }));
  assert.deepStrictEqual(W.restingHrRule(pts(0, 58), NOW), { recentBpm: 58, habitBpm: 52 });
  assert.strictEqual(W.restingHrRule(pts(0, 55), NOW), null);
  assert.strictEqual(W.restingHrRule(pts(10, 58), NOW), null);
});

test('chaussures et course', () => {
  assert.strictEqual(W.gearRule([{ name: 'A', maxKm: 700, currentKm: 500 }]), null);
  assert.strictEqual(W.gearRule([{ name: 'A', maxKm: 700, currentKm: 642 }]).name, 'A');
  assert.strictEqual(W.daysToRace(ago(-12), NOW), 12);
  assert.strictEqual(W.daysToRace(ago(-40), NOW), null);
  assert.strictEqual(W.daysToRace(ago(2), NOW), null);
});

test('3 conseils au maximum, masqués retirés, rien à signaler', () => {
  const input = {
    now: NOW, raceDate: ago(-10), raceDurationSec: 6300,
    activities: [...[8, 15, 22, 29].map(n => run(n, 30)), run(1, 45)],
    gear: [{ name: 'A', maxKm: 700, currentKm: 690 }],
    planSessions: [{ done: true }, { done: true }, { done: true }],
  };
  assert.deepStrictEqual(W.buildAdvice(input).map(a => a.id), ['race', 'load', 'nutrition']);
  assert.deepStrictEqual(W.buildAdvice({ ...input, hidden: ['race', 'load'] }).map(a => a.id), ['nutrition', 'gear', 'regularity']);
  assert.deepStrictEqual(W.buildAdvice({ now: NOW }), []);
});

test('sommeil : bilan bon / insuffisant, hors limite des 3, masquable', () => {
  const nights = (h, score) => Array.from({ length: 6 }, (_, i) => ({ date: ago(i), sec: h * 3600, score }));
  assert.strictEqual(W.sleepRule(nights(7.8, 82), NOW).level, 'good');
  assert.strictEqual(W.sleepRule(nights(6.5, 72), NOW).level, 'short');
  assert.strictEqual(W.sleepRule(nights(7.5, 72), NOW).level, 'fair');
  assert.strictEqual(W.sleepRule(nights(5.5, 55), NOW).level, 'bad');
  assert.strictEqual(W.sleepRule(nights(7.8, 82).slice(0, 3), NOW), null);
  assert.deepStrictEqual(W.buildAdvice({ now: NOW, nights: nights(7.8, 82) }).map(a => a.id), ['sleep']);
  assert.deepStrictEqual(W.buildAdvice({ now: NOW, nights: nights(5, 50), raceDate: ago(-5), raceDurationSec: 6000 }).map(a => a.id), ['race', 'sleep', 'nutrition']);
  assert.deepStrictEqual(W.buildAdvice({ now: NOW, nights: nights(5, 50), hidden: ['sleep'] }), []);
});

test('conseils détaillés : objectif chiffré de charge, point sommeil à améliorer', () => {
  const activities = [...[8, 15, 22, 29].map(n => run(n, 14)), run(1, 30)];
  const [load] = W.buildAdvice({ now: NOW, activities, efPace: '6\'00-6\'30/km', nextSession: 'EF 45 min' });
  assert.match(load.steps[0], /entre 23 et 30 km/);
  assert.match(load.steps[1], /à 6'00-6'30\/km/);
  assert.match(load.steps[2], /EF 45 min/);
  const nights = Array.from({ length: 7 }, (_, i) => ({ date: ago(i), sec: (i === 0 ? 9.5 : 7.2) * 3600, score: 80 }));
  const [sleep] = W.buildAdvice({ now: NOW, nights });
  assert.strictEqual(sleep.steps.length, 3);
  assert.match(sleep.steps[2], /régularité/);
});
