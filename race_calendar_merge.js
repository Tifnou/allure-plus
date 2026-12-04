// race_calendar_merge.js — fusion des sources du calendrier des courses (Localrun.fr + Trail Horizon).
// Fonctions PURES (testées : tests/race_calendar_merge.test.js). Format commun d'une course du calendrier :
//   { id, source:'localrun'|'trailhorizon', name, city, postcode, dept, region, start, end, lat, lon,
//     activities[], distances[], url, formats[]?, registrationUrl?, siteUrl?, rating?, verifiedAt? }
'use strict';

const norm = s => String(s == null ? '' : s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// Départements → (code, région). Trail Horizon donne le plus souvent le DÉPARTEMENT dans « region » ; le filtre « Région »
// du calendrier (noms Localrun/INSEE) en a besoin.
const REGIONS = {
  'Auvergne-Rhône-Alpes': '01 Ain,03 Allier,07 Ardèche,15 Cantal,26 Drôme,38 Isère,42 Loire,43 Haute-Loire,63 Puy-de-Dôme,69 Rhône,73 Savoie,74 Haute-Savoie',
  'Bourgogne-Franche-Comté': '21 Côte-d\'Or,25 Doubs,39 Jura,58 Nièvre,70 Haute-Saône,71 Saône-et-Loire,89 Yonne,90 Territoire de Belfort',
  'Bretagne': '22 Côtes-d\'Armor,29 Finistère,35 Ille-et-Vilaine,56 Morbihan',
  'Centre-Val de Loire': '18 Cher,28 Eure-et-Loir,36 Indre,37 Indre-et-Loire,41 Loir-et-Cher,45 Loiret',
  'Corse': '2A Corse-du-Sud,2B Haute-Corse',
  'Grand Est': '08 Ardennes,10 Aube,51 Marne,52 Haute-Marne,54 Meurthe-et-Moselle,55 Meuse,57 Moselle,67 Bas-Rhin,68 Haut-Rhin,88 Vosges',
  'Hauts-de-France': '02 Aisne,59 Nord,60 Oise,62 Pas-de-Calais,80 Somme',
  'Île-de-France': '75 Paris,77 Seine-et-Marne,78 Yvelines,91 Essonne,92 Hauts-de-Seine,93 Seine-Saint-Denis,94 Val-de-Marne,95 Val-d\'Oise',
  'Normandie': '14 Calvados,27 Eure,50 Manche,61 Orne,76 Seine-Maritime',
  'Nouvelle-Aquitaine': '16 Charente,17 Charente-Maritime,19 Corrèze,23 Creuse,24 Dordogne,33 Gironde,40 Landes,47 Lot-et-Garonne,64 Pyrénées-Atlantiques,79 Deux-Sèvres,86 Vienne,87 Haute-Vienne',
  'Occitanie': '09 Ariège,11 Aude,12 Aveyron,30 Gard,31 Haute-Garonne,32 Gers,34 Hérault,46 Lot,48 Lozère,65 Hautes-Pyrénées,66 Pyrénées-Orientales,81 Tarn,82 Tarn-et-Garonne',
  'Pays de la Loire': '44 Loire-Atlantique,49 Maine-et-Loire,53 Mayenne,72 Sarthe,85 Vendée',
  "Provence-Alpes-Côte d'Azur": '04 Alpes-de-Haute-Provence,05 Hautes-Alpes,06 Alpes-Maritimes,13 Bouches-du-Rhône,83 Var,84 Vaucluse',
  'La Réunion': '974 La Réunion', 'Guyane': '973 Guyane', 'Martinique': '972 Martinique', 'Guadeloupe': '971 Guadeloupe', 'Mayotte': '976 Mayotte',
};
const DEPT_INDEX = new Map();
Object.entries(REGIONS).forEach(([region, list]) => list.split(',').forEach(item => {
  const i = item.indexOf(' '); DEPT_INDEX.set(norm(item.slice(i + 1)), { code: item.slice(0, i), region });
}));
const REGION_NAMES = new Map(Object.keys(REGIONS).map(r => [norm(r), r]));

/** { dept (code), deptName, region } d'après le champ « region » de Trail Horizon (département, ou parfois région). */
function resolveRegion(label) {
  const k = norm(label);
  if (DEPT_INDEX.has(k)) { const d = DEPT_INDEX.get(k); return { dept: d.code, region: d.region }; }
  if (REGION_NAMES.has(k)) return { dept: '', region: REGION_NAMES.get(k) };
  return { dept: '', region: '' };
}

function fromTrailHorizon(r) {
  if (!r || !r.name || !r.nextDate) return null;
  const { dept, region } = resolveRegion(r.region);
  const formats = (r.formats || []).filter(f => f.distance > 0 || f.name);
  const dists = [...new Set(formats.map(f => f.distance).filter(d => d > 0))].sort((a, b) => a - b);
  const first = formats.find(f => f.startAt && f.hasStartTime !== false);
  return {
    id: 'th:' + r.id, source: 'trailhorizon',
    name: r.name, city: r.city || '', postcode: '', dept, region: region || '',
    start: r.nextDate, end: r.nextDate, lat: r.lat, lon: r.lon,
    activities: ['Trail'], distances: dists,
    url: r.url || null, siteUrl: r.website || null, registrationUrl: r.registration || null,
    rating: r.rating, verifiedAt: r.verifiedAt || null,
    formats: formats.map(f => ({ name: f.name, distance: f.distance, elevation: f.elevation, category: f.category, price: f.price, currency: f.currency, startAt: f.startAt, hasStartTime: f.hasStartTime, registrationStatus: f.registrationStatus, registrationOpensAt: f.registrationOpensAt })),
    firstStartAt: first ? first.startAt : null,
  };
}

// Doublon : même jour (±1), et même ville OU noms qui se contiennent / très proches. Trail Horizon l'emporte (données plus riches).
const dayDiff = (a, b) => Math.abs((Date.parse(a + 'T00:00:00Z') - Date.parse(b + 'T00:00:00Z')) / 86400000);
const STOP = new Set(['de', 'du', 'des', 'la', 'le', 'les', 'l', 'd', 'trail', 'course', 'run', 'semi', 'marathon', 'et', 'en', 'sur', 'a']);
const words = s => norm(s).split(' ').filter(w => w.length > 1 && !STOP.has(w));
function sameRace(a, b) {
  if (dayDiff(a.start, b.start) > 1) return false;
  const na = norm(a.name), nb = norm(b.name);
  if (na === nb || na.includes(nb) || nb.includes(na)) return true;
  const wa = words(a.name), wb = words(b.name);
  if (!wa.length || !wb.length) return false;
  const shared = wa.filter(w => wb.includes(w)).length;
  const sameCity = norm(a.city) && norm(a.city) === norm(b.city);
  return shared / Math.min(wa.length, wb.length) >= (sameCity ? 0.5 : 0.8);
}

/** Fusionne les deux listes : les courses Trail Horizon remplacent leur doublon Localrun. */
function mergeCalendars(localrun, trail) {
  const th = (trail || []).map(fromTrailHorizon).filter(Boolean);
  const kept = (localrun || []).filter(l => !th.some(t => sameRace(l, t)));
  return { courses: kept.concat(th), duplicates: (localrun || []).length - kept.length, trailCount: th.length };
}

module.exports = { resolveRegion, fromTrailHorizon, sameRace, mergeCalendars };
