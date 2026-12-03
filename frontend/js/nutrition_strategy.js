// ============================================================================
// nutrition_strategy.js — stratégie d'alimentation et d'hydratation de COURSE (fonctions PURES)
// ----------------------------------------------------------------------------
// Aucun DOM, aucun réseau : utilisable dans la page Nutrition et dans les tests Node
// (tests/nutrition_strategy.test.js). Les repères suivent les recommandations courantes en
// nutrition du sport (paliers de glucides par durée, 2:1 glucose:fructose au-delà de 60 g/h,
// hydratation selon chaleur et transpiration, sodium en mg/L de boisson). Ce sont des
// REPÈRES à tester à l'entraînement, jamais un avis médical ni une prescription : tous les
// seuils sont dans `CFG` pour être ajustés sans toucher à la logique.
// ============================================================================
(function (root) {
  'use strict';

  const CFG = {
    // glucides pendant l'effort (g/h) selon la durée (heures) : [durée max exclue, g/h]
    carbTiers: [[0.75, 0], [1.25, 30], [2, 45], [3, 60], [Infinity, 70]],
    gutTrained: { fromH: 2, gPerH: 80, fromH2: 4, gPerH2: 90 },
    // eau (ml/h) selon la température (°C) : [température max exclue, ml/h]
    fluidTiers: [[10, 400], [18, 500], [24, 600], [28, 700], [Infinity, 800]],
    fluidMin: 350, fluidMax: 850,
    sweatFactor: { low: 0.85, normal: 1, high: 1.2 },
    // sodium (mg par litre de boisson)
    sodiumMgPerL: { normal: 500, hot: 700, high: 800 },
    sodiumFromH: 1.5,           // en dessous, inutile de complémenter
    hotTempC: 25,
    carbLoad: { fromH: 1.5, longFromH: 2.5, gPerKgShort: 8, gPerKgLong: 9 },
    breakfast: { gPerKg: 1.5, hoursBefore: 3 },
    recovery: { carbGPerKg: 1.0, proteinGPerKg: 0.3, fluidPct: 150 },
    mountainDensityMPerKm: 35,  // D+/km au-dessus duquel on parle de terrain de montagne
    ultraFromH: 6,
    portionMinutes: { rich: 20, normal: 30 }, // fréquence des prises (rich = ≥ 60 g/h)
  };

  function tierValue(tiers, x) {
    for (const [max, v] of tiers) if (x < max) return v;
    return tiers[tiers.length - 1][1];
  }
  const round = (v, step) => Math.round(v / step) * step;

  /** Plan complet pour une course.
   *  in : { durationSec, distKm?, dplusM?, tempC?, weightKg?, sweat?: 'low'|'normal'|'high', gutTrained?: bool, trail?: bool } */
  function planRace(inp) {
    const i = Object.assign({ tempC: 15, sweat: 'normal', gutTrained: false }, inp || {});
    const sec = Number(i.durationSec);
    if (!(sec > 0)) return null;
    const h = sec / 3600;
    const notes = [];
    const warnings = [];

    // ── pendant : glucides ──
    let carbsPerH = tierValue(CFG.carbTiers, h);
    if (i.gutTrained && h >= CFG.gutTrained.fromH) {
      carbsPerH = h >= CFG.gutTrained.fromH2 ? CFG.gutTrained.gPerH2 : CFG.gutTrained.gPerH;
    }
    if (carbsPerH === 0) {
      notes.push('Effort court : pas de glucides nécessaires pendant l’épreuve. Un bain de bouche avec une boisson sucrée peut aider si la fin est intense.');
    } else if (carbsPerH > 60) {
      notes.push('Au-delà de 60 g/h, utilisez un mélange glucose + fructose (environ 2 pour 1) : le corps absorbe mieux. À entraîner : l’intestin s’habitue progressivement.');
    }
    if (carbsPerH >= 80 && !i.gutTrained) warnings.push('Ne montez pas à ces quantités sans les avoir testées en sortie longue.');

    // ── pendant : eau ──
    let fluidPerH = null;
    if (h < CFG.carbTiers[0][0]) {
      notes.push('Moins de 45 min : boire à la soif suffit.');
    } else {
      const base = tierValue(CFG.fluidTiers, Number(i.tempC));
      fluidPerH = round(Math.min(CFG.fluidMax, Math.max(CFG.fluidMin, base * (CFG.sweatFactor[i.sweat] || 1))), 50);
      warnings.push('Ne dépassez pas environ 850 ml/h et ne buvez pas « par obligation » : trop boire sans sel augmente le risque d’hyponatrémie, surtout en effort long et lent.');
    }

    // ── pendant : sodium ──
    let sodiumPerL = null, sodiumPerH = null;
    if (fluidPerH && h >= CFG.sodiumFromH) {
      sodiumPerL = i.sweat === 'high' ? CFG.sodiumMgPerL.high : (Number(i.tempC) >= CFG.hotTempC ? CFG.sodiumMgPerL.hot : CFG.sodiumMgPerL.normal);
      sodiumPerH = round(sodiumPerL * fluidPerH / 1000, 10);
    } else if (fluidPerH) {
      notes.push('Moins d’1 h 30 : pas besoin de sodium en plus de votre alimentation habituelle.');
    }

    // ── contexte ──
    const density = i.distKm > 0 && i.dplusM > 0 ? i.dplusM / i.distKm : 0;
    if (density >= CFG.mountainDensityMPerKm || i.trail) {
      notes.push('Terrain de montagne ou trail : privilégiez les montées pour manger (on digère mieux en marchant qu’en courant fort), et alternez solide et liquide.');
    }
    if (h >= CFG.ultraFromH) {
      notes.push('Très longue durée : ajoutez de l’alimentation salée et solide (soupe, pâtes, pain, fromage) pour éviter la lassitude du sucré.');
    }
    if (Number(i.tempC) >= CFG.hotTempC) {
      warnings.push('Chaleur : partez hydraté, buvez régulièrement dès le début, et ralentissez plutôt que de forcer.');
    }

    // ── prises ──
    const everyMin = carbsPerH >= 60 ? CFG.portionMinutes.rich : CFG.portionMinutes.normal;
    const perIntakeCarbs = carbsPerH ? round(carbsPerH * everyMin / 60, 5) : 0;
    const perIntakeFluid = fluidPerH ? round(fluidPerH * everyMin / 60, 10) : 0;
    const schedule = [];
    if (carbsPerH || fluidPerH) {
      for (let m = everyMin; m <= h * 60 - 10; m += everyMin) {
        schedule.push({ minute: m, carbsG: perIntakeCarbs, fluidMl: perIntakeFluid });
      }
    }

    // ── avant ──
    const w = Number(i.weightKg) > 0 ? Number(i.weightKg) : null;
    const before = { carbLoad: null, breakfast: null };
    if (h >= CFG.carbLoad.fromH) {
      const g = h >= CFG.carbLoad.longFromH ? CFG.carbLoad.gPerKgLong : CFG.carbLoad.gPerKgShort;
      const days = h >= CFG.carbLoad.longFromH ? 2 : 1;
      before.carbLoad = { gPerKg: g, days, totalG: w ? Math.round(g * w) : null };
    }
    before.breakfast = { hoursBefore: CFG.breakfast.hoursBefore, gPerKg: CFG.breakfast.gPerKg, carbsG: w ? round(CFG.breakfast.gPerKg * w, 5) : null };

    // ── après ──
    const after = {
      carbsG: w ? round(CFG.recovery.carbGPerKg * w, 5) : null,
      proteinG: w ? round(CFG.recovery.proteinGPerKg * w, 5) : null,
      fluidPct: CFG.recovery.fluidPct,
    };

    return {
      hours: h,
      carbsPerH, carbsTotal: Math.round(carbsPerH * h),
      fluidPerH, fluidTotalMl: fluidPerH ? Math.round(fluidPerH * h) : null,
      sodiumPerL, sodiumPerH, sodiumTotalMg: sodiumPerH ? Math.round(sodiumPerH * h) : null,
      everyMin, perIntakeCarbs, perIntakeFluid, schedule,
      before, after, notes, warnings,
      needsWeight: !w,
    };
  }

  const api = { CFG, planRace };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.NutritionStrategy = api;
})(typeof window !== 'undefined' ? window : globalThis);
