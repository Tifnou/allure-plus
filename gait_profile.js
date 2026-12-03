'use strict';
/**
 * Profil de foulée — calculs PURS (aucun accès réseau, disque ni DOM), testés par
 * tests/gait_profile.test.js. Cahier des charges : AllurePlus_Cahier_des_charges_Analyse_foulee.pdf.
 *
 * Principes (voir le cahier) :
 *  - on compare le coureur à LUI-MÊME (références par allure), jamais à une norme (pas de 180 pas/min) ;
 *  - une donnée absente reste `null`, jamais 0 ; l'absence est visible ;
 *  - aucun diagnostic, aucune note : des médianes, des fourchettes P10/P90 et un niveau de confiance ;
 *  - tous les seuils sont dans CFG : ce sont des heuristiques produit à recalibrer, pas des seuils cliniques.
 *
 * Champs Garmin (audit du 03/12/2026, série activityDetailMetrics, 1 à 2 s par point) :
 *  directDoubleCadence = pas/min des DEUX pieds (directRunCadence = un seul pied, ne pas l'utiliser),
 *  directStrideLength = longueur d'UN pas en cm (cadence × longueur × 0,06 = km/h, vérifié),
 *  directGroundContactTime (ms), directVerticalOscillation (cm), directVerticalRatio (%),
 *  directPower (W), directHeartRate, directSpeed (m/s), sumDistance (m), directElevation (m), sumDuration (s).
 *  Pas d'équilibre gauche/droite sur la montre auditée → non géré (champ facultatif du cahier).
 */

// À incrémenter quand une règle de calcul change : le cache disque est alors recalculé.
const RULE_VERSION = 1;

const CFG = {
  windowSec: 30,            // fenêtres NON chevauchantes de 30 s
  minCoverage: 0.8,         // part d'échantillons valides (vitesse + cadence) exigée dans la fenêtre
  metricCoverage: 0.5,      // couverture minimale d'une métrique facultative (contact au sol, etc.)
  minRunCadence: 125,       // pas/min (deux pieds) : en dessous, c'est de la marche
  minRunSpeedMps: 1.6,      // m/s : en dessous, ce n'est pas de la course (≈ 10:25/km)
  maxSpeedCV: 0.05,         // stabilité de la vitesse dans la fenêtre (valeur du cahier ; mesuré sur 2 sorties : route 220/221
                            // fenêtres gardées à 5 % comme à 10 %, trail 130 contre 151 — le trail est naturellement plus variable)
  flatGradePct: 2,          // |pente| ≤ 2 % = « plat » (référentiel route)
  steepGradePct: 25,        // au-delà, fenêtre écartée (marche / escalade)
  bandSec: 30,              // plages d'allure de 30 s/km
  minPaceSec: 150,          // 2:30/km — filtre les valeurs aberrantes
  maxPaceSec: 720,          // 12:00/km
  // Confiance d'une plage (séances distinctes, minutes utiles) :
  insufficientBelow: { sessions: 5, minutes: 15 },
  exploitable: { sessions: 10, minutes: 30 },
  minSessionsForBand: 5,    // P10/P90 affichés seulement à partir de là (T03)
  decompositionMinSpeedGain: 0.10, // écart de vitesse mini entre deux plages pour décomposer fréquence / amplitude
  consistencyWarnPct: 5,    // écart persistant cadence × pas ↔ vitesse : contrôle qualité (jamais de correction silencieuse)
};

const METRICS = ['cad', 'stride', 'gct', 'vo', 'vr', 'hr', 'power'];

// ───────────────────────── statistiques ─────────────────────────

function median(arr) {
  const a = arr.filter(v => v != null && Number.isFinite(v)).sort((x, y) => x - y);
  if (!a.length) return null;
  const m = a.length >> 1;
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}

/** Percentile par interpolation linéaire (méthode « type 7 », celle de R et de numpy par défaut). p dans [0,1]. */
function percentile(arr, p) {
  const a = arr.filter(v => v != null && Number.isFinite(v)).sort((x, y) => x - y);
  if (!a.length) return null;
  if (a.length === 1) return a[0];
  const h = (a.length - 1) * p;
  const lo = Math.floor(h), hi = Math.ceil(h);
  return a[lo] + (a[hi] - a[lo]) * (h - lo);
}

const mean = a => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : null);
const round = (v, d) => (v == null ? null : Math.round(v * 10 ** d) / 10 ** d);

// ───────────────────────── lecture de la série Garmin ─────────────────────────

/** Contexte de pratique d'après le type d'activité Garmin ; null = pas de la course à pied. */
function classifyContext(typeKey) {
  const t = String(typeKey || '').toLowerCase();
  if (t === 'trail_running') return 'trail';
  if (t === 'treadmill_running' || t === 'indoor_running') return 'tapis';
  if (t === 'running' || t === 'street_running' || t === 'track_running') return 'route';
  return null;
}

/**
 * detail = réponse Garmin /details (metricDescriptors + activityDetailMetrics).
 * Renvoie un tableau d'échantillons normalisés ; toute valeur absente = null (jamais 0).
 */
function samplesFromDetails(detail) {
  const desc = (detail && detail.metricDescriptors) || [];
  const rows = (detail && detail.activityDetailMetrics) || [];
  const idx = {};
  for (const m of desc) idx[m.key] = m.metricsIndex;
  const get = (r, key) => {
    const i = idx[key];
    if (i == null) return null;
    const v = r.metrics[i];
    return v == null || Number.isNaN(v) ? null : v;
  };
  // 0 pour ces métriques = « pas de mesure » (montre au repos, pied en l'air), pas une vraie valeur.
  const pos = v => (v != null && v > 0 ? v : null);
  return rows.map(r => ({
    t: get(r, 'sumDuration'),
    dist: get(r, 'sumDistance'),
    speed: get(r, 'directSpeed'),
    elev: get(r, 'directElevation'),
    cad: pos(get(r, 'directDoubleCadence')),
    stride: pos(get(r, 'directStrideLength')),   // cm
    gct: pos(get(r, 'directGroundContactTime')), // ms
    vo: pos(get(r, 'directVerticalOscillation')),// cm
    vr: pos(get(r, 'directVerticalRatio')),      // %
    hr: pos(get(r, 'directHeartRate')),
    power: pos(get(r, 'directPower')),
  })).filter(s => s.t != null && s.dist != null);
}

// ───────────────────────── fenêtres de 30 s ─────────────────────────

function gradeClassOf(gradePct, context) {
  if (context === 'tapis' || gradePct == null) return 'inconnue'; // pente inconnue : jamais dans le référentiel « plat »
  if (Math.abs(gradePct) <= CFG.flatGradePct) return 'plat';
  return gradePct > 0 ? 'montee' : 'descente';
}

/**
 * Découpe en fenêtres non chevauchantes de 30 s (temps de chronomètre) et ne garde que celles qui sont
 * de la vraie course, stables et assez couvertes. Renvoie { windows, excluded: {raison: nombre} }.
 */
function buildWindows(samples, context) {
  const excluded = {};
  const skip = reason => { excluded[reason] = (excluded[reason] || 0) + 1; };
  if (!samples.length) return { windows: [], excluded };

  // pas d'échantillonnage = médiane des écarts de temps (1 s, 2 s…)
  const dts = [];
  for (let i = 1; i < samples.length && dts.length < 400; i++) {
    const d = samples[i].t - samples[i - 1].t;
    if (d > 0 && d <= 10) dts.push(d);
  }
  const dt = median(dts) || 1;
  const expected = CFG.windowSec / dt;

  const groups = new Map();
  for (const s of samples) {
    const k = Math.floor(s.t / CFG.windowSec);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(s);
  }

  const windows = [];
  for (const [k, g] of groups) {
    const valid = g.filter(s => s.speed != null && s.cad != null);
    if (valid.length / expected < CFG.minCoverage) { skip('couverture insuffisante'); continue; }

    const first = g[0], last = g[g.length - 1];
    const spanT = last.t - first.t;
    const spanD = last.dist - first.dist;
    if (spanT < CFG.windowSec * 0.6 || spanD <= 0) { skip('fenêtre incomplète'); continue; }
    const v = spanD / spanT; // m/s moyen de la fenêtre, d'après la distance (plus stable que la vitesse instantanée)

    const cad = median(valid.map(s => s.cad));
    if (cad < CFG.minRunCadence || v < CFG.minRunSpeedMps) { skip('marche ou arrêt'); continue; }

    const sp = valid.map(s => s.speed);
    const m = mean(sp);
    const cv = m > 0 ? Math.sqrt(mean(sp.map(x => (x - m) ** 2))) / m : null;
    if (cv == null || cv > CFG.maxSpeedCV) { skip('vitesse instable'); continue; }

    const pace = 1000 / v;
    if (pace < CFG.minPaceSec || pace > CFG.maxPaceSec) { skip('allure aberrante'); continue; }

    let gradePct = null;
    if (context !== 'tapis' && first.elev != null && last.elev != null && spanD >= 20) {
      gradePct = ((last.elev - first.elev) / spanD) * 100;
    }
    if (gradePct != null && Math.abs(gradePct) > CFG.steepGradePct) { skip('pente extrême'); continue; }

    const metric = key => {
      const vals = g.map(s => s[key]).filter(x => x != null);
      return vals.length / expected >= CFG.metricCoverage ? median(vals) : null; // sinon null, jamais 0
    };
    const stride = metric('stride');
    windows.push({
      k,
      pace,
      band: Math.floor(pace / CFG.bandSec) * CFG.bandSec,
      grade: gradeClassOf(gradePct, context),
      cad,
      stride: stride == null ? null : stride / 100, // cm → m
      gct: metric('gct'),
      vo: metric('vo'),
      vr: metric('vr'),
      hr: metric('hr'),
      power: metric('power'),
      // contrôle de cohérence cadence × longueur du pas ↔ vitesse mesurée (km/h), en %
      consistencyPct: stride == null ? null : Math.abs((cad * (stride / 100) * 0.06) / (v * 3.6) - 1) * 100,
    });
  }
  return { windows, excluded };
}

// ───────────────────────── résumé d'UNE activité (ce qu'on met en cache) ─────────────────────────

/**
 * meta = { id, typeKey, date, distance }. Renvoie un résumé léger (jamais les échantillons) :
 * une cellule par (terrain, plage d'allure) avec la médiane de chaque métrique sur les fenêtres retenues.
 */
function summarizeActivity(detail, meta) {
  const context = classifyContext(meta.typeKey);
  const base = {
    v: RULE_VERSION, id: String(meta.id), date: meta.date || null, context,
    distanceKm: meta.distance != null ? round(meta.distance / 1000, 2) : null,
  };
  if (!context) return { ...base, cells: {}, kept: 0, excluded: {}, noDynamics: true, qc: null };

  const samples = samplesFromDetails(detail);
  const hasCadence = samples.some(s => s.cad != null);
  if (!hasCadence) return { ...base, cells: {}, kept: 0, excluded: {}, noDynamics: true, qc: null };

  const { windows, excluded } = buildWindows(samples, context);
  const cells = {};
  for (const w of windows) {
    const key = `${w.grade}|${w.band}`;
    (cells[key] || (cells[key] = { grade: w.grade, band: w.band, ws: [] })).ws.push(w);
  }
  const out = {};
  for (const [key, c] of Object.entries(cells)) {
    const cell = { grade: c.grade, band: c.band, windows: c.ws.length, sec: c.ws.length * CFG.windowSec };
    for (const mk of METRICS) cell[mk] = round(median(c.ws.map(w => w[mk])), mk === 'stride' ? 3 : 1);
    out[key] = cell;
  }
  const devs = windows.map(w => w.consistencyPct).filter(x => x != null);
  const medDev = median(devs);
  return {
    ...base, cells: out, kept: windows.length, excluded, noDynamics: false,
    // un écart persistant déclenche un contrôle qualité, pas une correction (cahier §D)
    qc: devs.length ? { checked: devs.length, medianDeviationPct: round(medDev, 2), flagged: medDev > CFG.consistencyWarnPct } : null,
  };
}

// ───────────────────────── profil = agrégation de plusieurs activités ─────────────────────────

function confidenceOf(sessions, minutes) {
  if (sessions < CFG.insufficientBelow.sessions || minutes < CFG.insufficientBelow.minutes) return 'insuffisant';
  if (sessions >= CFG.exploitable.sessions && minutes >= CFG.exploitable.minutes) return 'exploitable';
  return 'provisoire';
}

/**
 * Médiane des médianes par activité (une longue sortie ne domine jamais, cahier §B), P10/P90 entre activités
 * (seulement si assez de séances), confiance par plage. Une activité fournie ne compte qu'une fois.
 * summaries = résumés de summarizeActivity() déjà filtrés sur la période voulue.
 */
function buildProfile(summaries) {
  const seen = new Set();
  const acts = [];
  for (const s of summaries) { // réimport / doublon : une activité = une contribution
    if (!s || s.noDynamics || !s.context || seen.has(s.id)) continue;
    seen.add(s.id);
    acts.push(s);
  }

  const byCtx = {};
  for (const a of acts) {
    for (const cell of Object.values(a.cells)) {
      const ctx = (byCtx[a.context] || (byCtx[a.context] = {}));
      const gr = (ctx[cell.grade] || (ctx[cell.grade] = {}));
      (gr[cell.band] || (gr[cell.band] = [])).push({ act: a, cell });
    }
  }

  const contexts = {};
  for (const [ctx, grades] of Object.entries(byCtx)) {
    contexts[ctx] = {};
    for (const [grade, bands] of Object.entries(grades)) {
      const rows = Object.entries(bands).map(([band, items]) => {
        const sessions = items.length;
        const minutes = items.reduce((s, it) => s + it.cell.sec, 0) / 60;
        const confidence = confidenceOf(sessions, minutes);
        const row = {
          band: Number(band), sessions, minutes: round(minutes, 1), confidence,
          paceMedian: round(median(items.map(it => Number(band) + CFG.bandSec / 2)), 0),
          contributors: items
            .map(it => ({ id: it.act.id, date: it.act.date, distanceKm: it.act.distanceKm, minutes: round(it.cell.sec / 60, 1) }))
            .sort((a, b) => String(b.date).localeCompare(String(a.date))),
        };
        for (const mk of METRICS) {
          const vals = items.map(it => it.cell[mk]).filter(x => x != null);
          const m = median(vals);
          row[mk] = m == null ? null : {
            median: round(m, mk === 'stride' ? 3 : 1),
            // une bande P10/P90 n'a de sens qu'avec assez de séances (T03)
            p10: vals.length >= CFG.minSessionsForBand ? round(percentile(vals, 0.1), mk === 'stride' ? 3 : 1) : null,
            p90: vals.length >= CFG.minSessionsForBand ? round(percentile(vals, 0.9), mk === 'stride' ? 3 : 1) : null,
            n: vals.length,
          };
        }
        return row;
      }).sort((a, b) => a.band - b.band);
      contexts[ctx][grade] = { bands: rows, decomposition: decompose(rows) };
    }
  }

  const flagged = acts.filter(a => a.qc && a.qc.flagged).length;
  return {
    ruleVersion: RULE_VERSION,
    activities: acts.length,
    contexts,
    quality: { flaggedActivities: flagged, noDynamics: summaries.filter(s => s && s.noDynamics).length },
  };
}

/**
 * Décomposition ln(v2/v1) = ln(c2/c1) + ln(L2/L1) entre la plage la plus lente et la plus rapide ayant une confiance
 * au moins provisoire. Affichée seulement si l'écart de vitesse est suffisant ; la « part » n'est donnée que si
 * les deux contributions sont positives (cahier §E). Description, jamais une classification du coureur.
 */
function decompose(rows) {
  const ok = rows.filter(r => r.confidence !== 'insuffisant' && r.cad && r.stride);
  if (ok.length < 2) return null;
  const a = ok[ok.length - 1]; // plus lente (plage la plus haute en s/km)
  const b = ok[0];             // plus rapide
  const v1 = a.cad.median * a.stride.median, v2 = b.cad.median * b.stride.median;
  if (v2 / v1 - 1 < CFG.decompositionMinSpeedGain) return null;
  const dC = Math.log(b.cad.median / a.cad.median), dL = Math.log(b.stride.median / a.stride.median);
  const both = dC > 0 && dL > 0;
  return {
    slowBand: a.band, fastBand: b.band,
    speedGainPct: round((v2 / v1 - 1) * 100, 1),
    cadenceChangePct: round((Math.exp(dC) - 1) * 100, 1),
    strideChangePct: round((Math.exp(dL) - 1) * 100, 1),
    shareFrequencyPct: both ? round((dC / (dC + dL)) * 100, 0) : null,
    shareAmplitudePct: both ? round((dL / (dC + dL)) * 100, 0) : null,
  };
}

module.exports = {
  RULE_VERSION, CFG, METRICS,
  median, percentile, classifyContext, samplesFromDetails, buildWindows,
  summarizeActivity, buildProfile, confidenceOf, decompose, gradeClassOf,
};
