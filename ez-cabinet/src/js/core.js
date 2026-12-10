/* EZ Cabinet: the owner's facts, in one place (spec C1, section 2).
 * Everything that shows a phone number, hours, prices, towns, the guarantee, credentials or a Thumbtack link reads
 * window.EZ. A null value hides its UI (no placeholder). The no-JS fallback text in index.html is checked against
 * this block by tests/test_copy.py, so the two cannot drift.
 * window.EZ_OVERRIDES, when set before this script runs, is shallow-merged in. It is for tests only.
 * This file must stay require()-able by Node: touch `document`, `navigator` and `IntersectionObserver` only inside a
 * typeof guard. It also runs the sticky phone bar (C2) and Box Count (C3), so both work without the CDN. Only the
 * desktop QR code (C3) loads a library from the CDN, and it falls back to the number. */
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
  // The TOWNS each ZIP belongs to, for the site plan's "Your ZIP?" field (D5); null: in the county, but no town of mine.
  // Source: U.S. Census Bureau, 2020 ZCTA-to-Place Relationship File,
  // https://www2.census.gov/geo/docs/maps-data/data/rel2020/zcta520/tab20_zcta520_place20_natl.txt
  // (Ohio places named in TOWNS, ZIPs from FRANKLIN_ZIPS), retrieved 2026-12-10. Rule, in order:
  //   (a) a town other than Columbus owns each ZIP that holds at least 20% of that town's land (AREALAND_PART / AREALAND_PLACE);
  //   (b) else the place with the most land in the ZIP, if it is one of TOWNS (this is how Columbus gets its ZIPs);
  //   (c) else null.
  // Regenerate with: python3 -I ez-cabinet/tools/zip_towns.py <the downloaded file>
  var ZIP_TOWN = {
    '43002': 'Columbus',
    '43004': 'Columbus',
    '43016': 'Dublin',
    '43017': 'Dublin',
    '43026': 'Hilliard',
    '43054': 'New Albany',
    '43064': null,
    '43065': null,
    '43068': 'Reynoldsburg',
    '43081': 'Westerville',
    '43085': 'Worthington',
    '43109': 'Columbus',
    '43110': 'Canal Winchester',
    '43119': 'Columbus',
    '43123': 'Grove City',
    '43125': 'Groveport',
    '43126': null,
    '43137': 'Columbus',
    '43140': null,
    '43146': null,
    '43147': null,
    '43201': 'Columbus',
    '43202': 'Columbus',
    '43203': 'Columbus',
    '43204': 'Columbus',
    '43205': 'Columbus',
    '43206': 'Columbus',
    '43207': 'Obetz',
    '43209': 'Bexley',
    '43210': 'Columbus',
    '43211': 'Columbus',
    '43212': 'Grandview Heights',
    '43213': 'Whitehall',
    '43214': 'Columbus',
    '43215': 'Columbus',
    '43217': 'Columbus',
    '43218': 'Columbus',
    '43219': 'Columbus',
    '43220': 'Upper Arlington',
    '43221': 'Upper Arlington',
    '43222': 'Columbus',
    '43223': 'Columbus',
    '43224': 'Columbus',
    '43227': 'Columbus',
    '43228': 'Columbus',
    '43229': 'Columbus',
    '43230': 'Gahanna',
    '43231': 'Columbus',
    '43232': 'Columbus',
    '43235': 'Columbus'
  };
  var OUTSIDE = 'Outside Franklin County? Text me; a travel charge may apply.';   // V6: one source, read by Box Count and the site plan
  var THUMBTACK = {
    cabinets: 'https://www.thumbtack.com/oh/reynoldsburg/cabinet-installation/ez-cabinet-assembly-installation/service/564187683095027717',
    furniture: null, playset: null, custom: null   // null falls back to cabinets
  };
  var PHOTOS = { headshot: null, beforeAfter: [] };
  var SITE = { url: null, ogImage: null };        // V11: set when the site is hosted
  var AS_OF = 'December 2026';

  var EZ = {
    CONTACT: CONTACT, HOURS: HOURS, PRICES: PRICES, GUARANTEE: GUARANTEE, CREDENTIALS: CREDENTIALS, TOWNS: TOWNS,
    FRANKLIN_ZIPS: FRANKLIN_ZIPS, ZIP_TOWN: ZIP_TOWN, OUTSIDE: OUTSIDE, THUMBTACK: THUMBTACK, PHOTOS: PHOTOS, SITE: SITE, AS_OF: AS_OF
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

  // The town a ZIP belongs to (one of TOWNS), or null: not a ZIP, outside the county, or in it with no town of mine.
  EZ.zipTown = function (zip) {
    var m = /^(\d{5})(?:-\d{4})?$/.exec(String(zip === undefined || zip === null ? '' : zip).trim());
    return m && EZ.ZIP_TOWN[m[1]] || null;
  };

  // "<Weekday> 4:00 pm in Reynoldsburg. I’m on the tools till 10 pm." in HOURS.tz while open (open <= local time < close),
  // else "11:30 pm in Reynoldsburg. Back on at 8 am." Empty when HOURS is null (D3).
  EZ.toolsLine = function (date) {
    var H = EZ.HOURS;
    if (!H) return '';
    var p = {};
    new Intl.DateTimeFormat('en-US', { timeZone: H.tz, weekday: 'long', hour: 'numeric', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(date || new Date()).forEach(function (x) { p[x.type] = x.value; });
    var clock = function (h, m) { return (h % 12 || 12) + (m ? ':' + (m < 10 ? '0' : '') + m : '') + (h < 12 ? ' am' : ' pm'); };
    var hm = function (t) { var a = t.split(':'); return [+a[0], +a[1]]; };
    var o = hm(H.open), c = hm(H.close), h = +p.hour % 24, m = +p.minute, t = h * 60 + m;
    var day = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].indexOf(p.weekday);
    var now = (h % 12 || 12) + ':' + p.minute + (h < 12 ? ' am' : ' pm');
    if (t >= o[0] * 60 + o[1] && t < c[0] * 60 + c[1] && H.days.indexOf(day) >= 0) {
      return p.weekday + ' ' + now + ' in Reynoldsburg. I\u2019m on the tools till ' + clock(c[0], c[1]) + '.';
    }
    return now + ' in Reynoldsburg. Back on at ' + clock(o[0], o[1]) + '.';
  };

  // Opens Box Count as a sheet with that service chosen (C3). core.js replaces this once the page can show the sheet.
  EZ.openBox = function () {};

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
    var OUTSIDE = EZ.OUTSIDE;
    var QR_SRC = 'https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.js';
    var QR_SRI = 'sha384-8FWZA6BGMXhsfO+BLtrJK0We6gg5o1JyO8xQm6peWDEUs17ACA5ziE/NIAkl9z2k';
    var TT_KEY = { furniture: 'furniture', outdoor: 'playset', custom: 'custom' };   // the other services use THUMBTACK.cabinets
    var DIDNT = 'Didn\u2019t open?';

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
        '<p class="bc-msg__note">You can edit the message before you send it. Changing the form above rewrites it.</p>' +
        '<div class="bc-send"><a class="btn btn--ink" id="bc-text" data-send href="' + EZ.smsHref() + '">Text it to Elab</a>' +
        '<div class="bc-qr" id="bc-qr" hidden></div>' +
        '<a class="btn btn--line" id="bc-call" data-send href="' + EZ.telHref() + '">Call ' + EZ.CONTACT.display + '</a>' +
        '<button class="btn btn--line" id="bc-copy" type="button">Copy message</button>' +
        '<button class="btn btn--line" id="bc-print" type="button">Print</button>' +
        '<button class="btn btn--line" id="bc-share" type="button" hidden>Share</button>' +
        '<a class="u-link" id="bc-tt" target="_blank" rel="noopener" hidden>Prefer Thumbtack? \u2197<span class="visually-hidden"> (opens in a new tab)</span></a>' +
        '<p class="bc-copyhint" id="bc-copyhint" role="status"></p></div></div></div>';
      return '<div class="bc"><form class="bc-form" onsubmit="return false" novalidate>' + chips + P + common + '</form>' + sheet + '</div>';
    };

    // D6, the fridge sheet: #fridge is hidden on screen and is all that prints. It mirrors the result as it stands (job lines,
    // price, the visitor's edited message) and the FAQ answer "What do I need to have ready?", so no copy lives twice.
    var fridgeSync = function () {
      var el = document.getElementById('fridge');
      if (!el) return;
      var job = el.querySelector('.fridge__job'), body = document.querySelector('#boxcount-app .bc-sheet__body');
      var q = document.querySelector('#faq-ready .faq__q'), a = document.querySelector('#faq-ready .faq__a p');
      var make = function (tag, cls, txt) { var n = document.createElement(tag); n.className = cls; n.textContent = txt; return n; };
      el.querySelector('.fridge__tel').textContent = EZ.CONTACT.display;
      job.textContent = '';
      job.hidden = !body || body.hidden;
      if (!job.hidden) {
        var parts = body.querySelector('.bc-parts').cloneNode(true), est = body.querySelector('.bc-estimate').cloneNode(true);
        Array.prototype.forEach.call(est.querySelectorAll('[hidden]'), function (n) { n.parentNode.removeChild(n); });
        Array.prototype.forEach.call(est.querySelectorAll('[id]'), function (n) { n.removeAttribute('id'); });
        job.appendChild(make('span', 'fridge__h', body.parentNode.querySelector('.bc-sheet__title').textContent));
        job.appendChild(parts);
        if (!body.querySelector('.bc-estimate').hidden) job.appendChild(est);
        job.appendChild(make('span', 'fridge__h', body.querySelector('label[for="bc-message"]').textContent));
        job.appendChild(make('div', 'fridge__msg', body.querySelector('#bc-message').value));
      }
      el.querySelector('.fridge__ready h2').textContent = q ? q.textContent : '';
      el.querySelector('.fridge__ready p').textContent = a ? a.textContent : '';
      el.querySelector('.fridge__ready').hidden = !q || !a;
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
        var tt = $('#bc-tt'), tk = EZ.THUMBTACK || {}, url = tk[TT_KEY[g.service.id]] || tk.cabinets;
        tt.hidden = !url;
        if (url) tt.setAttribute('href', url);
        send();
      };

      // Sending (C3): the Text link and the QR carry the message as it stands in the textarea, edits included.
      var fine = typeof matchMedia === 'function' && matchMedia('(pointer: fine)').matches;
      var qr = { state: 'idle', waiting: [] };
      var qrNote = function (box, textContent) {
        var p = document.createElement('p');
        p.className = 'bc-qr__note';
        p.textContent = textContent;
        box.appendChild(p);
      };
      var qrSvg = function (code) {
        var n = code.getModuleCount(), ns = 'http://www.w3.org/2000/svg', d = '';
        for (var r = 0; r < n; r++) for (var c = 0; c < n; c++) if (code.isDark(r, c)) d += 'M' + c + ' ' + r + 'h1v1h-1z';
        var svg = document.createElementNS(ns, 'svg'), path = document.createElementNS(ns, 'path');
        svg.setAttribute('viewBox', '0 0 ' + n + ' ' + n);
        svg.setAttribute('role', 'img');
        svg.setAttribute('aria-label', 'QR code that opens a text message to ' + EZ.CONTACT.display);
        svg.setAttribute('shape-rendering', 'crispEdges');
        path.setAttribute('d', d);
        path.setAttribute('fill', '#0D0C0A');
        svg.appendChild(path);
        return svg;
      };
      var drawQr = function () {
        var box = $('#bc-qr'), href = box.getAttribute('data-href');
        while (box.firstChild) box.removeChild(box.firstChild);
        if (qr.state === 'ready') {
          try {
            var code = window.qrcode(0, 'L');
            code.addData(href);
            code.make();
            box.appendChild(qrSvg(code));
            qrNote(box, 'Scan this with your phone\u2019s camera to text it to Elab, ' + EZ.CONTACT.display + '.');
            return;
          } catch (err) { qr.state = 'failed-once'; }
        }
        qrNote(box, 'On your phone, text it to ' + EZ.CONTACT.display + '. Copy the message above to paste it.');
        if (qr.state === 'failed-once') qr.state = 'ready';   // this message did not fit a code; the next edit may
      };
      var loadQr = function () {
        if (qr.state !== 'idle') return;
        qr.state = 'loading';
        var el = document.createElement('script');
        el.src = QR_SRC;
        el.integrity = QR_SRI;
        el.crossOrigin = 'anonymous';
        el.async = true;
        el.onload = function () { qr.state = typeof window.qrcode === 'function' ? 'ready' : 'failed'; drawQr(); };
        el.onerror = function () { qr.state = 'failed'; drawQr(); };
        document.head.appendChild(el);
      };
      var send = function () {
        var href = EZ.smsHref($('#bc-message').value), text = $('#bc-text'), box = $('#bc-qr');
        text.setAttribute('href', href);
        fridgeSync();
        text.hidden = fine;
        box.hidden = !fine;
        if (!fine) return;
        box.setAttribute('data-href', href);
        drawQr();
        loadQr();
      };
      $('#bc-copy').addEventListener('click', function () {
        var ta = $('#bc-message'), hint = $('#bc-copyhint');
        hint.textContent = '';
        var select = function () {
          ta.focus();
          ta.select();
          hint.textContent = 'Could not copy on its own. The message is selected: copy it, then paste it into a text.';
        };
        try {
          if (!navigator.clipboard || !navigator.clipboard.writeText) return select();
          navigator.clipboard.writeText(ta.value).then(function () { hint.textContent = 'Copied. Paste it into a text.'; }, select);
        } catch (err) { select(); }
      });
      $('#bc-message').addEventListener('input', send);
      // D6: Print fills the fridge sheet first; Share needs navigator.share, and a cancelled share is not an error
      $('#bc-print').addEventListener('click', function () { fridgeSync(); window.print(); });
      var shareBtn = $('#bc-share');
      shareBtn.hidden = typeof navigator.share !== 'function';
      shareBtn.addEventListener('click', function () {
        try { Promise.resolve(navigator.share({ text: $('#bc-message').value })).catch(function () {}); } catch (err) { /* nothing to share with */ }
      });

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
      // The builder grows the section; the pinned sections below measured it when it was empty. Re-measure once it settles.
      var sec = document.getElementById('boxcount'), seen = sec ? sec.offsetHeight : 0, settle = 0;
      if (sec && typeof ResizeObserver === 'function') {
        new ResizeObserver(function () {
          if (sec.offsetHeight === seen) return;
          seen = sec.offsetHeight;
          clearTimeout(settle);
          settle = setTimeout(function () {
            if (!window.ScrollTrigger) return;
            // a refresh re-parents the pinned sections, which drops focus held inside one (the Work outro button)
            var f = document.activeElement;
            window.ScrollTrigger.refresh();
            if (f && f !== document.body && f.isConnected && document.activeElement !== f) f.focus({ preventScroll: true });
          }, 250);
        }).observe(sec);
      }
      host.addEventListener('input', changed);
      host.addEventListener('change', changed);
      update();
    };

    // "Didn't open?" (C3, C2): scheme links may be blocked (the Claude app's frame, a desktop with no handler). A tap on
    // Text or Call that never takes focus away within 1.2 s gets the number and the message as selectable text instead.
    // Only those taps arm it, so using the QR code or the rest of the page never shows it.
    var armed = null;
    var disarm = function () {
      if (!armed) return;
      clearTimeout(armed.t);
      window.removeEventListener('blur', disarm);
      window.removeEventListener('pagehide', disarm);
      document.removeEventListener('visibilitychange', disarm);
      armed = null;
    };
    var arm = function (show) {
      disarm();
      armed = { t: setTimeout(function () { disarm(); show(); }, 1200) };
      window.addEventListener('blur', disarm);
      window.addEventListener('pagehide', disarm);
      document.addEventListener('visibilitychange', disarm);
    };
    var panel = function (message, bar) {
      var el = document.createElement('div'), t = document.createElement('p'), p = document.createElement('p'), num = document.createElement('strong');
      el.className = 'bc-didnt' + (bar ? ' bc-didnt--bar' : '');
      el.setAttribute('role', 'status');
      t.className = 'bc-didnt__t';
      t.textContent = DIDNT;
      num.textContent = EZ.CONTACT.display;
      p.appendChild(document.createTextNode('Text or call '));
      p.appendChild(num);
      p.appendChild(document.createTextNode(message ? ', and paste this message:' : '.'));
      el.appendChild(t);
      el.appendChild(p);
      if (message) {
        var ta = document.createElement('textarea');
        ta.readOnly = true;
        ta.rows = 6;
        ta.value = message;
        ta.setAttribute('aria-label', 'Your message');
        el.appendChild(ta);
      }
      var b = document.createElement('button');
      b.type = 'button';
      b.textContent = 'Dismiss';
      b.addEventListener('click', function () { if (el.parentNode) el.parentNode.removeChild(el); });
      el.appendChild(b);
      return el;
    };
    var dropPanels = function () {
      Array.prototype.forEach.call(document.querySelectorAll('.bc-didnt'), function (e) { e.parentNode.removeChild(e); });
    };
    var liveMessage = function () { var m = document.getElementById('bc-message'); return m ? m.value : ''; };
    var didnt = function () {
      document.addEventListener('click', function (e) {
        var a = e.target.closest ? e.target.closest('.callbar a, .bc-send a[data-send]') : null;
        if (!a) return;
        var inline = a.closest('.bc-send');
        arm(function () {
          dropPanels();
          if (inline) inline.appendChild(panel(liveMessage(), false));
          else document.body.appendChild(panel(liveMessage(), true));
        });
      });
    };

    // The sheet (C3, V24): the same builder, moved into a <dialog> while it is open. showModal() gives the focus trap,
    // Esc and an inert page; the lists below are belt and braces. It needs nothing from the CDN.
    var sheet = function () {
      var dlg = document.getElementById('boxsheet'), app = document.getElementById('boxcount-app'), body = document.getElementById('boxsheet-body');
      if (!dlg || !app || !body || app.hidden || typeof dlg.showModal !== 'function') return;
      var html = document.documentElement, home = { parent: app.parentNode, next: app.nextSibling }, opener = null;
      var behind = function () {
        return [document.getElementById('main'), document.querySelector('.header'), document.querySelector('.footer'), document.querySelector('.callbar')].filter(Boolean);
      };
      var pick = function (service) {
        var r = service && app.querySelector('input[name="bc-service"][value="' + service + '"]');
        if (!r || r.checked) return;
        r.checked = true;
        r.dispatchEvent(new Event('change', { bubbles: true }));
      };
      EZ.openBox = function (service, from) {
        if (dlg.open) { pick(service); return; }
        opener = from || document.activeElement;
        disarm();
        dropPanels();
        body.appendChild(app);
        pick(service);
        behind().forEach(function (el) { el.inert = true; });
        html.classList.add('sheet-open');
        dlg.showModal();
        dlg.scrollTop = 0;
        var chip = app.querySelector('input[name="bc-service"]:checked') || app.querySelector('input[name="bc-service"]');
        if (chip) chip.focus({ preventScroll: true });
      };
      dlg.addEventListener('close', function () {
        home.parent.insertBefore(app, home.next);
        behind().forEach(function (el) { el.inert = false; });
        html.classList.remove('sheet-open');
        // after the browser's own focus restore, which goes to <body> when the opener was never focused (Safari taps)
        var back = opener;
        opener = null;
        setTimeout(function () { if (back && back.isConnected && back.focus) back.focus({ preventScroll: true }); }, 0);
      });
      dlg.querySelector('[data-sheet-close]').addEventListener('click', function () { dlg.close(); });
      // every quote button and service row opens the sheet; the menu's link keeps going to #boxcount
      document.addEventListener('click', function (e) {
        var a = e.target.closest ? e.target.closest('a[data-box], a[data-service]') : null;
        if (!a || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        EZ.openBox(a.getAttribute('data-service') || undefined, a);
      }, true);   // capture: the page script's anchor scroller runs on the bubble and skips a click that is already handled
    };

    var hidePrices = function () {
      if (EZ.PRICES) return;
      Array.prototype.forEach.call(document.querySelectorAll('[data-ez-prices]'), function (el) { el.hidden = true; });
    };
    // every .tools-line says the time in Reynoldsburg: once a minute (on the minute), and when the tab comes back
    var renderTools = function () {
      Array.prototype.forEach.call(document.querySelectorAll('.tools-line'), function (el) {
        var text = EZ.toolsLine(new Date());
        el.hidden = !text;
        if (!text && el.parentNode && el.parentNode.nodeName === 'DD') el.parentNode.parentNode.hidden = true;   // the Hours row
        else if (text && el.textContent !== text) el.textContent = text;
      });
    };
    EZ.renderTools = renderTools;
    var tools = function () {
      renderTools();
      if (!EZ.HOURS) return;
      var tick = function () { renderTools(); setTimeout(tick, 60000 - Date.now() % 60000 + 50); };
      setTimeout(tick, 60000 - Date.now() % 60000 + 50);
      document.addEventListener('visibilitychange', function () { if (!document.hidden) renderTools(); });
    };
    // D5: the site plan's "Your ZIP?" field. A town's ZIP lights its callout; any other ZIP in the county says so and lights nothing.
    var sitePlan = function () {
      var input = document.getElementById('siteplan-zip'), status = document.querySelector('.siteplan__status');
      if (!input || !status) return;
      var callouts = Array.prototype.slice.call(document.querySelectorAll('.siteplan .sp-c'));
      input.addEventListener('input', function () {
        var zip = input.value.trim(), area = EZ.inArea(zip), town = EZ.zipTown(zip);
        callouts.forEach(function (c) { c.classList.toggle('is-match', !!town && c.querySelector('text').textContent === town); });
        status.textContent = area === 'out' ? EZ.OUTSIDE : area === 'in' ? 'In my area.' : '';
      });
    };
    window.addEventListener('beforeprint', function () { fridgeSync(); });
    var start = function () { hidePrices(); boxCount(); sitePlan(); sheet(); didnt(); stickyBar(); tools(); };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = EZ;
})();
