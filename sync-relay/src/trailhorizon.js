// Catalogue Trail Horizon (https://trailhorizon.fr/developers/docs) — côté Worker UNIQUEMENT.
// L'API est « serveur à serveur » : la clé (th_live_…) ne doit jamais être embarquée dans l'appli installée
// (elle serait lisible par tous). Le Worker la garde en secret, télécharge le catalogue de France une fois par jour
// et le sert, déjà allégé, aux installations Allure+ (qui n'appellent jamais Trail Horizon directement).
// Fonctions pures + fetch injectable : testées dans tests/trailhorizon.test.js.

const API_BASE = 'https://trailhorizon.fr/api/v1';

const dateOnly = v => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v)) ? v.slice(0, 10) : null;
const num = v => (typeof v === 'number' && isFinite(v)) ? v : null;

// Un champ non autorisé pour le compte est ABSENT de la réponse (jamais null) : tout est donc facultatif ici.
export function normalizeRace(r) {
  if (!r || typeof r !== 'object' || !r.name) return null;
  const loc = r.location || {}, links = r.links || {};
  return {
    id: String(r.id || r.slug || r.name),
    name: String(r.name),
    url: typeof r.url === 'string' ? r.url : null,           // à reprendre TEL QUEL (paramètres utm compris)
    status: r.status || null,
    nextDate: dateOnly(r.nextEditionDate),
    verifiedAt: dateOnly(r.verifiedAt),
    rating: num(r.averageRating),
    city: loc.city || '', region: loc.region || '', country: loc.country || '',
    lat: num(loc.lat), lon: num(loc.lon),
    website: links.website || null, registration: links.registration || null,
    formats: (Array.isArray(r.formats) ? r.formats : []).map(f => ({
      name: f.name || '', distance: num(f.distance), elevation: num(f.elevation), category: f.category || null,
      price: num(f.price), currency: f.currency || null,
      startAt: typeof f.startAt === 'string' ? f.startAt : null, hasStartTime: f.hasStartTime !== false,
      registrationStatus: f.registrationStatus || null, registrationOpensAt: dateOnly(f.registrationOpensAt),
      maxParticipants: num(f.maxParticipants),
    })),
  };
}

function headers(env) {
  return {
    Authorization: `Bearer ${env.TRAILHORIZON_KEY}`,
    'X-TrailHorizon-Origin': env.TRAILHORIZON_ORIGIN || '',
    Accept: 'application/json',
  };
}

// Télécharge les courses de France à venir (pagination par curseur). Si le compte n'a pas le droit d'utiliser un filtre
// (403 field_not_allowed), on retente SANS filtre et on filtre localement. Limite de pages : garde-fou (quotas).
export async function fetchCatalog(env, todayStr, fetchImpl, maxPages) {
  const doFetch = fetchImpl || fetch;
  const limitPages = maxPages || 40;
  let useFilters = true, cursor = null, pages = 0, partial = false;
  const out = [];
  while (pages < limitPages) {
    const p = new URLSearchParams({ limit: '100' });
    if (useFilters) { p.set('country', 'france'); p.set('nextEditionFrom', todayStr); }
    if (cursor) p.set('cursor', cursor);
    const res = await doFetch(`${API_BASE}/races?${p}`, { headers: headers(env) });
    if (res.status === 403 && useFilters && !cursor) {
      const body = await res.json().catch(() => ({}));
      if (body && body.error && body.error.code === 'field_not_allowed') { useFilters = false; continue; }
      throw new Error('Trail Horizon : accès refusé (' + ((body.error && body.error.code) || 403) + ')');
    }
    if (res.status === 429) { partial = out.length > 0; if (!partial) throw new Error('Trail Horizon : quota atteint'); break; }
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error('Trail Horizon : ' + ((body.error && body.error.code) || res.status));
    }
    const j = await res.json();
    (j.data || []).forEach(r => { const n = normalizeRace(r); if (n) out.push(n); });
    pages++;
    if (!j.hasMore || !j.nextCursor) break;
    cursor = j.nextCursor;
    if (pages >= limitPages) partial = true;
  }
  const races = out.filter(r => r.nextDate && r.nextDate >= todayStr && r.status !== 'DISCONTINUED'
    && (!r.country || r.country.toLowerCase() === 'france'));
  return { races, partial, pages };
}
