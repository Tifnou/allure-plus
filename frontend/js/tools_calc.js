// ============================================================================
// tools_calc.js — calculs PURS de la page « Outils » (calculateur d'allure, équivalences, plan de passages)
// ----------------------------------------------------------------------------
// Aucun DOM, aucun réseau : testé dans tests/tools_calc.test.js. Les zones d'allure ne sont JAMAIS dupliquées
// ici : zoneForPace reçoit ALLURE_PLUS_ZONES en paramètre (source unique : campus.js).
// ============================================================================
(function (root) {
  'use strict';

  const STANDARD_DISTANCES = [
    { key: '1k', label: '1 km', km: 1 }, { key: '5k', label: '5 km', km: 5 }, { key: '10k', label: '10 km', km: 10 },
    { key: '15k', label: '15 km', km: 15 }, { key: '20k', label: '20 km', km: 20 }, { key: 'semi', label: 'Semi-marathon', km: 21.0975 },
    { key: '30k', label: '30 km', km: 30 }, { key: 'mara', label: 'Marathon', km: 42.195 },
  ];
  const RIEGEL_EXPONENT = 1.06;

  // « 1:23:45 », « 1h23'45 », « 45:30 », « 4'27 », « 4:27 » → secondes ; un seul nombre = minutes. null si illisible.
  function parseDuration(str) {
    if (str == null) return null;
    let s = String(str).trim().toLowerCase().replace(/[’′]/g, "'").replace(/[″”"]/g, '').replace(/\/km$/, '').trim();
    if (!s) return null;
    s = s.replace(/h/g, ':').replace(/['m]/g, ':').replace(/s$/, '').replace(/:+$/, '').replace(/\s+/g, '');
    if (!/^\d+(?:[.,]\d+)?(?::\d+(?:[.,]\d+)?){0,2}$/.test(s)) return null;
    const parts = s.split(':').map(p => parseFloat(p.replace(',', '.')));
    if (parts.some(isNaN)) return null;
    let sec;
    if (parts.length === 1) sec = parts[0] * 60;
    else if (parts.length === 2) sec = parts[0] * 60 + parts[1];
    else sec = parts[0] * 3600 + parts[1] * 60 + parts[2];
    return sec > 0 ? sec : null;
  }

  // Masque de saisie : ne garde que les chiffres et place les « : » en partant de la droite (secondes, minutes, heures).
  // « 427 » → « 4:27 » ; « 14500 » → « 1:45:00 ». maxGroups : 2 pour une allure (mm:ss), 3 pour un temps (h:mm:ss).
  function maskTime(value, maxGroups) {
    const max = (maxGroups || 3) * 2;
    let d = String(value == null ? '' : value).replace(/\D/g, '').slice(-max).replace(/^0+(?=\d{3,})/, '');
    if (!d) return '';
    const groups = [];
    while (d.length > 2) { groups.unshift(d.slice(-2)); d = d.slice(0, -2); }
    groups.unshift(d);
    return groups.join(':');
  }

  const pad = n => String(n).padStart(2, '0');
  // 3725 → « 1:02:05 » ; 267 → « 4:27 »
  function fmtTime(sec) {
    if (sec == null || !isFinite(sec)) return '—';
    const t = Math.round(sec), h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
    return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
  }
  const fmtPace = sec => sec == null || !isFinite(sec) ? '—' : fmtTime(sec) + '/km';
  const speedFromPace = sec => sec > 0 ? 3600 / sec : null;      // km/h
  const paceFromSpeed = kmh => kmh > 0 ? 3600 / kmh : null;      // s/km

  // Temps pour chaque distance usuelle (+ une distance libre éventuelle) à allure constante.
  function timesAtPace(paceSecKm, freeKm) {
    const rows = STANDARD_DISTANCES.map(d => ({ ...d, sec: paceSecKm * d.km }));
    if (freeKm > 0) rows.push({ key: 'free', label: `${String(Math.round(freeKm * 100) / 100).replace('.', ',')} km`, km: freeKm, sec: paceSecKm * freeKm, free: true });
    return rows;
  }

  // Équivalences de performances par la loi de Riegel : t2 = t1 × (d2/d1)^exposant.
  function equivalences(distKm, timeSec, exponent, freeKm) {
    const e = exponent > 1 ? exponent : RIEGEL_EXPONENT;
    const rows = STANDARD_DISTANCES.map(d => ({ ...d }));
    if (freeKm > 0) rows.push({ key: 'free', label: `${String(Math.round(freeKm * 100) / 100).replace('.', ',')} km`, km: freeKm, free: true });
    return rows.map(r => {
      const sec = timeSec * Math.pow(r.km / distKm, e);
      return { ...r, sec, paceSec: sec / r.km, same: Math.abs(r.km - distKm) < 0.01 };
    });
  }

  // Plan de passages : répartition d'un temps total sur une distance.
  // skew : écart relatif d'allure entre le début et la fin (0 = régulier ; < 0 = négatif split : on finit plus vite ;
  // > 0 = on finit plus lentement). L'allure varie LINÉAIREMENT avec la position, puis est recalée pour que le total soit exact.
  function splitsPlan(distKm, totalSec, skew, stepKm) {
    if (!(distKm > 0) || !(totalSec > 0)) return [];
    const step = stepKm > 0 ? stepKm : 1, a = skew || 0;
    const segs = [];
    for (let d = 0; d < distKm - 1e-9; d += step) segs.push({ from: d, len: Math.min(step, distKm - d) });
    const w = segs.map(s => 1 + a * (2 * ((s.from + s.len / 2) / distKm) - 1));
    const c = totalSec / segs.reduce((acc, s, i) => acc + w[i] * s.len, 0);
    let cum = 0;
    return segs.map((s, i) => {
      const paceSec = w[i] * c, sec = paceSec * s.len;
      cum += sec;
      return { endKm: s.from + s.len, len: s.len, paceSec, segSec: sec, cumSec: cum };
    });
  }

  // Zone d'allure correspondant à une allure, d'après les zones fournies (ALLURE_PLUS_ZONES) et la VMA (km/h).
  // Renvoie { pct (part de la VMA, ex. 0.78), key, label, between } : la zone dont la plage contient l'allure, sinon
  // la plus proche en dessous (between = « entre deux zones »).
  function zoneForPace(paceSecKm, vma, zones) {
    if (!(paceSecKm > 0) || !(vma > 0) || !zones) return null;
    const pct = (3600 / paceSecKm) / vma;
    const list = Object.entries(zones).filter(([, z]) => !z.noTarget && !z.isSweetSpot).map(([key, z]) => ({ key, ...z })).sort((a, b) => a.pctLow - b.pctLow);
    const hit = list.find(z => pct >= z.pctLow - 1e-9 && pct <= z.pctHigh + 1e-9);
    if (hit) return { pct, key: hit.key, label: hit.label, color: hit.color, between: false };
    const below = list.filter(z => z.pctHigh < pct).pop();
    if (below) return { pct, key: below.key, label: below.label, color: below.color, between: true };
    return { pct, key: null, label: pct < list[0].pctLow ? 'Plus lent que l’endurance fondamentale' : '', color: '#94a3b8', between: false };
  }

  const api = { maskTime, STANDARD_DISTANCES, RIEGEL_EXPONENT, parseDuration, fmtTime, fmtPace, speedFromPace, paceFromSpeed, timesAtPace, equivalences, splitsPlan, zoneForPace };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ToolsCalc = api;
})(typeof window !== 'undefined' ? window : globalThis);
