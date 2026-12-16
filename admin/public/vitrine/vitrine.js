// Site vitrine : animations légères (menu, apparition au défilement, mot qui change) et contenu tiré de la
// configuration publique de la marque (liens des apps, services ouverts, villes, paiements, contacts).
// Sans réponse de l'API, la page reste complète : chaque bouton mène à une section ou une page existante.
(function () {
  'use strict';
  var doc = document;
  var root = doc.documentElement;
  root.classList.remove('no-js');
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // année du pied de page, toujours à jour
  doc.querySelectorAll('[data-year]').forEach(function (el) { el.textContent = String(new Date().getFullYear()); });

  // en-tête : ombre au défilement
  var top = doc.querySelector('[data-top]');
  function onScroll() { if (top) top.classList.toggle('scrolled', window.scrollY > 8); }
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  // menu mobile
  var burger = doc.querySelector('[data-burger]');
  var menu = doc.querySelector('[data-menu]');
  function setMenu(open) {
    if (!burger || !menu) return;
    burger.setAttribute('aria-expanded', open ? 'true' : 'false');
    burger.setAttribute('aria-label', open ? 'Fermer le menu' : 'Ouvrir le menu');
    menu.classList.toggle('open', open);
  }
  if (burger && menu) {
    burger.addEventListener('click', function () { setMenu(burger.getAttribute('aria-expanded') !== 'true'); });
    menu.querySelectorAll('a').forEach(function (a) { a.addEventListener('click', function () { setMenu(false); }); });
    doc.addEventListener('keydown', function (e) { if (e.key === 'Escape') setMenu(false); });
  }

  // apparition au défilement et lien actif du menu
  var revealed = doc.querySelectorAll('[data-reveal]');
  if ('IntersectionObserver' in window && !reduce) {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); }
      });
    }, { threshold: 0.12, rootMargin: '0px 0px -40px 0px' });
    revealed.forEach(function (el) { io.observe(el); });

    var links = {};
    if (menu) menu.querySelectorAll('a[href^="#"]').forEach(function (a) { links[a.getAttribute('href').slice(1)] = a; });
    var spy = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        var a = links[e.target.id];
        if (a) a.classList.toggle('active', e.isIntersecting);
      });
    }, { rootMargin: '-45% 0px -50% 0px' });
    Object.keys(links).forEach(function (id) { var s = doc.getElementById(id); if (s) spy.observe(s); });
  } else {
    revealed.forEach(function (el) { el.classList.add('in'); });
  }

  // mot qui change dans l'accroche
  var rot = doc.querySelector('[data-rotate]');
  if (rot && !reduce) {
    var words = rot.getAttribute('data-rotate').split('|');
    var i = 0;
    setInterval(function () {
      rot.classList.add('out');
      setTimeout(function () {
        i = (i + 1) % words.length;
        rot.textContent = words[i];
        rot.classList.remove('out');
      }, 350);
    }, 2600);
  }

  /** Lien sûr : https uniquement (jamais javascript:, data:…) */
  function safe(url) {
    return typeof url === 'string' && url.indexOf('https://') === 0 ? url : null;
  }

  /** Numéro réel : 8 à 15 chiffres, et pas un numéro d'exemple fait de zéros (ex. "+22700000000") */
  function realPhone(p) {
    var n = String(p || '').replace(/[\s.\-()]/g, '');
    if (!/^\+?\d{8,15}$/.test(n)) return null;
    if (/^\+?\d{3}0{6,}$/.test(n)) return null;
    return n;
  }

  function channel(kind, href, label) {
    var a = doc.querySelector('[data-channel="' + kind + '"]');
    if (!a) return false;
    a.href = href;
    a.querySelector('[data-value]').textContent = label;
    a.hidden = false;
    if (href.indexOf('https://') === 0) { a.target = '_blank'; a.rel = 'noopener'; }
    return true;
  }

  function apply(c) {
    var b = c.branding || {};
    var brand = doc.body.getAttribute('data-brand') || '';

    // boutons des apps : le magasin s'il est renseigné, sinon ils restent vers la section Contact
    [['passenger', b.passengerAppUrl], ['driver', b.driverAppUrl]].forEach(function (pair) {
      var url = safe(pair[1]);
      if (!url) return;
      doc.querySelectorAll('[data-store="' + pair[0] + '"]').forEach(function (a) {
        a.href = url;
        a.target = '_blank';
        a.rel = 'noopener';
        a.classList.remove('soon');
        a.querySelector('span').textContent = url.indexOf('play.google.com') > 0 ? 'Télécharger sur Google Play' : "Télécharger l'app";
      });
    });

    var terms = safe(b.termsUrl);
    var privacy = safe(b.privacyUrl);
    if (terms) doc.querySelectorAll('[data-link="terms"]').forEach(function (a) { a.href = terms; });
    if (privacy) doc.querySelectorAll('[data-link="privacy"]').forEach(function (a) { a.href = privacy; });

    var f = c.features || {};
    doc.querySelectorAll('[data-feature]').forEach(function (el) {
      var key = el.getAttribute('data-feature');
      if (key !== 'always' && f[key] === false) el.hidden = true;
    });

    var cities = (c.cities || []).map(function (x) { return x.name; }).filter(Boolean);
    if (cities.length) doc.querySelectorAll('[data-cities]').forEach(function (el) { el.textContent = cities.slice(0, 6).join(', '); });

    var pays = (c.paymentMethods || []).map(function (p) { return p.label; }).filter(Boolean);
    if (pays.length) doc.querySelectorAll('[data-payments]').forEach(function (el) { el.textContent = pays.join(', '); });

    var s = c.support || {};
    var any = false;
    var wa = realPhone(s.whatsapp);
    if (wa) any = channel('whatsapp', 'https://wa.me/' + wa.replace('+', '') + '?text=' + encodeURIComponent('Bonjour ' + brand + ', '), wa) || any;
    var tel = realPhone(s.phone);
    if (tel) any = channel('phone', 'tel:' + tel, tel) || any;
    if (typeof s.email === 'string' && /^[^\s@<>"]+@[^\s@<>"]+\.[a-z]{2,}$/i.test(s.email)) any = channel('email', 'mailto:' + s.email, s.email) || any;
    var none = doc.querySelector('[data-no-channel]');
    if (none && any) none.hidden = true;
  }

  // configuration publique : d'abord sur ce domaine (relayée par le serveur), sinon directement auprès de l'API
  var slug = doc.body.getAttribute('data-slug');
  var cfg = window.__APP_CONFIG__ || {};
  var api = (cfg.apiUrl || '').replace(/\/+$/, '');
  if (!slug || !window.fetch) return;
  var path = '/api/v1/public/tenants/' + encodeURIComponent(slug) + '/config';
  function get(url) {
    return fetch(url, { credentials: 'omit' }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    });
  }
  get(path)
    .catch(function () { return api ? get(api + path) : null; })
    .then(function (c) { if (c) apply(c); })
    .catch(function () { /* page statique suffisante hors ligne */ });
})();
