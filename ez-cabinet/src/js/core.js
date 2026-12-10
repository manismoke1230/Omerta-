/* EZ Cabinet: the owner's facts, in one place (spec C1, section 2).
 * Everything that shows a phone number, hours, prices, towns, the guarantee, credentials or a Thumbtack link reads
 * window.EZ. A null value hides its UI (no placeholder). The no-JS fallback text in index.html is checked against
 * this block by tests/test_copy.py, so the two cannot drift.
 * window.EZ_OVERRIDES, when set before this script runs, is shallow-merged in. It is for tests only.
 * This file must stay require()-able by Node: touch `document`, `navigator` and `IntersectionObserver` only inside a
 * typeof guard. It also runs the sticky phone bar (C2), so the bar works without the CDN. */
(function () {
  'use strict';

  var CONTACT = { tel: '+17078497077', sms: '+17078497077', display: '(707) 849-7077', email: null };
  var HOURS = { tz: 'America/New_York', open: '08:00', close: '22:00', days: [0, 1, 2, 3, 4, 5, 6] };
  var PRICES = {                 // V1: chosen for the owner; approved with the spec
    piece:    [75, 150],           // one piece: dresser, bed, desk, bookcase, crib, table, chair, patio piece
    wardrobe: [120, 250],          // per wardrobe or PAX frame, doors and interior included
    cabinet:  [80, 150],           // per cabinet box: hang, level, secure
    rta:      [35, 60],            // per flat-pack (RTA) cabinet box, assembled before it is hung
    minimum:  75,                  // per visit
    label: 'Typical range. Final price after photos.'
  };
  var GUARANTEE = 'If anything I built loosens within 30 days, I come back and fix it free.';
  var CREDENTIALS = { insured: true, licensedDisconnects: true };   // V3: confirmed by the owner 2026-12-05
  var TOWNS = ['Columbus', 'Bexley', 'New Albany', 'Reynoldsburg', 'Whitehall', 'Gahanna', 'Westerville',
               'Worthington', 'Upper Arlington', 'Grandview Heights', 'Hilliard', 'Dublin', 'Grove City',
               'Groveport', 'Canal Winchester', 'Obetz'];
  // Every ZIP (ZCTA) with any part in Franklin County, Ohio (county FIPS 39049): 50 entries.
  // Source: U.S. Census Bureau, 2020 ZCTA-to-County Relationship File,
  // https://www2.census.gov/geo/docs/maps-data/data/rel2020/zcta520/tab20_zcta520_county20_natl.txt
  // (rows where GEOID_COUNTY_20 = 39049, distinct GEOID_ZCTA5_20), retrieved 2026-12-10.
  var FRANKLIN_ZIPS = [
    '43002', '43004', '43016', '43017', '43026', '43054', '43064', '43065', '43068', '43081', '43085', '43109',
    '43110', '43119', '43123', '43125', '43126', '43137', '43140', '43146', '43147', '43201', '43202', '43203',
    '43204', '43205', '43206', '43207', '43209', '43210', '43211', '43212', '43213', '43214', '43215', '43217',
    '43218', '43219', '43220', '43221', '43222', '43223', '43224', '43227', '43228', '43229', '43230', '43231',
    '43232', '43235'
  ];
  var THUMBTACK = {
    cabinets: 'https://www.thumbtack.com/oh/reynoldsburg/cabinet-installation/ez-cabinet-assembly-installation/service/564187683095027717',
    furniture: null, playset: null, custom: null   // null falls back to cabinets
  };
  var PHOTOS = { headshot: null, beforeAfter: [] };
  var SITE = { url: null, ogImage: null };        // V11: set when the site is hosted
  var AS_OF = 'December 2026';

  var EZ = {
    CONTACT: CONTACT, HOURS: HOURS, PRICES: PRICES, GUARANTEE: GUARANTEE, CREDENTIALS: CREDENTIALS, TOWNS: TOWNS,
    FRANKLIN_ZIPS: FRANKLIN_ZIPS, THUMBTACK: THUMBTACK, PHOTOS: PHOTOS, SITE: SITE, AS_OF: AS_OF
  };

  // tel: and sms: links (C2). iOS wants `&body=`, everything else `?body=`; no body gives the plain link.
  EZ.telHref = function () { return 'tel:' + EZ.CONTACT.tel; };
  EZ.smsHref = function (body, ua) {
    if (ua === undefined) ua = typeof navigator !== 'undefined' && navigator.userAgent ? navigator.userAgent : '';
    var href = 'sms:' + EZ.CONTACT.sms;
    if (!body) return href;
    return href + (/iPhone|iPad|iPod/.test(ua) ? '&' : '?') + 'body=' + encodeURIComponent(body);
  };

  var root = typeof window !== 'undefined' ? window : globalThis;
  var o = root.EZ_OVERRIDES;
  if (o && typeof o === 'object') {
    Object.keys(o).forEach(function (k) { EZ[k] = o[k]; });
  }
  root.EZ = EZ;

  // The sticky bar: shown once the hero's button has scrolled off the top, hidden over #contact and the footer.
  // The menu and the Assembly / Process pins hide it in CSS (.menu-open, .pin-active). Without IntersectionObserver
  // (or without JS) it simply never shows.
  if (typeof document !== 'undefined') {
    var wire = function () {
      var bar = document.querySelector('.callbar');
      if (!bar) return;
      Array.prototype.forEach.call(document.querySelectorAll('[data-ez-tel]'), function (a) { a.setAttribute('href', EZ.telHref()); });
      Array.prototype.forEach.call(document.querySelectorAll('[data-ez-sms]'), function (a) { a.setAttribute('href', EZ.smsHref()); });
      if (typeof IntersectionObserver === 'undefined') return;
      var gone = false, over = {};
      var apply = function () {
        bar.classList.toggle('callbar--on', gone);
        bar.classList.toggle('callbar--away', !!(over.contact || over.footer));
      };
      var watch = function (el, fn, margin) {
        if (!el) return;
        new IntersectionObserver(function (entries) { fn(entries[entries.length - 1]); apply(); }, { rootMargin: margin || '0px' }).observe(el);
      };
      // gone: the button left through the top of the screen (not merely below it)
      watch(document.querySelector('.hero__ctas .btn'), function (e) { gone = !e.isIntersecting && e.boundingClientRect.top < 0; });
      // the bar is 52 px tall inset 12 px: treat the bottom 64 px as already inside the section
      watch(document.getElementById('contact'), function (e) { over.contact = e.isIntersecting; }, '0px 0px -64px 0px');
      watch(document.querySelector('.footer'), function (e) { over.footer = e.isIntersecting; }, '0px 0px -64px 0px');
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire); else wire();
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = EZ;
})();
