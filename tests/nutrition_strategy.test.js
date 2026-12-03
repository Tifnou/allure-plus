const test = require('node:test');
const assert = require('node:assert');
const { planRace } = require('../frontend/js/nutrition_strategy');

const H = 3600;

test('effort court : aucun glucide, boire à la soif', () => {
  const p = planRace({ durationSec: 0.5 * H });
  assert.strictEqual(p.carbsPerH, 0);
  assert.strictEqual(p.fluidPerH, null);
  assert.strictEqual(p.before.carbLoad, null);
});

test('paliers de glucides par durée', () => {
  assert.strictEqual(planRace({ durationSec: 1 * H }).carbsPerH, 30);
  assert.strictEqual(planRace({ durationSec: 1.5 * H }).carbsPerH, 45);
  assert.strictEqual(planRace({ durationSec: 2.5 * H }).carbsPerH, 60);
  assert.strictEqual(planRace({ durationSec: 4 * H }).carbsPerH, 70);
});

test('intestin entraîné : 80 g/h dès 2 h, 90 g/h dès 4 h, jamais pour un effort court', () => {
  assert.strictEqual(planRace({ durationSec: 2.5 * H, gutTrained: true }).carbsPerH, 80);
  assert.strictEqual(planRace({ durationSec: 5 * H, gutTrained: true }).carbsPerH, 90);
  assert.strictEqual(planRace({ durationSec: 1 * H, gutTrained: true }).carbsPerH, 30);
});

test('eau : monte avec la chaleur et la transpiration, bornée à 350-850 ml/h', () => {
  const fresh = planRace({ durationSec: 3 * H, tempC: 8 }).fluidPerH;
  const hot = planRace({ durationSec: 3 * H, tempC: 30 }).fluidPerH;
  assert.ok(hot > fresh);
  const extreme = planRace({ durationSec: 3 * H, tempC: 35, sweat: 'high' }).fluidPerH;
  assert.ok(extreme <= 850 && extreme >= 350);
});

test('sodium : seulement à partir de 1 h 30, plus élevé à la chaleur', () => {
  assert.strictEqual(planRace({ durationSec: 1 * H, tempC: 15 }).sodiumPerL, null);
  const cool = planRace({ durationSec: 3 * H, tempC: 12 });
  const hot = planRace({ durationSec: 3 * H, tempC: 28 });
  assert.strictEqual(cool.sodiumPerL, 500);
  assert.strictEqual(hot.sodiumPerL, 700);
  assert.ok(hot.sodiumPerH > cool.sodiumPerH);
});

test('totaux = quantité par heure × durée', () => {
  const p = planRace({ durationSec: 4 * H, tempC: 15 });
  assert.strictEqual(p.carbsTotal, 70 * 4);
  assert.strictEqual(p.fluidTotalMl, p.fluidPerH * 4);
});

test('programme de prises : espacées, jamais dans les 10 dernières minutes', () => {
  const p = planRace({ durationSec: 3 * H });
  assert.strictEqual(p.everyMin, 20);
  assert.ok(p.schedule.length > 0);
  assert.ok(p.schedule.every(s => s.minute <= 3 * 60 - 10));
  assert.strictEqual(p.schedule[0].minute, 20);
});

test('avant / après : grammes calculés seulement si le poids est connu', () => {
  const sans = planRace({ durationSec: 3 * H });
  assert.strictEqual(sans.needsWeight, true);
  assert.strictEqual(sans.before.breakfast.carbsG, null);
  const avec = planRace({ durationSec: 3 * H, weightKg: 70 });
  assert.strictEqual(avec.needsWeight, false);
  assert.strictEqual(avec.before.breakfast.carbsG, 105);
  assert.strictEqual(avec.before.carbLoad.days, 2);
  assert.strictEqual(avec.after.carbsG, 70);
  assert.strictEqual(avec.after.proteinG, 20);
});

test('durée invalide : pas de plan', () => {
  assert.strictEqual(planRace({ durationSec: 0 }), null);
  assert.strictEqual(planRace(null), null);
});
