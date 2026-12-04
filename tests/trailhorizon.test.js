const test = require('node:test');
const assert = require('node:assert');

const sample = (id, name, date, extra) => ({
  id, name, url: `https://trailhorizon.fr/races/europe/france/x/${id}?utm_source=p`, status: 'ACTIVE', nextEditionDate: date + 'T00:00:00.000Z',
  location: { city: 'Annecy', lat: 45.9, lon: 6.1, region: 'Haute-Savoie', country: 'France' },
  links: { website: 'https://trailhorizon.fr/go/a', registration: 'https://trailhorizon.fr/go/b' },
  formats: [{ id: 'f1', name: 'Grand', distance: 52.4, elevation: 3100, category: '50K', price: 85, currency: 'EUR', startAt: '2027-06-12T05:00:00.000Z', registrationStatus: 'OPEN', secret: 'x' }],
  ...extra,
});
const resp = (status, body) => ({ status, ok: status >= 200 && status < 300, json: async () => body });

test('normalisation : champs gardés, inconnus ignorés, absents tolérés', async () => {
  const { normalizeRace } = await import('../sync-relay/src/trailhorizon.js');
  const n = normalizeRace(sample('a', 'Trail A', '2027-06-12'));
  assert.strictEqual(n.nextDate, '2027-06-12');
  assert.strictEqual(n.formats[0].price, 85);
  assert.strictEqual(n.formats[0].secret, undefined);
  assert.ok(n.url.includes('utm_source=p'));
  const bare = normalizeRace({ id: 'b', name: 'Nu' });
  assert.strictEqual(bare.nextDate, null); assert.deepStrictEqual(bare.formats, []);
  assert.strictEqual(normalizeRace({}), null);
});

test('pagination par curseur + filtrage local', async () => {
  const { fetchCatalog } = await import('../sync-relay/src/trailhorizon.js');
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push(url); assert.match(opts.headers.Authorization, /^Bearer th_live_/);
    if (!url.includes('cursor=')) return resp(200, { data: [sample('a', 'A', '2027-06-12'), sample('old', 'Vieux', '2026-01-01')], hasMore: true, nextCursor: 'a' });
    return resp(200, { data: [sample('c', 'C', '2027-07-01', { status: 'DISCONTINUED' }), sample('d', 'D', '2027-08-01', { location: { city: 'Zurich', country: 'Suisse', region: 'Zurich' } }), sample('e', 'E', '2027-09-01')], hasMore: false });
  };
  const r = await fetchCatalog({ TRAILHORIZON_KEY: 'th_live_x', TRAILHORIZON_ORIGIN: 'allure.fr' }, '2026-12-04', fetchImpl);
  assert.deepStrictEqual(r.races.map(x => x.id), ['a', 'e']);
  assert.strictEqual(calls.length, 2);
  assert.ok(calls[0].includes('country=france') && calls[0].includes('nextEditionFrom=2026-12-04'));
});

test('filtre refusé (field_not_allowed) : on retente sans filtre', async () => {
  const { fetchCatalog } = await import('../sync-relay/src/trailhorizon.js');
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    if (url.includes('country=')) return resp(403, { error: { code: 'field_not_allowed' } });
    return resp(200, { data: [sample('a', 'A', '2027-06-12')], hasMore: false });
  };
  const r = await fetchCatalog({ TRAILHORIZON_KEY: 'k' }, '2026-12-04', fetchImpl);
  assert.strictEqual(r.races.length, 1);
  assert.ok(!calls[1].includes('country='));
});

test('quota atteint : résultat partiel conservé ; clé refusée : erreur claire', async () => {
  const { fetchCatalog } = await import('../sync-relay/src/trailhorizon.js');
  let n = 0;
  const r = await fetchCatalog({ TRAILHORIZON_KEY: 'k' }, '2026-12-04', async () => (++n === 1 ? resp(200, { data: [sample('a', 'A', '2027-06-12')], hasMore: true, nextCursor: 'a' }) : resp(429, {})));
  assert.strictEqual(r.partial, true); assert.strictEqual(r.races.length, 1);
  await assert.rejects(() => fetchCatalog({ TRAILHORIZON_KEY: 'k' }, '2026-12-04', async () => resp(401, { error: { code: 'invalid_api_key' } })), /invalid_api_key/);
});
