const test = require('node:test'), assert = require('node:assert'), EZ = require('../src/js/core.js');
const r = (low, high, from = false, photos = false) => ({ low, high, from, photos });
test('2 dressers + 1 bed', () => assert.deepEqual(EZ.price([{ kind: 'piece', count: 3 }]), r(225, 450)));
test('1 PAX frame', () => assert.deepEqual(EZ.price([{ kind: 'wardrobe', count: 1 }]), r(120, 250)));
test('1 bookcase', () => assert.deepEqual(EZ.price([{ kind: 'piece', count: 1 }]), r(75, 150)));
test('cabinets 6-10, flat-pack', () => assert.deepEqual(EZ.price([{ kind: 'cabinet', count: [6, 10] }, { kind: 'rta', count: [6, 10] }]), r(690, 2100)));
test('cabinets 21+, assembled', () => assert.equal(EZ.formatPrice(EZ.price([{ kind: 'cabinet', count: [21, null] }])), 'from $1,680'));
test('RTA only, 1-5', () => assert.deepEqual(EZ.price([{ kind: 'rta', count: [1, 5] }]), r(75, 300)));
test('a line priced from photos', () => assert.equal(EZ.formatPrice(EZ.price([{ kind: 'piece', count: 1 }, { kind: 'photos', count: 1 }])), '$75–$150 + items priced from photos'));
test('only photo lines', () => assert.equal(EZ.formatPrice(EZ.price([{ kind: 'photos', count: 1 }])), 'Priced from photos'));
test('nothing chosen', () => { assert.deepEqual(EZ.price([]), r(0, 0)); assert.equal(EZ.formatPrice(EZ.price([])), ''); });
test('zip input', () => {
  for (const z of ['43068', ' 43209 ', '43054-1234']) assert.equal(EZ.inArea(z), 'in');
  assert.equal(EZ.inArea('43015'), 'out');
  for (const z of ['4306', 'abcde', '']) assert.equal(EZ.inArea(z), 'invalid');
});
test('message', () => assert.equal(EZ.message({ service: 'Furniture assembly', items: [{ label: 'wardrobe (IKEA PAX)', count: 1 }, { label: 'nightstand', count: 2 }],
  anchor: 'yes', zip: '43068', when: 'this week, weekend morning', name: 'Dana', reply: 'text' }),
  "Hi Elab, quote request from your website.\nJob: Furniture assembly\nItems: 1 × wardrobe (IKEA PAX), 2 × nightstand\nAnchor to wall: yes\nZIP: 43068 · When: this week, weekend morning\nName: Dana · Reply by text\nI'll attach photos of the boxes/instructions here."));
test('cabinet message', () => assert.equal(EZ.message({ service: 'Cabinet installation',
  cabinets: { band: '6–10', type: 'wall and base', rta: true, room: 'kitchen', removeOld: true }, zip: '43209', when: 'flexible', reply: 'call' }),
  "Hi Elab, quote request from your website.\nJob: Cabinet installation\nCabinets: 6–10 boxes, wall and base, flat-pack (RTA), kitchen\nRemove old cabinets: yes\nZIP: 43209 · When: flexible\nReply by call\nI'll attach photos of the boxes/instructions here."));
test('worked examples: item lines', () => {
  const line = st => EZ.message(st).split('\n')[2];
  assert.equal(line({ service: 'Furniture assembly', items: [{ label: 'dresser', count: 2 }, { label: 'bed', count: 1 }] }), 'Items: 2 × dresser, 1 × bed');
  assert.equal(line({ service: 'Furniture assembly', items: [{ label: 'wardrobe/PAX frame', count: 1 }] }), 'Items: 1 × wardrobe/PAX frame');
  assert.equal(line({ service: 'Furniture assembly', items: [{ label: 'bookcase', count: 1 }] }), 'Items: 1 × bookcase');
  assert.equal(line({ service: 'Cabinet installation', cabinets: { band: '6–10', rta: true } }), 'Cabinets: 6–10 boxes, flat-pack (RTA)');
  assert.equal(line({ service: 'Cabinet installation', cabinets: { band: '21+', rta: false } }), 'Cabinets: 21+ boxes, already assembled');
  assert.equal(line({ service: 'Cabinet assembly (RTA)', cabinets: { band: '1–5', rta: true } }), 'Cabinets: 1–5 boxes, flat-pack (RTA)');
});
test('notes keep their lines', () => assert.match(EZ.message({ service: 'Repair', items: [{ label: 'drawer', count: 1 }], notes: 'Gate code: 4#2 & leave by the shed?\nThanks 🙂' }),
  /\nNotes: Gate code: 4#2 & leave by the shed\?\nThanks 🙂\nI'll attach photos/));
const at = iso => EZ.toolsLine(new Date(iso)).replace(/’/g, "'");
test('tools line: Sunday 16:00 ET', () => assert.equal(at('2026-12-06T21:00:00Z'), "Sunday 4:00 pm in Reynoldsburg. I'm on the tools till 10 pm."));
test('tools line: 23:30 ET', () => assert.equal(at('2026-12-07T04:30:00Z'), '11:30 pm in Reynoldsburg. Back on at 8 am.'));
test('tools line: 07:59 ET', () => assert.equal(at('2026-12-07T12:59:00Z'), '7:59 am in Reynoldsburg. Back on at 8 am.'));
test('tools line: 08:00 ET', () => assert.match(at('2026-12-07T13:00:00Z'), /^Monday 8:00 am in Reynoldsburg\. I'm on the tools/));
test('tools line: daylight saving', () => assert.match(at('2027-03-14T12:30:00Z'), /^Sunday 8:30 am in Reynoldsburg/));
test('tools line: 21:59 is in hours, 22:00 is not', () => {
  assert.equal(at('2026-12-08T02:59:00Z'), "Monday 9:59 pm in Reynoldsburg. I'm on the tools till 10 pm.");
  assert.equal(at('2026-12-08T03:00:00Z'), '10:00 pm in Reynoldsburg. Back on at 8 am.');
});
test('tools line: 12:05 am and 12:00 pm', () => {
  assert.equal(at('2026-12-07T05:05:00Z'), '12:05 am in Reynoldsburg. Back on at 8 am.');
  assert.equal(at('2026-12-07T17:00:00Z'), "Monday 12:00 pm in Reynoldsburg. I'm on the tools till 10 pm.");
});
test('tools line: hours come from EZ.HOURS, none means no line', () => {
  const was = EZ.HOURS;
  EZ.HOURS = { tz: 'America/New_York', open: '09:30', close: '18:00', days: [0, 1, 2, 3, 4, 5, 6] };
  assert.equal(at('2026-12-07T13:00:00Z'), '8:00 am in Reynoldsburg. Back on at 9:30 am.');
  assert.equal(at('2026-12-07T15:00:00Z'), "Monday 10:00 am in Reynoldsburg. I'm on the tools till 6 pm.");
  EZ.HOURS = null;
  assert.equal(EZ.toolsLine(new Date()), '');
  EZ.HOURS = was;
});
test('zipTown: a town\'s main ZIPs, the dominant town, and none', () => {
  assert.equal(EZ.zipTown('43209'), 'Bexley');
  assert.equal(EZ.zipTown(' 43209-1234 '), 'Bexley');
  assert.equal(EZ.zipTown('43068'), 'Reynoldsburg');
  assert.equal(EZ.zipTown('43201'), 'Columbus');
  assert.equal(EZ.zipTown('43064'), null);   // in Franklin County, no town of mine holds most of it
  assert.equal(EZ.inArea('43064'), 'in');
  assert.equal(EZ.zipTown('43015'), null);   // out of area
  for (const z of ['4306', 'abcde', '']) assert.equal(EZ.zipTown(z), null);
});
test('zipTown: every ZIP is in the county and every town named is one of TOWNS', () => {
  assert.deepEqual(Object.keys(EZ.ZIP_TOWN).sort(), EZ.FRANKLIN_ZIPS.slice().sort());
  for (const t of Object.values(EZ.ZIP_TOWN)) assert.ok(t === null || EZ.TOWNS.includes(t), String(t));
});
test('the out-of-area message has one source', () => assert.equal(EZ.OUTSIDE, 'Outside Franklin County? Text me; a travel charge may apply.'));
