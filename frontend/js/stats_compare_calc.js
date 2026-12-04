// ============================================================================
// stats_compare_calc.js — calculs PURS de la comparaison de périodes (page Statistiques)
// ----------------------------------------------------------------------------
// Aucun DOM, aucun réseau : testé dans tests/stats_compare_calc.test.js. Une « période » est un
// intervalle de dates (une année, l'année jusqu'à une date de coupe, ou une période libre) ; on
// y filtre les activités par sport, puis on résume (totaux, allure, FC, régularité, séries…) et on
// calcule des écarts par rapport à une période de référence, avec le SENS de ce qui est « mieux ».
// Les dates des activités sont prises telles quelles (heure locale Garmin, sans fuseau).
// ============================================================================
(function (root) {
  'use strict';

  const DAY = 86400000;

  const dayStart = d => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
  const dayEnd = d => { const x = new Date(d); x.setHours(23, 59, 59, 999); return x; };
  const actDate = a => new Date(a.date || a.startTimeLocal || a.startTimeGMT || '');
  const dayKey = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const mondayOf = d => { const x = dayStart(d); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };

  // ── Périodes ────────────────────────────────────────────────────────────
  // spec : { kind:'year', year, samePeriodUntil?: Date } ou { kind:'custom', start, end, label? }
  function makePeriod(spec, now) {
    now = now || new Date();
    if (spec.kind === 'custom') {
      const start = dayStart(spec.start), end = dayEnd(spec.end);
      const fmt = d => d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
      return { id: 'c:' + dayKey(start) + ':' + dayKey(end), kind: 'custom', label: spec.label || `${fmt(start)} → ${fmt(end)}`, start, end, year: null };
    }
    const y = spec.year;
    const start = new Date(y, 0, 1, 0, 0, 0, 0);
    let end = new Date(y, 11, 31, 23, 59, 59, 999);
    if (y === now.getFullYear() && end > now) end = dayEnd(now); // l'année en cours s'arrête à aujourd'hui
    if (spec.samePeriodUntil) {
      const c = spec.samePeriodUntil;
      // Même fenêtre « 1er janvier → même jour et même mois » dans l'année y (29 février → 28)
      let e = new Date(y, c.getMonth(), c.getDate(), 23, 59, 59, 999);
      if (e.getMonth() !== c.getMonth()) e = new Date(y, c.getMonth() + 1, 0, 23, 59, 59, 999);
      if (e < end) end = e;
    }
    return { id: 'y:' + y + (spec.samePeriodUntil ? ':sp' : ''), kind: 'year', label: String(y), start, end, year: y };
  }

  const periodDays = p => Math.floor((dayStart(p.end) - dayStart(p.start)) / DAY) + 1;

  function filterActivities(all, period, sportFilter, match) {
    return (all || []).filter(a => {
      const d = actDate(a);
      if (isNaN(d) || d < period.start || d > period.end) return false;
      return match ? match(a.activityType, sportFilter) : true;
    });
  }

  // ── Résumé d'une période ───────────────────────────────────────────────
  const PACE_BANDS = [
    { key: '5k',   label: '5 km',       min: 4.5,  max: 5.5 },
    { key: '10k',  label: '10 km',      min: 9,    max: 11 },
    { key: 'semi', label: 'Semi',       min: 19,   max: 22 },
    { key: 'long', label: '25 km et +', min: 25,   max: 1e9 },
  ];

  function summarize(acts, period, isRun) {
    const days = periodDays(period);
    const t = { count: acts.length, km: 0, hours: 0, elevation: 0, calories: 0 };
    let runKm = 0, runSec = 0, hrSec = 0, hrWeighted = 0, maxHR = null;
    let vo2Sum = 0, vo2N = 0, vo2Last = null, vo2LastDate = null;
    let teAeroSum = 0, teAeroN = 0, teAnaSum = 0, teAnaN = 0;
    let longest = null, mostElev = null;
    const activeDays = new Set(), weekKm = {}, weekdays = [0, 0, 0, 0, 0, 0, 0];
    const monthly = Array.from({ length: 12 }, () => ({ km: 0, elevation: 0, hours: 0, count: 0 }));
    const bands = PACE_BANDS.map(b => ({ ...b, count: 0, best: null, sumSec: 0, sumKm: 0 }));
    const sports = {};

    acts.forEach(a => {
      const d = actDate(a);
      if (isNaN(d)) return;
      const km = a.distanceKm || 0, sec = a.durationSec || 0, el = a.elevationGain || 0;
      t.km += km; t.hours += sec / 3600; t.elevation += el; t.calories += a.calories || 0;
      const run = isRun ? isRun(a) : false;
      if (run && km > 0 && sec > 0) {
        runKm += km; runSec += sec;
        const pace = sec / km;
        bands.forEach(b => { if (km >= b.min && km <= b.max) { b.count++; b.sumSec += sec; b.sumKm += km; if (b.best == null || pace < b.best) b.best = pace; } });
      }
      if (a.avgHR > 0 && sec > 0) { hrSec += sec; hrWeighted += a.avgHR * sec; }
      if (a.maxHR > 0 && (maxHR == null || a.maxHR > maxHR)) maxHR = a.maxHR;
      if (a.vO2MaxValue > 0) { vo2Sum += a.vO2MaxValue; vo2N++; if (!vo2LastDate || d > vo2LastDate) { vo2LastDate = d; vo2Last = a.vO2MaxValue; } }
      if (a.aerobicTrainingEffect > 0) { teAeroSum += a.aerobicTrainingEffect; teAeroN++; }
      if (a.anaerobicTrainingEffect > 0) { teAnaSum += a.anaerobicTrainingEffect; teAnaN++; }
      if (km > 0 && (!longest || km > longest.km)) longest = { km, name: a.name || '', date: d, id: a.id };
      if (el > 0 && (!mostElev || el > mostElev.elevation)) mostElev = { elevation: el, name: a.name || '', date: d, id: a.id };
      activeDays.add(dayKey(d));
      const wk = dayKey(mondayOf(d)); weekKm[wk] = (weekKm[wk] || 0) + km;
      weekdays[(d.getDay() + 6) % 7]++;
      const m = monthly[d.getMonth()]; m.km += km; m.elevation += el; m.hours += sec / 3600; m.count++;
      const type = (a.activityType || 'other').toLowerCase().includes('swim') ? 'swimming' : (a.activityType || 'other');
      const s = sports[type] || (sports[type] = { count: 0, km: 0, hours: 0, elevation: 0 });
      s.count++; s.km += km; s.hours += sec / 3600; s.elevation += el;
    });

    // Série de jours actifs consécutifs la plus longue
    let streak = 0, best = 0;
    for (let i = 0; i < days; i++) {
      const dd = new Date(period.start.getFullYear(), period.start.getMonth(), period.start.getDate() + i);
      if (activeDays.has(dayKey(dd))) { streak++; if (streak > best) best = streak; } else streak = 0;
    }
    // Semaines (lundi→dimanche) couvertes par la période : actives / vides / > 50 km
    const weeks = [];
    for (let w = mondayOf(period.start); w <= period.end; w = new Date(w.getFullYear(), w.getMonth(), w.getDate() + 7)) weeks.push(dayKey(w));
    const weekVals = weeks.map(k => weekKm[k] || 0);
    const weeksEmpty = weekVals.filter(v => v === 0).length;
    const weeksOver50 = weekVals.filter(v => v >= 50).length;
    const bestWeekKm = weekVals.length ? Math.max(...weekVals) : 0;

    return {
      period, days, totals: t,
      avgPace: runKm > 0 ? runSec / runKm : null, runKm,
      avgHR: hrSec > 0 ? hrWeighted / hrSec : null, maxHR,
      vo2Avg: vo2N ? vo2Sum / vo2N : null, vo2Last,
      teAero: teAeroN ? teAeroSum / teAeroN : null, teAna: teAnaN ? teAnaSum / teAnaN : null,
      longest, mostElev,
      consistency: {
        activeDays: activeDays.size, activePct: days > 0 ? Math.round(activeDays.size / days * 100) : 0,
        longestStreak: best, weeks: weeks.length, weeksEmpty, weeksOver50, bestWeekKm,
        avgWeeklyKm: weeks.length ? t.km / weeks.length : 0, avgPerActiveWeek: weeks.length - weeksEmpty > 0 ? t.km / (weeks.length - weeksEmpty) : 0,
      },
      weekdays, monthly,
      paceBands: bands.map(b => ({ key: b.key, label: b.label, count: b.count, best: b.best, avg: b.sumKm > 0 ? b.sumSec / b.sumKm : null })),
      sports,
    };
  }

  // ── Séries pour le graphique ───────────────────────────────────────────
  // metric : 'km' | 'elevation' | 'hours' | 'count' ; mode : 'cumul' (par jour depuis le début de la
  // période) | 'month' (12 valeurs) | 'week' (par semaine depuis le début). Les points futurs d'une
  // période en cours restent absents (null) pour que la courbe s'arrête à aujourd'hui.
  function metricOf(a, metric) {
    if (metric === 'km') return a.distanceKm || 0;
    if (metric === 'elevation') return a.elevationGain || 0;
    if (metric === 'hours') return (a.durationSec || 0) / 3600;
    return 1;
  }

  function buildSeries(acts, period, metric, mode, now) {
    now = now || new Date();
    const days = periodDays(period);
    if (mode === 'month') {
      const out = Array(12).fill(0);
      acts.forEach(a => { const d = actDate(a); if (!isNaN(d)) out[d.getMonth()] += metricOf(a, metric); });
      const lastM = period.end.getMonth(), firstM = period.start.getMonth();
      return out.map((v, i) => (i < firstM || i > lastM) && period.kind === 'year' && v === 0 ? null : v);
    }
    const perDay = new Array(days).fill(0);
    acts.forEach(a => {
      const d = actDate(a); if (isNaN(d)) return;
      const i = Math.floor((dayStart(d) - dayStart(period.start)) / DAY);
      if (i >= 0 && i < days) perDay[i] += metricOf(a, metric);
    });
    if (mode === 'week') {
      const n = Math.ceil(days / 7), out = new Array(n).fill(0);
      perDay.forEach((v, i) => { out[Math.floor(i / 7)] += v; });
      return out;
    }
    const out = []; let acc = 0;
    const elapsed = Math.min(days, Math.floor((dayStart(now) - dayStart(period.start)) / DAY) + 1);
    for (let i = 0; i < days; i++) { acc += perDay[i]; out.push(i < elapsed ? acc : null); }
    return out;
  }

  // ── Écarts ─────────────────────────────────────────────────────────────
  // dir : 'up' (plus = mieux), 'down' (moins = mieux), 'neutral' (pas de jugement)
  function delta(value, ref, dir) {
    if (value == null || ref == null || isNaN(value) || isNaN(ref)) return null;
    const abs = value - ref;
    const pct = ref !== 0 ? abs / Math.abs(ref) * 100 : null;
    let verdict = 'neutral';
    if (dir !== 'neutral' && Math.abs(abs) > 1e-9) verdict = (dir === 'up') === (abs > 0) ? 'better' : 'worse';
    return { abs, pct, verdict };
  }

  const api = { PACE_BANDS, makePeriod, periodDays, filterActivities, summarize, buildSeries, delta, actDate };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.StatsCompareCalc = api;
})(typeof window !== 'undefined' ? window : globalThis);
