// ============================================================================
// race_conditions.js — effet de la chaleur et de l'altitude sur le chrono (fonctions PURES)
// ----------------------------------------------------------------------------
// Aucun DOM, aucun réseau (tests : tests/race_conditions.test.js). Modèle volontairement simple et
// annoncé comme tel : un RALENTISSEMENT EN % du temps de mouvement, avec fourchette.
//  - chaleur : table (température °F + point de rosée °F) — la somme capte à la fois la chaleur et
//    l'humidité (qui empêche de transpirer efficacement). Soleil : +4 (voilé) / +8 (plein soleil) à la somme.
//  - altitude : ~5,5 % par 1 000 m au-dessus de 500 m.
//  - acclimatation : réduit l'effet (chaleur ×0,65, altitude ×0,5).
// Les valeurs sont des points de départ issus de tables publiées, PAS calibrés sur les courses de
// l'utilisateur : tout est dans `CFG` pour être ajusté (recalibrer sur retours réels).
// ============================================================================
(function (root) {
  'use strict';

  const CFG = {
    // [somme température + point de rosée en °F, ralentissement en %], interpolé linéairement
    heatTable: [[100, 0], [110, 0.5], [120, 1], [130, 2], [140, 3], [150, 4.5], [160, 6], [170, 8], [180, 10], [190, 13], [200, 17]],
    sunAddF: { none: 0, partial: 4, full: 8 },
    heatAcclimFactor: 0.65,
    // effet de la chaleur moindre sur effort court : [durée max exclue en h, coefficient]
    heatDurationScale: [[0.5, 0.6], [1, 0.8], [Infinity, 1]],
    altStartM: 500, altPctPer1000m: 5.5, altAcclimFactor: 0.5,
    spread: 0.30,           // fourchette = ±30 % de l'effet estimé
  };

  const cToF = c => c * 9 / 5 + 32;

  function interp(table, x) {
    if (x <= table[0][0]) return table[0][1];
    for (let k = 1; k < table.length; k++) {
      if (x <= table[k][0]) {
        const [x0, y0] = table[k - 1], [x1, y1] = table[k];
        return y0 + (y1 - y0) * (x - x0) / (x1 - x0);
      }
    }
    // au-delà de la table : on prolonge la dernière pente
    const [xa, ya] = table[table.length - 2], [xb, yb] = table[table.length - 1];
    return yb + (yb - ya) / (xb - xa) * (x - xb);
  }

  function sunFromCloud(cloudPct) {
    if (cloudPct == null || isNaN(cloudPct)) return 'partial';
    return cloudPct < 30 ? 'full' : cloudPct < 70 ? 'partial' : 'none';
  }

  /** Ralentissement dû à la chaleur, en % du temps (0 si frais). */
  function heatPct({ tempC, dewC, sun = 'partial', acclimated = false, durationSec = 3600 }) {
    if (tempC == null || isNaN(tempC)) return 0;
    const dew = (dewC == null || isNaN(dewC)) ? tempC - 8 : dewC;   // sans humidité : air moyennement sec
    const sumF = cToF(tempC) + cToF(Math.min(dew, tempC)) + (CFG.sunAddF[sun] || 0);
    let p = Math.max(0, interp(CFG.heatTable, sumF));
    const h = durationSec / 3600;
    for (const [max, k] of CFG.heatDurationScale) if (h < max) { p *= k; break; }
    return acclimated ? p * CFG.heatAcclimFactor : p;
  }

  /** Ralentissement dû à l'altitude, en %. */
  function altitudePct({ altitudeM, acclimated = false }) {
    if (!(altitudeM > CFG.altStartM)) return 0;
    const p = (altitudeM - CFG.altStartM) / 1000 * CFG.altPctPer1000m;
    return acclimated ? p * CFG.altAcclimFactor : p;
  }

  /** Effet combiné sur un temps de mouvement. in : { movingSec, tempC, dewC, sun, altitudeM, heatAcclimated, altAcclimated }. */
  function adjust(inp) {
    const i = inp || {};
    const base = Number(i.movingSec);
    if (!(base > 0)) return null;
    const heat = heatPct({ tempC: i.tempC, dewC: i.dewC, sun: i.sun, acclimated: !!i.heatAcclimated, durationSec: base });
    const alt = altitudePct({ altitudeM: Number(i.altitudeM) || 0, acclimated: !!i.altAcclimated });
    const total = heat + alt;
    const f = total / 100;
    return {
      heatPct: heat, altPct: alt, totalPct: total,
      adjustedSec: Math.round(base * (1 + f)),
      lowSec: Math.round(base * (1 + f * (1 - CFG.spread))),
      highSec: Math.round(base * (1 + f * (1 + CFG.spread))),
      deltaSec: Math.round(base * f),
    };
  }

  const api = { CFG, cToF, sunFromCloud, heatPct, altitudePct, adjust };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.RaceConditions = api;
})(typeof window !== 'undefined' ? window : globalThis);
