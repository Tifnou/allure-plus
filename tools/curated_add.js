// Ajoute des courses vérifiées à curated_races.json (le fichier relu par toutes les installations, cf. server.js).
//   node tools/curated_add.js [--unconfirmed] lot.json [lot2.json …]
//   --unconfirmed : lot dont les faits viennent de fiches d'inscription/agrégateurs et non du site de l'organisateur (affiché « à confirmer »).
// Un lot = tableau d'objets { name, city, postcode, dept, start ('AAAA-MM-JJ' ou 'AAAA-MM' si seul le mois est connu),
//   end?, activities[], distances[], url, registrationUrl?, verifiedAt? }.
// - dédoublonne (même course = même nom et même date/mois), la ligne la plus récemment vérifiée l'emporte ;
// - géocode (geo.api.gouv.fr, code postal sinon ville + département) pour que « Autour de… » fonctionne ;
// - refuse les lignes incomplètes ou aux URL non https/http ; trie par date.
// Mise à jour mensuelle « différentielle » : on n'ajoute que les nouveautés et les courses dont la date vient d'être précisée
// (une ligne datée au mois est remplacée par la ligne datée au jour de même nom).
'use strict';
const fs = require('fs');
const path = require('path');
const { sameRace, fromCurated } = require('../race_calendar_merge');

const FILE = path.join(__dirname, '..', 'curated_races.json');
const today = new Date().toISOString().slice(0, 10);

const okUrl = u => { try { return /^https?:$/.test(new URL(u).protocol); } catch (_) { return false; } };

// Commune d'après la VILLE + le département (les codes postaux écrits de mémoire sont parfois faux) ; à défaut le code postal.
// Renvoie { lat, lon, postcode } : le code postal est corrigé s'il n'appartient pas à la commune trouvée.
async function geocode(r) {
  const get = async url => { try { const j = await (await fetch(url, { signal: AbortSignal.timeout(8000) })).json(); return Array.isArray(j) && j[0] && j[0].centre ? j[0] : null; } catch (_) { return null; } };
  const F = '&fields=centre,codesPostaux&limit=1';
  let c = null;
  if (r.city) c = await get(`https://geo.api.gouv.fr/communes?nom=${encodeURIComponent(String(r.city).replace(/\s*\d+(er|e|ème)?$/i, '').split(/[(/,]/)[0].trim())}${r.dept ? '&codeDepartement=' + encodeURIComponent(r.dept) : ''}${F}`);
  if (!c && r.postcode) c = await get(`https://geo.api.gouv.fr/communes?codePostal=${encodeURIComponent(r.postcode)}${F}`);
  if (!c) return null;
  const out = { lon: c.centre.coordinates[0], lat: c.centre.coordinates[1] };
  if (Array.isArray(c.codesPostaux) && c.codesPostaux.length && !c.codesPostaux.includes(r.postcode)) out.postcode = c.codesPostaux[0];
  return out;
}

(async () => {
  const doc = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, 'utf8')) : { version: 1, races: [] };
  const added = [], skipped = [];
  const unconfirmed = process.argv.includes('--unconfirmed');   // lot relevé sur des fiches d'inscription, pas sur le site de l'organisateur
  for (const f of process.argv.slice(2).filter(a => !a.startsWith('--'))) {
    for (const raw of JSON.parse(fs.readFileSync(f, 'utf8'))) {
      const r = { ...raw, verifiedAt: raw.verifiedAt || today };
      if (unconfirmed) r.unconfirmed = true;
      if (!r.name || !/^\d{4}-\d{2}(-\d{2})?$/.test(r.start || '') || !okUrl(r.url) || (r.registrationUrl && !okUrl(r.registrationUrl))) { skipped.push(r.name || '?'); continue; }
      if (!r.end || r.start.length === 7) delete r.end;
      const cmp = fromCurated(r);
      const i = doc.races.findIndex(x => { const o = fromCurated(x); return o && sameRace(o, cmp); });
      if (i >= 0) { r.lat = doc.races[i].lat; r.lon = doc.races[i].lon; doc.races[i] = { ...doc.races[i], ...r }; continue; }
      const g = await geocode(r);
      if (g) Object.assign(r, g);
      delete r.note;
      doc.races.push(r); added.push(r.name);
    }
  }
  doc.races.sort((a, b) => a.start.localeCompare(b.start) || a.name.localeCompare(b.name, 'fr'));
  doc.updatedAt = today;
  fs.writeFileSync(FILE, JSON.stringify(doc, null, 1));
  console.log(`+${added.length} ajoutées, ${doc.races.length} au total, ${skipped.length} refusées${skipped.length ? ' : ' + skipped.join(', ') : ''}`);
})();
