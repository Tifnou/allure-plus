const test = require('node:test');
const assert = require('node:assert');
const { extractOfficialLinks, safeUrl } = require('../race_links.js');

const html = `
<a href="https://www.facebook.com/localrun.event"></a>
<a href="https://sport.ikinoa.com/fr/evt/corrida-6746"> S'inscrire </a>
<a href="https://sport.ikinoa.com/fr/evt/autre"><span>S’inscrire</span></a>
<a href="https://www.ville-lariche.fr">Site officiel de Ville de La Riche</a>
<a href="https://calendar.google.com/calendar/render?x=1&#038;y=2">Google Agenda</a>`;

test('lien d\'inscription et site officiel', () => {
  const r = extractOfficialLinks(html);
  assert.strictEqual(r.registrationUrl, 'https://sport.ikinoa.com/fr/evt/corrida-6746');
  assert.strictEqual(r.siteUrl, 'https://www.ville-lariche.fr/');
});

test('rien d\'officiel : null, jamais un lien Localrun ou réseau social', () => {
  const r = extractOfficialLinks('<a href="https://localrun.fr/x">S\'inscrire</a><a href="https://www.facebook.com/a">Site officiel</a>');
  assert.deepStrictEqual(r, { registrationUrl: null, siteUrl: null });
});

test('protocoles refusés', () => {
  assert.strictEqual(safeUrl('javascript:alert(1)'), null);
  assert.strictEqual(safeUrl('https://exemple.fr/a?b=1&amp;c=2'), 'https://exemple.fr/a?b=1&c=2');
});
