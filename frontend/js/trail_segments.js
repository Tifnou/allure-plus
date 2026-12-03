// ============================================================================
// trail_segments.js — modèle trail PAR SEGMENTS (fonctions PURES, UMD : navigateur + Node)
// ----------------------------------------------------------------------------
// Idée : un parcours = une suite de segments de ~200 m avec chacun une pente. La vitesse sur un segment est la
// vitesse à plat × un RATIO qui dépend de la pente. Ce ratio vient (1) d'un modèle générique (coût énergétique de
// Minetti et al. 2002, publié) plafonné en descente, puis (2) de TES propres sorties trail : pour chaque sortie
// on mesure ta vitesse par tranche de pente de 2 % rapportée à ta vitesse à plat DE LA MÊME SORTIE (la forme du
// jour et la fatigue s'annulent), puis on agrège. Peu de données sur une tranche = on reste sur le générique.
// Sert à (a) juger si un parcours est plus dur / plus facile que ne le dit le simple D+ (facteur de forme),
// (b) donner des temps de passage et des allures par type de terrain cohérents avec le chrono prévu.
// Le NIVEAU du chrono total reste celui de trail-1 (race_predictor.js) : ce module en répartit l'effort.
// Tests : tests/trail_segments.test.js. Tous les seuils sont dans CFG (à recalibrer sur retours réels).
// ============================================================================
(function (root) {
  'use strict';

  const CFG = {
    binPct: 2,                 // largeur des tranches de pente
    gMin: -40, gMax: 45,       // pentes prises en compte (%)
    chunkM: 100,               // découpage des sorties pour mesurer pente et vitesse
    minChunkSpeed: 0.35,       // m/s : en dessous, arrêt (ravito, photo) : exclu
    flatMinM: 800, flatMinSec: 180,   // à plat (|pente| < 1 %) : de quoi établir la vitesse de référence de la sortie
    priorWeightM: 1500,        // distance de données qui pèse autant que le modèle générique
    downGainCap: 1.25,         // un trail ne descend jamais à plus de 1,25× sa vitesse à plat (technicité) — modèle générique
    steepDownStartPct: 15, steepDownLossPerPct: 0.012,
    segmentM: 200,             // segments d'un parcours
    shapeMin: 0.85, shapeMax: 1.15, // borne du facteur de forme appliqué au chrono
    minTotalMForCurve: 300,    // une tranche sans au moins 300 m de données reste générique
  };

  // Coût énergétique de la course (J/kg/m) selon la pente i (fraction), Minetti et al. 2002, valable de -45 % à +45 %.
  function minettiCost(i) {
    return 155.4 * i ** 5 - 30.4 * i ** 4 - 43.3 * i ** 3 + 46.3 * i ** 2 + 19.5 * i + 3.6;
  }

  /** Ratio vitesse(pente) / vitesse(plat), modèle générique. pente en %. */
  function priorRatio(gradePct) {
    const g = Math.max(-45, Math.min(45, gradePct));
    let r = minettiCost(0) / minettiCost(g / 100);
    if (g < 0) {
      r = Math.min(CFG.downGainCap, r);
      if (g < -CFG.steepDownStartPct) r *= Math.max(0.5, 1 - (Math.abs(g) - CFG.steepDownStartPct) * CFG.steepDownLossPerPct);
    }
    return Math.max(0.15, r);
  }

  const binOf = g => Math.round(Math.max(CFG.gMin, Math.min(CFG.gMax, g)) / CFG.binPct) * CFG.binPct;

  // ───────── résumé d'UNE sortie : distance et temps par tranche de pente ─────────
  /** samples : [{ t (s), dist (m), elev (m) }] triés. Renvoie { bins: {pente: [distM, sec]}, flatV (m/s) | null, km }. */
  function summarizeSlope(samples) {
    const s = (samples || []).filter(x => x && x.t != null && x.dist != null && x.elev != null);
    if (s.length < 20) return { bins: {}, flatV: null, km: 0 };
    // altitude lissée (médiane glissante de 5 échantillons) : le bruit du baromètre ne doit pas fabriquer des pentes
    const el = s.map((_, i) => {
      const w = s.slice(Math.max(0, i - 2), i + 3).map(x => x.elev).sort((a, b) => a - b);
      return w[Math.floor(w.length / 2)];
    });
    const bins = {};
    let start = 0;
    for (let i = 1; i < s.length; i++) {
      const d = s[i].dist - s[start].dist;
      if (d < CFG.chunkM) continue;
      const dt = s[i].t - s[start].t;
      const v = dt > 0 ? d / dt : 0;
      if (v >= CFG.minChunkSpeed) {
        const g = (el[i] - el[start]) / d * 100;
        if (g >= CFG.gMin && g <= CFG.gMax) {
          const b = binOf(g);
          (bins[b] || (bins[b] = [0, 0]));
          bins[b][0] += d; bins[b][1] += dt;
        }
      }
      start = i;
    }
    // vitesse à plat : tranche 0 (−1 % à +1 %)
    const f = bins[0];
    const flatV = f && f[0] >= CFG.flatMinM && f[1] >= CFG.flatMinSec ? f[0] / f[1] : null;
    const round = (v, n) => Math.round(v * 10 ** n) / 10 ** n;
    const out = {};
    for (const [b, [d, t]] of Object.entries(bins)) out[b] = [Math.round(d), round(t, 1)];
    return { bins: out, flatV: flatV ? round(flatV, 3) : null, km: round((s[s.length - 1].dist - s[0].dist) / 1000, 2) };
  }

  // ───────── courbe personnelle : agrégation de plusieurs sorties ─────────
  /** summaries : liste de summarizeSlope() (+ id). excludeIds : sorties à ignorer (validation « une course exclue »). */
  function buildCurve(summaries, excludeIds) {
    const ex = new Set((excludeIds || []).map(String));
    const acc = {};   // pente → { wr: somme dist×ratio, w: somme dist, n: nb de sorties }
    let used = 0;
    for (const sm of summaries || []) {
      if (!sm || !sm.flatV || ex.has(String(sm.id))) continue;
      used++;
      for (const [b, [d, t]] of Object.entries(sm.bins || {})) {
        if (!(t > 0) || d < 100) continue;
        const ratio = (d / t) / sm.flatV;
        const a = acc[b] || (acc[b] = { wr: 0, w: 0, n: 0 });
        a.wr += d * ratio; a.w += d; a.n++;
      }
    }
    const pts = [];
    for (let b = CFG.gMin; b <= CFG.gMax; b += CFG.binPct) {
      const prior = priorRatio(b);
      const a = acc[b];
      let r = prior, n = 0;
      if (a && a.w >= CFG.minTotalMForCurve) {
        const data = a.wr / a.w;
        r = (a.w * data + CFG.priorWeightM * prior) / (a.w + CFG.priorWeightM);
        n = a.w;
      }
      pts.push({ g: b, r, dataM: Math.round(n), prior });
    }
    return { pts, activities: used };
  }

  /** Ratio vitesse/vitesse à plat à une pente donnée (interpolation entre tranches). curve = null → générique. */
  function ratioAt(curve, gradePct) {
    if (!curve || !curve.pts) return priorRatio(gradePct);
    const g = Math.max(CFG.gMin, Math.min(CFG.gMax, gradePct));
    const pos = (g - CFG.gMin) / CFG.binPct;
    const i = Math.floor(pos), f = pos - i;
    const a = curve.pts[i], b = curve.pts[Math.min(i + 1, curve.pts.length - 1)];
    return a.r * (1 - f) + b.r * f;
  }

  // ───────── parcours → segments ─────────
  function hav(a, b) {
    const R = 6371000, rad = x => x * Math.PI / 180;
    const dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }

  /** points : [{ lat, lon, ele }] → [{ distM, gradePct, startM, ele0, ele1 }] par segments d'environ CFG.segmentM. */
  function segmentsFromPoints(points) {
    const p = (points || []).filter(x => x && x.lat != null && x.lon != null && x.ele != null);
    if (p.length < 3) return [];
    const cum = [0];
    for (let i = 1; i < p.length; i++) cum.push(cum[i - 1] + hav(p[i - 1], p[i]));
    const total = cum[cum.length - 1];
    if (!(total > 200)) return [];
    // altitude lissée sur ~3 points
    const ele = p.map((_, i) => { const w = p.slice(Math.max(0, i - 1), i + 2); return w.reduce((s, x) => s + x.ele, 0) / w.length; });
    const eleAt = m => {
      if (m <= 0) return ele[0];
      if (m >= total) return ele[ele.length - 1];
      let lo = 0, hi = cum.length - 1;
      while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (cum[mid] <= m) lo = mid; else hi = mid; }
      const f = (m - cum[lo]) / ((cum[hi] - cum[lo]) || 1);
      return ele[lo] + (ele[hi] - ele[lo]) * f;
    };
    const n = Math.max(1, Math.round(total / CFG.segmentM));
    const len = total / n;
    const segs = [];
    for (let k = 0; k < n; k++) {
      const m0 = k * len, m1 = (k + 1) * len;
      const e0 = eleAt(m0), e1 = eleAt(m1);
      segs.push({ startM: m0, distM: len, gradePct: (e1 - e0) / len * 100, ele0: e0, ele1: e1 });
    }
    return segs;
  }

  /** Km « à plat » nécessaires pour ce parcours : Σ distance / ratio(pente). Compare deux courbes au même parcours. */
  function effectiveFlatKm(segments, curve) {
    return segments.reduce((s, x) => s + x.distM / ratioAt(curve, x.gradePct), 0) / 1000;
  }

  /** Facteur de forme : ce parcours est-il plus dur ou plus facile que ne le dit « D+ × 1,4 km/100 m » ? Borné. */
  function shapeFactor(segments, curve, elevKmPer100) {
    if (!segments.length) return 1;
    const distKm = segments.reduce((s, x) => s + x.distM, 0) / 1000;
    const dplus = segments.reduce((s, x) => s + Math.max(0, x.ele1 - x.ele0), 0);
    const eq = distKm + dplus / 100 * (elevKmPer100 || 1.4);
    const f = effectiveFlatKm(segments, curve) / eq;
    return Math.max(CFG.shapeMin, Math.min(CFG.shapeMax, f));
  }

  /**
   * Temps par segment, répartis pour que le total soit exactement totalSec (le niveau vient de trail-1).
   * Renvoie { segments: [{startM, distM, gradePct, sec, cumSec}], byTerrain: {montee, plat, descente: {km, sec, paceSecKm}}, flatPaceSecKm }.
   */
  function distribute(segments, curve, totalSec) {
    if (!segments.length || !(totalSec > 0)) return null;
    const raw = segments.map(x => x.distM / ratioAt(curve, x.gradePct));   // « mètres à plat » par segment
    const sumRaw = raw.reduce((a, b) => a + b, 0);
    const secPerFlatM = totalSec / sumRaw;
    let cum = 0;
    const out = segments.map((x, i) => { const sec = raw[i] * secPerFlatM; cum += sec; return { startM: x.startM, distM: x.distM, gradePct: x.gradePct, sec, cumSec: cum }; });
    const by = { montee: { km: 0, sec: 0 }, plat: { km: 0, sec: 0 }, descente: { km: 0, sec: 0 } };
    for (const s of out) {
      const k = s.gradePct > 3 ? 'montee' : s.gradePct < -3 ? 'descente' : 'plat';
      by[k].km += s.distM / 1000; by[k].sec += s.sec;
    }
    for (const k of Object.keys(by)) by[k].paceSecKm = by[k].km > 0 ? by[k].sec / by[k].km : null;
    return { segments: out, byTerrain: by, flatPaceSecKm: secPerFlatM * 1000 };
  }

  const api = { CFG, minettiCost, priorRatio, summarizeSlope, buildCurve, ratioAt, segmentsFromPoints, effectiveFlatKm, shapeFactor, distribute };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.TrailSegments = api;
})(typeof window !== 'undefined' ? window : globalThis);
