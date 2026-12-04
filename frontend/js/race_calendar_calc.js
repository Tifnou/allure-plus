// ============================================================================
// race_calendar_calc.js — calculs PURS de la page « Calendrier des courses »
// ----------------------------------------------------------------------------
// Aucun DOM, aucun réseau : testé dans tests/race_calendar_calc.test.js. Les courses viennent de
// /api/races/calendar (jeu de données ouvert Localrun.fr). Ici : filtrer (région, période, activité,
// distance, texte), trier par date, lister les valeurs disponibles pour les filtres.
// Les dates sont des chaînes « AAAA-MM-JJ » comparées telles quelles (pas de fuseau).
// ============================================================================
(function (root) {
  'use strict';

  const NO_REGION = 'Région non précisée';

  // Plages de distance (km) : une course est retenue si UNE de ses distances tombe dans une plage cochée.
  const DISTANCE_BANDS = [
    { key: '5k',   label: '5 km',     min: 4,    max: 6.5 },
    { key: '10k',  label: '10 km',    min: 8,    max: 12 },
    { key: 'semi', label: 'Semi',     min: 19,   max: 22 },
    { key: 'mara', label: 'Marathon', min: 41.5, max: 43.5 },
    { key: 'ultra', label: 'Ultra',   min: 44,   max: 1e9 },
  ];

  const norm = s => String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  const regionOf = c => c.region || NO_REGION;

  // criteria : { regions:[], from:'AAAA-MM-JJ', to:'AAAA-MM-JJ', activities:[], bands:[], text:'', near:{lat,lon,radiusKm}|null }
  function filterRaces(courses, criteria, today) {
    const c = criteria || {};
    const regions = c.regions || [], acts = c.activities || [], bands = c.bands || [];
    const text = norm(c.text);
    const from = c.from || today || '';
    const bandDefs = DISTANCE_BANDS.filter(b => bands.includes(b.key));
    return (courses || []).filter(r => {
      if (r.end < from) return false;                       // déjà terminée
      if (c.to && r.start > c.to) return false;             // commence après la période
      if (regions.length && !regions.includes(regionOf(r))) return false;
      if (acts.length && !r.activities.some(a => acts.includes(a))) return false;
      if (bandDefs.length && !r.distances.some(d => bandDefs.some(b => d >= b.min && d <= b.max))) return false;
      if (c.near && c.near.radiusKm > 0) {
        if (r.lat == null || r.lon == null) return false;
        if (distanceKm(c.near.lat, c.near.lon, r.lat, r.lon) > c.near.radiusKm) return false;
      }
      if (text && !(norm(r.name) + ' ' + norm(r.city) + ' ' + norm(r.postcode) + ' ' + norm(r.dept)).includes(text)) return false;
      return true;
    }).sort((a, b) => a.start.localeCompare(b.start) || a.name.localeCompare(b.name, 'fr'));
  }

  // Valeurs proposées par les filtres, avec le nombre de courses (sur la liste donnée).
  function facets(courses) {
    const count = (arr) => {
      const m = new Map();
      arr.forEach(v => m.set(v, (m.get(v) || 0) + 1));
      return [...m.entries()].map(([value, n]) => ({ value, n }));
    };
    const regions = count((courses || []).map(regionOf)).sort((a, b) => (a.value === NO_REGION) - (b.value === NO_REGION) || a.value.localeCompare(b.value, 'fr'));
    const activities = count((courses || []).flatMap(r => r.activities)).sort((a, b) => b.n - a.n);
    return { regions, activities };
  }

  // « 12 km · 21,1 km · 42,2 km » (les décimales inutiles sont retirées)
  function formatDistances(distances) {
    const fmt = d => (Math.round(d * 10) / 10).toString().replace('.', ',') + ' km';
    return (distances || []).slice().sort((a, b) => a - b).map(fmt);
  }

  // « sam. 6 déc. 2026 » ou « 6 → 7 déc. 2026 » (jours de la même année)
  function formatDateRange(start, end, locale) {
    const p = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
    const s = p(start), e = p(end || start);
    if (start === end || !end) return s.toLocaleDateString(locale || 'fr-FR', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
    const sameMonth = s.getMonth() === e.getMonth() && s.getFullYear() === e.getFullYear();
    const a = s.toLocaleDateString(locale || 'fr-FR', sameMonth ? { day: 'numeric' } : { day: 'numeric', month: 'short' });
    return a + ' → ' + e.toLocaleDateString(locale || 'fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
  }

  // Distance à vol d'oiseau (km) entre deux points : repère « près de chez moi » facultatif.
  function distanceKm(lat1, lon1, lat2, lon2) {
    const R = 6371, rad = x => x * Math.PI / 180;
    const dLat = rad(lat2 - lat1), dLon = rad(lon2 - lon1);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }

  const api = { NO_REGION, DISTANCE_BANDS, filterRaces, facets, formatDistances, formatDateRange, distanceKm };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.RaceCalendarCalc = api;
})(typeof window !== 'undefined' ? window : globalThis);
