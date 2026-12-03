// ============================================================================
// age_grade.js — indice d'âge (age grading) des courses sur ROUTE (fonctions PURES)
// ----------------------------------------------------------------------------
// Indice = temps de référence à l'âge / temps réalisé, avec temps de référence à l'âge = standard « open » ÷ facteur d'âge.
// Données : tables route 2025 d'Alan Lytton Jones (licence CC0), approuvées par le comité Masters longue distance de
// l'USATF (pas par la WMA, dont la dernière édition route date de 2015), dans frontend/age_grade_2025.json.
// Distance hors table : interpolation LINÉAIRE EN LOGARITHME DE LA DISTANCE du temps de référence à l'âge entre les deux
// distances voisines (même méthode que celle décrite par l'auteur). Hors 1 mile – 200 km, ou âge inconnu : pas d'indice.
// Un indice n'est qu'un repère de comparaison (âge, sexe, distance) : jamais une note ni un jugement.
// Tests : tests/age_grade.test.js. Si les tables changent, régénérer le JSON (voir CLAUDE.md), ne pas l'éditer à la main.
// ============================================================================
(function (root) {
  'use strict';

  const AGE_MIN = 5, AGE_MAX = 100;

  /** Temps de référence (s) pour un sexe ('M'|'F'), un âge entier et l'indice de colonne i. */
  function ageStandardAt(data, sex, age, i) {
    const f = data.factors[sex] && data.factors[sex][age] && data.factors[sex][age][i];
    const oc = data.oc[sex] && data.oc[sex][i];
    if (!(f > 0) || !(oc > 0)) return null;
    return oc / f;
  }

  /** Temps de référence à l'âge pour une distance quelconque (km), ou null hors table. */
  function ageStandard(data, { sex, age, distKm }) {
    if (!data || !data.distances || (sex !== 'M' && sex !== 'F')) return null;
    const a = Math.round(Number(age));
    if (!(a >= AGE_MIN && a <= AGE_MAX) || !(distKm > 0)) return null;
    const d = data.distances.map(x => x.km);
    const last = d.length - 1;
    if (distKm < d[0] * 0.98 || distKm > d[last] * 1.02) return null;
    const dd = Math.min(Math.max(distKm, d[0]), d[last]);
    let hi = d.findIndex(x => x >= dd - 1e-9);
    if (hi < 0) hi = last;
    if (Math.abs(d[hi] - dd) < 1e-6 || hi === 0) return ageStandardAt(data, sex, a, hi);
    const lo = hi - 1;
    const s0 = ageStandardAt(data, sex, a, lo), s1 = ageStandardAt(data, sex, a, hi);
    if (s0 == null || s1 == null) return null;
    const u = (Math.log(dd) - Math.log(d[lo])) / (Math.log(d[hi]) - Math.log(d[lo]));
    return s0 * (1 - u) + s1 * u;
  }

  /** Indice d'âge en % (ex. 61.2) ou null. */
  function ageGrade(data, { sex, age, distKm, timeSec }) {
    if (!(timeSec > 0)) return null;
    const std = ageStandard(data, { sex, age, distKm });
    return std == null ? null : std / timeSec * 100;
  }

  /** Âge entier à une date (YYYY-MM-DD) d'après la date de naissance (YYYY-MM-DD). */
  function ageAt(birthDate, dateStr) {
    const b = new Date(birthDate), d = new Date(dateStr);
    if (isNaN(b) || isNaN(d)) return null;
    let a = d.getFullYear() - b.getFullYear();
    if (d.getMonth() < b.getMonth() || (d.getMonth() === b.getMonth() && d.getDate() < b.getDate())) a--;
    return a;
  }

  const api = { AGE_MIN, AGE_MAX, ageStandard, ageGrade, ageAt };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.AgeGrade = api;
})(typeof window !== 'undefined' ? window : globalThis);
