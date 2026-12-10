/* EZ Cabinet: the owner's facts, in one place (spec C1, section 2).
 * Everything that shows a phone number, hours, prices, towns, the guarantee, credentials or a Thumbtack link reads
 * window.EZ. A null value hides its UI (no placeholder). The no-JS fallback text in index.html is checked against
 * this block by tests/test_copy.py, so the two cannot drift.
 * window.EZ_OVERRIDES, when set before this script runs, is shallow-merged in. It is for tests only.
 * This file must stay require()-able by Node: touch `document`, `navigator` and `IntersectionObserver` only inside a
 * typeof guard. It also runs the sticky phone bar (C2) and Box Count (C3), so both work without the CDN. */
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

  // Box Count's price engine (C3, V18, V19). `lines` is [{ kind, count }]; kind is piece, wardrobe, cabinet, rta or photos;
  // count is a number or a band [min, max|null]. Each priced line adds count x rate (a band uses its ends), then the
  // minimum lifts both ends. A band with no top ([21, null]) makes the total open-ended: from: true, high: null.
  EZ.price = function (lines) {
    var P = EZ.PRICES, low = 0, high = 0, from = false, photos = false, priced = false;
    (lines || []).forEach(function (l) {
      if (l.kind === 'photos') { photos = true; return; }
      var rate = P && P[l.kind];
      if (!rate) return;
      var c = Array.isArray(l.count) ? l.count : [l.count, l.count], min = c[0] || 0, max = c[1];
      if (!(min > 0 || max > 0)) return;
      priced = true;
      low += min * rate[0];
      if (max === null) from = true; else high += max * rate[1];
    });
    if (!priced) return { low: 0, high: 0, from: false, photos: photos };
    low = Math.max(low, P.minimum || 0);
    return { low: low, high: from ? null : Math.max(high, P.minimum || 0), from: from, photos: photos };
  };

  var dollars = function (n) { return '$' + String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ','); };
  EZ.formatPrice = function (r) {
    if (!EZ.PRICES || !r) return '';
    var priced = r.high === null || r.low > 0 || r.high > 0, text = '';
    if (priced) {
      text = r.from ? 'from ' + dollars(r.low) : r.low === r.high ? dollars(r.low) : dollars(r.low) + '–' + dollars(r.high);
      return r.photos ? text + ' + items priced from photos' : text;
    }
    return r.photos ? 'Priced from photos' : '';
  };

  // The message Box Count composes (C3). Every field but `service` is optional; each line is dropped when empty, and a
  // line that joins two parts with " · " drops the separator with the missing part.
  EZ.message = function (st) {
    var join = function (a) { return a.filter(Boolean).join(' · '); };
    var out = ['Hi Elab, quote request from your website.', 'Job: ' + st.service];
    var items = (st.items || []).filter(function (i) { return i && i.count > 0; })
      .map(function (i) { return i.count + ' × ' + i.label; });
    if (items.length) out.push('Items: ' + items.join(', '));
    var c = st.cabinets;
    if (c && c.band) {
      var p = [c.band + ' boxes'];
      if (c.type) p.push(c.type);
      if (c.rta === true) p.push('flat-pack (RTA)'); else if (c.rta === false) p.push('already assembled');
      if (c.room) p.push(c.room);
      out.push('Cabinets: ' + p.join(', '));
    }
    if (c && c.removeOld) out.push('Remove old cabinets: yes');
    var from = join([st.store && 'From: ' + st.store, st.model && 'Model/link: ' + st.model]);
    if (from) out.push(from);
    if (st.anchor) out.push('Anchor to wall: ' + st.anchor);
    var where = join([st.zip && 'ZIP: ' + st.zip, st.when && 'When: ' + st.when]);
    if (where) out.push(where);
    var who = join([st.name && 'Name: ' + st.name, (st.reply === 'text' || st.reply === 'call') && 'Reply by ' + st.reply]);
    if (who) out.push(who);
    if (st.notes && st.notes.trim()) out.push('Notes: ' + st.notes.trim());
    out.push("I'll attach photos of the boxes/instructions here.");
    return out.join('\n');
  };

  // 'in' for any ZIP with part of Franklin County (V6), 'out' for another 5-digit ZIP, else 'invalid'. ZIP+4 is accepted.
  EZ.inArea = function (zip) {
    var m = /^(\d{5})(?:-\d{4})?$/.exec(String(zip === undefined || zip === null ? '' : zip).trim());
    return !m ? 'invalid' : EZ.FRANKLIN_ZIPS.indexOf(m[1]) >= 0 ? 'in' : 'out';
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
    var stickyBar = function () {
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

    // ---- Box Count (C3): the job builder. The static section holds only a no-JS line; this fills `.boxcount__app`.
    var SERVICES = [
      { id: 'furniture', name: 'Furniture assembly', panel: 'furniture' }, { id: 'cabinets', name: 'Cabinet installation', panel: 'cabinets' },
      { id: 'rta', name: 'Cabinet assembly (RTA)', panel: 'cabinets' }, { id: 'outdoor', name: 'Outdoor & playset', panel: 'outdoor' },
      { id: 'repair', name: 'Repair', panel: 'free', what: 'What is broken?', fallback: 'repair' },
      { id: 'custom', name: 'Custom/trim', panel: 'free', what: 'What should I build or trim?', fallback: 'custom job' },
      { id: 'other', name: 'Other', panel: 'free', what: 'What do you need?', fallback: 'other job' }
    ];
    // Stepper rows: k is the key, name the stepper's name, label what the message calls it (default: the lower-cased name),
    // kind the price line (V18: playsets, gazebos and "other" are priced from photos).
    var STEPS = {
      furniture: [
        { k: 'dresser', name: 'Dresser', kind: 'piece' }, { k: 'bed', name: 'Bed', kind: 'piece' },
        { k: 'wardrobe', name: 'Wardrobe/PAX frame', label: 'wardrobe/PAX frame', kind: 'wardrobe' },
        { k: 'desk', name: 'Desk', kind: 'piece' }, { k: 'bookcase', name: 'Bookcase', kind: 'piece' }, { k: 'crib', name: 'Crib', kind: 'piece' },
        { k: 'table', name: 'Table', kind: 'piece' }, { k: 'chair', name: 'Chair', kind: 'piece' },
        { k: 'furnother', name: 'Other', label: 'other piece', kind: 'photos' }
      ],
      outdoor: [
        { k: 'patio', name: 'Patio piece', kind: 'piece' }, { k: 'gazebo', name: 'Gazebo', kind: 'photos' },
        { k: 'playset', name: 'Swing set or playset', kind: 'photos' }
      ]
    };
    var BANDS = ['1–5', '6–10', '11–15', '16–20', '21+'];
    var TYPES = [['Wall', 'wall'], ['Base', 'base'], ['Both', 'wall and base'], ['Tall', 'tall']];
    var ROOMS = [['Kitchen', 'kitchen'], ['Bathroom', 'bathroom'], ['Laundry room', 'laundry room'], ['Garage', 'garage'], ['Other', 'other']];
    var STORES = ['IKEA', 'Wayfair', 'Amazon', 'Target', 'Costco', 'Other'];
    var RAISES = 'Additional charges may apply for complex installations, same-day service, or long-distance travel outside Franklin County. Discounts may be available for multiple items or larger jobs.';
    var OUTSIDE = 'Outside Franklin County? Text me; a travel charge may apply.';

    // All strings below are fixed copy; anything a visitor types only ever reaches the page through .value or .textContent.
    var radios = function (name, list) {
      return list.map(function (o) {
        var v = typeof o === 'string' ? [o, o] : o;
        return '<label class="bc-opt"><input type="radio" name="' + name + '" value="' + v[1] + '"' + (v[1] === '' ? ' checked' : '') + '><span>' + v[0] + '</span></label>';
      }).join('');
    };
    var group = function (legend, inner, attrs) {
      return '<fieldset class="bc-group"' + (attrs || '') + '><legend class="label">' + legend + '</legend>' + inner + '</fieldset>';
    };
    var stepper = function (st) {
      var n = (st.label || st.name.toLowerCase());
      return '<div class="bc-step"><span class="bc-step__name">' + st.name + '</span><span class="bc-step__ctl">' +
        '<button type="button" data-step="' + st.k + '" data-dir="-1" aria-label="Remove one ' + n + '" disabled>−</button>' +
        '<span class="bc-step__n" data-n="' + st.k + '">0</span>' +
        '<button type="button" data-step="' + st.k + '" data-dir="1" aria-label="Add one ' + n + '">+</button></span></div>';
    };
    var select = function (id, label, list) {
      return '<div class="bc-field"><label for="' + id + '">' + label + '</label><select class="bc-input" id="' + id + '"><option value="">Choose</option>' +
        list.map(function (o) { var v = typeof o === 'string' ? [o, o] : o; return '<option value="' + v[1] + '">' + v[0] + '</option>'; }).join('') + '</select></div>';
    };
    var text = function (id, label, extra) {
      return '<div class="bc-field"><label for="' + id + '">' + label + '</label><input class="bc-input" type="text" id="' + id + '" ' + (extra || '') + '></div>';
    };

    var skeleton = function () {
      var P = '';
      P += '<div data-panel="furniture" hidden>' + group('Count the pieces', '<div class="bc-steps">' + STEPS.furniture.map(stepper).join('') + '</div>') +
        group('Where is it from?', select('bc-store', 'Store', STORES) + text('bc-model', 'Model or link (optional)', 'autocomplete="off"')) +
        group('Anchor to wall?', '<div class="bc-opts">' + radios('bc-anchor', [['Yes', 'yes'], ['No', 'no'], ['Not sure', 'not sure']]) + '</div>') + '</div>';
      P += '<div data-panel="cabinets" hidden>' + group('How many boxes?', '<div class="bc-opts">' + radios('bc-band', BANDS) + '</div>') +
        group('Which cabinets?', '<div class="bc-opts">' + radios('bc-type', TYPES) + '</div>') +
        group('Flat-pack or assembled?', '<div class="bc-opts">' + radios('bc-rta', [['Boxed flat-pack (RTA)', 'yes'], ['Already assembled', 'no']]) + '</div>', ' data-only="cabinets"') +
        group('Room and old cabinets', select('bc-room', 'Which room?', ROOMS) +
          '<div class="bc-opts bc-sub" data-only="cabinets"><label class="bc-opt"><input type="checkbox" id="bc-remove"><span>Remove old cabinets</span></label></div>') + '</div>';
      P += '<div data-panel="outdoor" hidden>' + group('Count the pieces', '<div class="bc-steps">' + STEPS.outdoor.map(stepper).join('') + '</div>') + '</div>';
      P += '<div data-panel="free" hidden>' + group('Tell me about it', text('bc-what', '<span data-what>What is broken?</span>', 'autocomplete="off"') +
        '<div class="bc-steps bc-sub">' + stepper({ k: 'free', name: 'How many?', label: 'of these' }) + '</div>') + '</div>';
      var common = group('Where and when', '<div class="bc-field"><label for="bc-zip">ZIP</label><input class="bc-input" type="text" id="bc-zip" inputmode="numeric" autocomplete="postal-code" maxlength="10"></div>' +
          '<p class="bc-zipnote" aria-live="polite"></p>' +
          '<div class="bc-sub"><span class="label">When?</span><div class="bc-opts">' + radios('bc-when', [['ASAP', 'ASAP'], ['This week', 'this week'], ['Next week', 'next week'], ['Flexible', 'flexible']]) + '</div></div>' +
          '<div class="bc-sub"><span class="label">Weekday or weekend?</span><div class="bc-opts">' + radios('bc-day', [['Any', ''], ['Weekday', 'weekday'], ['Weekend', 'weekend']]) + '</div></div>' +
          '<div class="bc-sub"><span class="label">Time of day</span><div class="bc-opts">' + radios('bc-part', [['Any', ''], ['Morning', 'morning'], ['Afternoon', 'afternoon'], ['Evening', 'evening']]) + '</div></div>') +
        group('About you', '<div class="bc-row">' + text('bc-name', 'Name (optional)', 'autocomplete="given-name"') + '<div class="bc-field"><span class="label">Reply by</span><div class="bc-opts">' + radios('bc-reply', [['Text', 'text'], ['Call', 'call']]) + '</div></div></div>' +
          '<div class="bc-field"><label for="bc-notes">Anything else?</label><textarea class="bc-input" id="bc-notes" rows="3"></textarea></div>');
      var chips = group('What do you need?', '<div class="bc-opts">' + SERVICES.map(function (v) {
        return '<label class="bc-opt"><input type="radio" name="bc-service" value="' + v.id + '" data-service="' + v.id + '"><span>' + v.name + '</span></label>';
      }).join('') + '</div>');
      var sheet = '<div class="bc-sheet"><span class="label bc-sheet__title">Parts list</span>' +
        '<p class="bc-hint">Pick a job and count what you have. Your parts list, price and message build here.</p>' +
        '<div class="bc-sheet__body" hidden><ol class="bc-parts"></ol>' +
        '<div class="bc-estimate" data-ez-prices><span class="bc-tag" hidden>Typical price</span><output class="bc-price" id="bc-price" aria-live="polite"></output>' +
        '<p class="bc-label" hidden></p><p class="bc-raises" hidden></p></div>' +
        '<div class="bc-msg bc-field"><label for="bc-message">Your message</label><textarea class="bc-input" id="bc-message" rows="9"></textarea></div>' +
        '<p class="bc-msg__note">You can edit the message before you send it. Changing the form above rewrites it.</p></div></div>';
      return '<div class="bc"><form class="bc-form" onsubmit="return false" novalidate>' + chips + P + common + '</form>' + sheet + '</div>';
    };

    var boxCount = function () {
      var host = document.getElementById('boxcount-app');
      if (!host) return;
      host.innerHTML = skeleton();
      host.hidden = false;
      var nojs = document.querySelector('.boxcount__nojs');
      if (nojs) nojs.hidden = true;
      var $ = function (sel) { return host.querySelector(sel); };
      var checked = function (name) { var i = $('input[name="' + name + '"]:checked'); return i ? i.value : ''; };
      var counts = {};
      var count = function (k) { return counts[k] || 0; };

      var gather = function () {
        var sv = SERVICES.filter(function (v) { return v.id === checked('bc-service'); })[0];
        if (!sv) return null;
        var items = [], lines = [], parts = [], st = { service: sv.name };
        var add = function (text, kind, count) { parts.push({ text: text, photos: kind === 'photos' }); lines.push({ kind: kind, count: count }); };
        if (sv.panel === 'furniture' || sv.panel === 'outdoor') {
          STEPS[sv.panel].forEach(function (x) {
            var n = count(x.k);
            if (n < 1) return;
            var label = x.label || x.name.toLowerCase();
            items.push({ label: label, count: n });
            add(n + ' × ' + label, x.kind, n);
          });
        } else if (sv.panel === 'free') {
          var what = $('#bc-what').value.replace(/\s+/g, ' ').trim(), n = count('free') || (what ? 1 : 0);
          if (n > 0) { var label = what || sv.fallback; items.push({ label: label, count: n }); add(n + ' × ' + label, 'photos', n); }
        } else {
          var band = checked('bc-band'), rta = sv.id === 'rta' ? true : checked('bc-rta') === 'yes' ? true : checked('bc-rta') === 'no' ? false : undefined;
          var range = band ? [parseInt(band, 10), /\+$/.test(band) ? null : parseInt(band.split('–')[1], 10)] : null;
          if (range && sv.id === 'cabinets') add(band + ' cabinet boxes to hang', 'cabinet', range);
          if (range && rta) add(sv.id === 'rta' ? band + ' flat-pack boxes, assembled' : 'Flat-pack assembly, ' + band + ' boxes', 'rta', range);
          var remove = sv.id === 'cabinets' && $('#bc-remove').checked;
          if (remove) add('Remove old cabinets', 'photos', 1);
          st.cabinets = { band: band, type: checked('bc-type'), rta: rta, room: $('#bc-room').value, removeOld: remove };
        }
        if (sv.panel === 'furniture') { st.store = $('#bc-store').value; st.model = $('#bc-model').value.trim(); st.anchor = checked('bc-anchor'); }
        st.items = items;
        var zip = $('#bc-zip').value;
        if (EZ.inArea(zip) !== 'invalid') st.zip = zip.trim().slice(0, 5);
        st.when = [checked('bc-when'), [checked('bc-day'), checked('bc-part')].filter(Boolean).join(' ')].filter(Boolean).join(', ');
        st.name = $('#bc-name').value.replace(/\s+/g, ' ').trim();
        st.reply = checked('bc-reply');
        st.notes = $('#bc-notes').value;
        return { service: sv, state: st, lines: lines, parts: parts, zip: zip };
      };

      var update = function () {
        var g = gather(), P = EZ.PRICES;
        $('.bc-hint').hidden = !!g;
        $('.bc-sheet__body').hidden = !g;
        Array.prototype.forEach.call(host.querySelectorAll('[data-panel]'), function (el) { el.hidden = !g || el.getAttribute('data-panel') !== g.service.panel; });
        Array.prototype.forEach.call(host.querySelectorAll('[data-only]'), function (el) { el.hidden = !g || g.service.id !== el.getAttribute('data-only'); });
        if (!g) return;
        var what = $('[data-what]');
        if (g.service.what) what.textContent = g.service.what;
        var ol = $('.bc-parts');
        while (ol.firstChild) ol.removeChild(ol.firstChild);
        g.parts.forEach(function (p, i) {
          var li = document.createElement('li'), key = document.createElement('span'), t = document.createElement('span');
          key.className = 'bc-part__key'; key.textContent = String.fromCharCode(65 + i);
          t.className = 'bc-part__text'; t.textContent = p.text;
          li.appendChild(key); li.appendChild(t);
          if (p.photos) { var note = document.createElement('span'); note.className = 'bc-part__note'; note.textContent = 'Priced from photos'; li.appendChild(note); }
          ol.appendChild(li);
        });
        var price = EZ.formatPrice(EZ.price(g.lines));
        $('.bc-price').textContent = price;
        $('.bc-tag').hidden = !price;
        var label = $('.bc-label'), raises = $('.bc-raises');
        label.textContent = P && P.label ? P.label : '';
        label.hidden = !price || !label.textContent;
        raises.textContent = RAISES;
        raises.hidden = !price;
        $('.bc-zipnote').textContent = EZ.inArea(g.zip) === 'out' ? OUTSIDE : '';
        var msg = EZ.message(g.state), ta = $('#bc-message');
        if (ta.value !== msg) ta.value = msg;
      };

      host.addEventListener('click', function (e) {
        var b = e.target.closest ? e.target.closest('[data-step]') : null;
        if (!b || b.disabled) return;
        var k = b.getAttribute('data-step'), n = Math.max(0, Math.min(99, count(k) + parseInt(b.getAttribute('data-dir'), 10)));
        counts[k] = n;
        $('[data-n="' + k + '"]').textContent = String(n);
        var less = $('[data-step="' + k + '"][data-dir="-1"]'), more = $('[data-step="' + k + '"][data-dir="1"]');
        less.disabled = n === 0;
        more.disabled = n === 99;
        if (b.disabled) (b === less ? more : less).focus();   // the button just used went inert: keep focus on its pair
        update();
      });
      var changed = function (e) { if (e.target.id !== 'bc-message') update(); };
      host.addEventListener('input', changed);
      host.addEventListener('change', changed);
      update();
    };

    var hidePrices = function () {
      if (EZ.PRICES) return;
      Array.prototype.forEach.call(document.querySelectorAll('[data-ez-prices]'), function (el) { el.hidden = true; });
    };
    var start = function () { hidePrices(); boxCount(); stickyBar(); };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = EZ;
})();
