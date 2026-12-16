// Site vitrine : complète la page avec la configuration publique de la marque (liens des apps,
// services ouverts, villes, moyens de paiement, contact). Sans réponse de l'API, la page reste lisible.
(function () {
  'use strict';
  var slug = document.body.getAttribute('data-slug');
  var cfg = window.__APP_CONFIG__ || {};
  var api = (cfg.apiUrl || '').replace(/\/+$/, '');
  var year = document.querySelector('[data-year]');
  if (year) year.textContent = String(new Date().getFullYear());
  if (!api || !slug) return;

  /** Lien sûr : https uniquement (jamais javascript:, data:…) */
  function safe(url) {
    return typeof url === 'string' && url.indexOf('https://') === 0 ? url : null;
  }

  function setLinks(selector, url, fallbackHint) {
    document.querySelectorAll(selector).forEach(function (a) {
      if (url) {
        a.href = url;
        a.removeAttribute('aria-disabled');
        a.rel = 'noopener';
      } else if (fallbackHint && a.getAttribute('href') === '#') {
        a.textContent = fallbackHint;
      }
    });
  }

  fetch(api + '/api/v1/public/tenants/' + encodeURIComponent(slug) + '/config', { credentials: 'omit' })
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (c) {
      if (!c) return;
      var b = c.branding || {};
      setLinks('[data-app="passenger"]', safe(b.passengerAppUrl), 'Bientôt sur Google Play');
      setLinks('a.btn[data-app="driver"][href="#"]', safe(b.driverAppUrl), 'App chauffeur bientôt disponible');
      setLinks('[data-link="terms"]', safe(b.termsUrl));
      setLinks('[data-link="privacy"]', safe(b.privacyUrl));

      var f = c.features || {};
      document.querySelectorAll('[data-feature]').forEach(function (el) {
        var key = el.getAttribute('data-feature');
        if (key !== 'always' && f[key] === false) el.hidden = true;
      });

      var cities = (c.cities || []).map(function (x) { return x.name; }).filter(Boolean);
      var citiesEl = document.querySelector('[data-cities]');
      if (citiesEl && cities.length) citiesEl.textContent = cities.slice(0, 6).join(', ');

      var pays = (c.paymentMethods || []).map(function (p) { return p.label; }).filter(Boolean);
      var paysEl = document.querySelector('[data-payments]');
      if (paysEl && pays.length) paysEl.textContent = pays.join(', ');

      var s = c.support || {};
      var supportEl = document.querySelector('[data-support]');
      var parts = [];
      if (s.phone) parts.push('Téléphone : ' + s.phone);
      if (s.whatsapp) parts.push('WhatsApp : ' + s.whatsapp);
      if (s.email) parts.push('E-mail : ' + s.email);
      if (supportEl && parts.length) supportEl.textContent = 'Une équipe locale vous répond. ' + parts.join(' · ');
      var contact = document.querySelector('[data-link="contact"]');
      if (contact && s.email) contact.href = 'mailto:' + s.email;

      var legal = (c.legal && c.legal.name) || b.legalName;
      var legalEl = document.querySelector('[data-legal]');
      if (legalEl && legal) legalEl.textContent = legal;
    })
    .catch(function () { /* page statique suffisante hors ligne */ });
})();
