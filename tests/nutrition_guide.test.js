const test = require('node:test');
const assert = require('node:assert');
const G = require('../frontend/js/nutrition_guide.js');
const S = require('../frontend/js/nutrition_strategy.js');

const rice = { name: 'Poulet, riz basmati & légumes', ingredients: ['150g de riz basmati', '200g de poulet'], proteinTags: ['poulet'], vegetableTags: ['carotte'], starchTags: ['riz'] };
const dahl = { name: 'Dahl de lentilles au lait de coco', ingredients: ['lentilles corail', 'lait de coco', 'curry'], proteinTags: ['legumineuses'], vegetableTags: ['oignon'], starchTags: [] };
const salad = { name: 'Salade de pâtes complètes', ingredients: ['pâtes complètes', 'thon'], proteinTags: ['thon'], vegetableTags: ['tomate'], starchTags: ['pates'] };

test('riz + poulet : idéal la veille d\'un marathon et pour la récupération', () => {
  const r = G.rateRecipe(rice, { hours: 3.5 });
  assert.strictEqual(r.veille.level, 'ideal');
  assert.strictEqual(r.apres.level, 'ideal');
});
test('dahl (légumineuses, coco, curry, pas de féculent) : à éviter la veille', () => {
  assert.strictEqual(G.rateRecipe(dahl, { hours: 3 }).veille.level, 'avoid');
});
test('pâtes complètes : possible mais pas idéal la veille', () => {
  assert.notStrictEqual(G.rateRecipe(salad, { hours: 3 }).veille.level, 'ideal');
});
test('idées de prise : 25 g -> 1 gel, banane, ~420 ml de boisson', () => {
  const ideas = G.intakeIdeas(25);
  assert.strictEqual(ideas.find(i => i.id === 'gel').text, '1 gel');
  assert.strictEqual(ideas.find(i => i.id === 'banana').text, '1 banane');
  assert.match(ideas.find(i => i.id === 'drink').text, /400|450/);
});
test('boisson à 6 % à 500 ml/h : 30 g/h, reste 15 g/h pour 45 g/h', () => {
  const d = G.drinkSplit(45, 500, 6);
  assert.strictEqual(d.fromDrink, 30);
  assert.strictEqual(d.rest, 15);
});
test('sections du guide pour un plan réel (1 h 40, 90 kg)', () => {
  const p = S.planRace({ durationSec: 6000, distKm: 20, dplusM: 0, tempC: 6, weightKg: 91.5, sweat: 'high', gutTrained: false });
  const secs = G.buildSections(p, { hours: 6000 / 3600, trail: false, weightKg: 91.5 });
  assert.deepStrictEqual(secs.map(s => s.id), ['during', 'drinks', 'solids', 'before', 'after']);
  assert.match(secs[0].html, /gel/);
  assert.match(secs.find(s => s.id === 'drinks').html, /sel de table/);
  assert.ok(secs.every(s => s.html.length > 40));
});
test('course courte : pas de glucides pendant', () => {
  const p = S.planRace({ durationSec: 1800, distKm: 5, dplusM: 0, tempC: 15, weightKg: 70, sweat: 'normal' });
  const secs = G.buildSections(p, { hours: 0.5 });
  assert.match(secs[0].html, /aucun apport/);
});
