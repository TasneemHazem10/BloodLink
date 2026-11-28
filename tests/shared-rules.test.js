'use strict';

const assert = require('node:assert/strict');
const { setupTestEnv, futureDate } = require('./helpers/env');
const { check } = require('./helpers/harness');

setupTestEnv('rules');

const driveRules = require('../services/drive/services/driveRules');
const eligibility = require('../services/donor/services/eligibility');
const bookingRules = require('../services/booking/services/bookingRules');

check('SR01', 'drive validation accepts and normalises a valid drive', async () => {
  const input = driveRules.validateDriveInput({
    title: '  Community Drive  ',
    venue: '  City Hall ',
    city: ' cairo ',
    area: ' nasr city ',
    date: futureDate(7),
    description: '  Bring ID '
  });
  assert.equal(input.title, 'Community Drive');
  assert.equal(input.venue, 'City Hall');
  assert.equal(input.city, 'Cairo');
  assert.equal(input.area, 'Nasr City');
  assert.equal(input.description, 'Bring ID');
  // City may be omitted: every drive is in Cairo.
  const noCity = driveRules.validateDriveInput({ title: 'Drive', venue: 'Hall', area: 'Maadi', date: futureDate(7) });
  assert.equal(noCity.city, 'Cairo');
  assert.equal(driveRules.placeFor(noCity), 'Hall, Cairo, Egypt');
  // Every area has a centre inside Cairo, used when the venue cannot be geocoded.
  for (const area of driveRules.CAIRO_AREAS) assert.ok(driveRules.withinCairo(driveRules.areaCentre(area)), area);
  assert.equal(driveRules.withinCairo({ lat: 29.37, lon: 47.98 }), false); // Kuwait City
  // locate(): keep a geocoded point inside Cairo, otherwise use the area centre.
  const inCairo = { lat: 29.9650, lon: 31.2600, label: 'Hall, Maadi' };
  assert.equal(await driveRules.locate(noCity, async () => inCairo), inCairo);
  assert.equal((await driveRules.locate(noCity, async () => ({ lat: 29.37, lon: 47.98 }))).source, 'area-centre');
  assert.deepEqual(await driveRules.locate(noCity, async () => null), driveRules.areaCentre('Maadi'));
});

check('SR02', 'drive validation rejects bad title, date, description, city and area', () => {
  const base = { title: 'Valid Drive', venue: 'City Hall', city: 'Cairo', area: 'Zamalek', date: futureDate(7) };
  assert.throws(() => driveRules.validateDriveInput({ ...base, city: 'Kuwait City' }), /only be held in Cairo/);
  assert.throws(() => driveRules.validateDriveInput({ ...base, area: 'Salmiya' }), /area must be one of/);
  assert.throws(() => driveRules.validateDriveInput({ ...base, area: undefined }), /area must be one of/);
  assert.throws(() => driveRules.validateDriveInput({ ...base, title: 'ab' }), /title must be 3-120/);
  assert.throws(() => driveRules.validateDriveInput({ ...base, date: '2026-02-30' }), /date must be a valid date/);
  assert.throws(() => driveRules.validateDriveInput({ ...base, description: 'x'.repeat(1001) }), /description is too long/);
});

check('SR03', 'slot validation accepts ranges and rejects bad times/capacity', () => {
  assert.deepEqual(driveRules.validateSlotInput({ startTime: '09:00', endTime: '11:30', capacity: '4' }),
    { startTime: '09:00', endTime: '11:30', capacity: 4 });
  assert.throws(() => driveRules.validateSlotInput({ startTime: '25:00', endTime: '26:00', capacity: 4 }), /Times must be HH:MM/);
  assert.throws(() => driveRules.validateSlotInput({ startTime: '11:00', endTime: '11:00', capacity: 4 }), /End time must be after/);
  assert.throws(() => driveRules.validateSlotInput({ startTime: '09:00', endTime: '11:00', capacity: 0 }), /capacity must be an integer/);
});

check('SR04', 'slot overlap detection ignores non-overlaps and honours ignoreId', () => {
  const slots = [{ id: 's1', startTime: '09:00', endTime: '11:00' }];
  assert.doesNotThrow(() => driveRules.assertNoOverlap(slots, { startTime: '11:00', endTime: '12:00' }));
  assert.throws(() => driveRules.assertNoOverlap(slots, { startTime: '10:30', endTime: '12:00' }), /Time overlaps with slot 09:00-11:00/);
  assert.doesNotThrow(() => driveRules.assertNoOverlap(slots, { startTime: '10:00', endTime: '12:00' }, 's1'));
});

check('SR05', 'drive filters apply city, area, status and date range', () => {
  const drives = [
    { id: 'd1', city: 'Cairo', area: 'Maadi', status: 'scheduled', date: '2026-12-01' },
    { id: 'd2', city: 'Cairo', area: 'Heliopolis', status: 'completed', date: '2026-12-10' },
    { id: 'd3', city: 'Cairo', area: 'Maadi', status: 'scheduled', date: '2026-11-01' }
  ];
  assert.deepEqual(driveRules.filterDrives(drives, { city: 'cairo' }).map((d) => d.id), ['d1', 'd2', 'd3']);
  assert.deepEqual(driveRules.filterDrives(drives, { area: 'maadi' }).map((d) => d.id), ['d1', 'd3']);
  assert.throws(() => driveRules.filterDrives(drives, { area: 'Salmiya' }), /area must be one of/);
  assert.deepEqual(driveRules.filterDrives(drives, { status: 'scheduled' }).map((d) => d.id), ['d1', 'd3']);
  assert.deepEqual(driveRules.filterDrives(drives, { dateFrom: '2026-12-01', dateTo: '2026-12-10' }).map((d) => d.id), ['d1', 'd2']);
  assert.throws(() => driveRules.filterDrives(drives, { status: 'unknown' }), /status filter is not valid/);
});

check('SR06', 'nearby filter uses haversine distance and radius', () => {
  // Tahrir Square (Downtown Cairo) vs Alexandria, about 180 km away.
  const drives = [
    { id: 'near', lat: 30.0444, lon: 31.2357 },
    { id: 'far', lat: 31.2001, lon: 29.9187 },
    { id: 'unknown', lat: null, lon: null }
  ];
  const result = driveRules.filterNear(drives, { lat: 30.0444, lon: 31.2357 }, 10);
  assert.deepEqual(result.map((d) => d.id), ['near']);
  assert.ok(result[0].distanceKm >= 0 && result[0].distanceKm < 1);
  assert.throws(() => driveRules.filterNear(drives, { lat: 30.0444, lon: 31.2357 }, 600), /radius must be between 1 and 500/);
});

check('SR07', 'report build computes rates from booking stats', () => {
  const report = driveRules.buildReport(
    { id: 'drv1', title: 'Drive', date: futureDate(1) },
    [{ capacity: 6 }, { capacity: 4 }],
    { booked: 5, attended: 3, noShow: 1, cancelled: 1 }
  );
  assert.equal(report.capacity, 10);
  assert.equal(report.slots, 2);
  assert.equal(report.fillRate, 50);
  assert.equal(report.turnoutRate, 60);
  assert.equal(report.noShowRate, 20);
  assert.equal(report.driveId, 'drv1');
});

check('SR08', 'drive ownership, editability and existence guards throw correctly', () => {
  const drive = { id: 'drv1', organizerId: 'org1', status: 'scheduled' };
  assert.doesNotThrow(() => driveRules.assertOwner(drive, { id: 'org1' }));
  assert.throws(() => driveRules.assertOwner(drive, { id: 'org2' }), /Only the organizer/);
  assert.throws(() => driveRules.assertEditable({ ...drive, status: 'cancelled' }), /cannot be edited/);
  assert.throws(() => driveRules.requireDrive(null), /Drive not found/);
  assert.equal(driveRules.requireDrive(drive), drive);
});

check('SR09', 'eligibility accepts an adult donor with sufficient weight', () => {
  const result = eligibility.evaluate({ birthYear: 1990, weightKg: 70 }, '2026-11-24');
  assert.equal(result.eligible, true);
  assert.equal(result.age, 36);
  assert.equal(result.weightKg, 70);
  assert.equal(result.intervalDays, 56);
});

check('SR10', 'eligibility enforces age and weight boundaries', () => {
  assert.match(eligibility.evaluate({ birthYear: 2010, weightKg: 70 }, '2026-11-24').reason, /between 18 and 65/);
  assert.match(eligibility.evaluate({ birthYear: 1950, weightKg: 70 }, '2026-11-24').reason, /between 18 and 65/);
  assert.match(eligibility.evaluate({ birthYear: 1990, weightKg: 49 }, '2026-11-24').reason, /at least 50 kg/);
  assert.equal(eligibility.evaluate({ birthYear: 2010, weightKg: 60 }, '2026-11-24').nextEligibleDate, null);
});

check('SR11', 'eligibility enforces the 56-day interval and deferral', () => {
  const asOf = '2026-11-24';
  const last = eligibility.addDays(asOf, -40);
  const short = eligibility.evaluate({ birthYear: 1990, weightKg: 65, lastDonationDate: last }, asOf);
  assert.equal(short.eligible, false);
  assert.match(short.reason, /At least 56 days/);
  assert.equal(short.nextEligibleDate, eligibility.addDays(last, 56));

  const ok = eligibility.evaluate({ birthYear: 1990, weightKg: 65, lastDonationDate: eligibility.addDays(asOf, -56) }, asOf);
  assert.equal(ok.eligible, true);

  const deferredUntil = eligibility.addDays(asOf, 10);
  const deferred = eligibility.evaluate({ birthYear: 1990, weightKg: 65, deferredUntil }, asOf);
  assert.equal(deferred.eligible, false);
  assert.match(deferred.reason, /deferred until/);
  assert.equal(deferred.nextEligibleDate, deferredUntil);
});

check('SR12', 'eligibility rejects invalid dates and missing profiles', () => {
  assert.throws(() => eligibility.evaluate({ birthYear: 1990, weightKg: 70 }, '24-11-2026'), /date must be a valid date/);
  const missing = eligibility.evaluate(null, '2026-11-24');
  assert.equal(missing.eligible, false);
  assert.match(missing.reason, /profile not found/);
});

check('SR13', 'profile validation covers full and partial updates', () => {
  const full = eligibility.validateProfile({ bloodType: 'O+', weightKg: '62', birthYear: 1990, phone: ' 555 ' });
  assert.deepEqual(full, { bloodType: 'O+', weightKg: 62, birthYear: 1990, phone: '555' });
  assert.deepEqual(eligibility.validateProfile({ weightKg: 70 }, true), { weightKg: 70 });
  assert.throws(() => eligibility.validateProfile({ bloodType: 'Z+', weightKg: 70, birthYear: 1990 }), /bloodType must be one of/);
  assert.throws(() => eligibility.validateProfile({ bloodType: 'O+', weightKg: 20, birthYear: 1990 }), /weightKg must be between/);
  assert.throws(() => eligibility.validateProfile({ bloodType: 'O+', weightKg: 70, birthYear: 1800 }), /birthYear must be a valid year/);
});

check('SR14', 'booking key and status constants are stable', () => {
  assert.equal(bookingRules.bookingKey('drv1', 'donor@example.org'), 'drv1__donor@example.org');
  assert.deepEqual(bookingRules.STATUSES, ['confirmed', 'cancelled', 'attended', 'no_show']);
  assert.equal(bookingRules.ACTIVE, 'confirmed');
});

check('SR15', 'bookable guard checks status, date and eligibility', () => {
  const date = '2026-11-24';
  assert.doesNotThrow(() => bookingRules.assertBookable({ status: 'scheduled', date: '2026-12-01' }, { eligible: true }, date));
  assert.throws(() => bookingRules.assertBookable({ status: 'cancelled', date: '2026-12-01' }, { eligible: true }, date), /not accepting bookings/);
  assert.throws(() => bookingRules.assertBookable({ status: 'scheduled', date: '2026-11-01' }, { eligible: true }, date), /date has passed/);
  assert.throws(() => bookingRules.assertBookable({ status: 'scheduled', date: '2026-12-01' }, { eligible: false, reason: 'Too young' }, date), /Too young/);
  assert.throws(() => bookingRules.assertBookable({ status: 'scheduled', date: 'not-a-date' }, { eligible: true }, date), /Drive date is invalid/);
});

check('SR16', 'cancel ownership and status guards', () => {
  const booking = { id: 'b1', donorId: 'donor1', organizerId: 'org1', status: 'confirmed' };
  assert.doesNotThrow(() => bookingRules.assertCanCancel(booking, { id: 'donor1', role: 'donor' }));
  assert.doesNotThrow(() => bookingRules.assertCanCancel(booking, { id: 'org1', role: 'organizer' }));
  assert.throws(() => bookingRules.assertCanCancel(booking, { id: 'donor2', role: 'donor' }), /belongs to another account/);
  assert.throws(() => bookingRules.assertCanCancel({ ...booking, status: 'cancelled' }, { id: 'donor1' }), /already cancelled/);
  assert.throws(() => bookingRules.assertCanCancel(null, { id: 'donor1' }), /Booking not found/);
});

check('SR17', 'check-in ownership and status guards', () => {
  const booking = { id: 'b1', donorId: 'donor1', organizerId: 'org1', status: 'confirmed' };
  assert.doesNotThrow(() => bookingRules.assertCanCheckIn(booking, { id: 'org1', role: 'organizer' }));
  assert.doesNotThrow(() => bookingRules.assertCanCheckIn({ ...booking, status: 'attended' }, { id: 'org1', role: 'organizer' }));
  assert.throws(() => bookingRules.assertCanCheckIn(booking, { id: 'donor1', role: 'donor' }), /Only the organizer/);
  assert.throws(() => bookingRules.assertCanCheckIn(booking, { id: 'org2', role: 'organizer' }), /Only the organizer/);
  assert.throws(() => bookingRules.assertCanCheckIn({ ...booking, status: 'cancelled' }, { id: 'org1', role: 'organizer' }), /cannot be checked in/);
});

check('SR18', 'booking statistics and tomorrow helper', () => {
  const bookings = [
    { driveId: 'd1', status: 'confirmed' },
    { driveId: 'd1', status: 'attended' },
    { driveId: 'd1', status: 'no_show' },
    { driveId: 'd1', status: 'cancelled' },
    { driveId: 'd2', status: 'confirmed' }
  ];
  assert.deepEqual(bookingRules.countStats(bookings, 'd1'),
    { booked: 3, confirmed: 1, attended: 1, noShow: 1, cancelled: 1, total: 4 });
  assert.equal(bookingRules.tomorrow(), futureDate(1));
});

check('SR19', 'email: Resend first, Brevo fallback, sender parsed, templates escaped', async () => {
  const { setEnv } = require('../shared/config');
  const { sendEmail, parseSender } = require('../shared/external/email');
  const templates = require('../services/booking/services/templates');
  const realFetch = globalThis.fetch;
  const calls = [];
  let replies = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url: String(url), headers: options.headers, body: JSON.parse(options.body) });
    const [status, body] = replies.shift();
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  };
  // Simulate the deployed Worker: live mode with both provider keys.
  setEnv({ TEST_MODE: '0', EMAIL_MODE: 'live', BREVO_API_KEY: 'brevo-test', RESEND_API_KEY: 'resend-test',
    EMAIL_FROM: 'Blood Drive <team@example.org>' });
  const message = { to: 'donor@example.org', name: 'Donor', subject: 'Hello', html: '<p>Hi</p>', text: 'Hi' };
  try {
    replies = [[200, { id: 'resend-1' }]];
    const viaResend = await sendEmail(message);
    assert.deepEqual(viaResend, { status: 'sent', provider: 'resend', messageId: 'resend-1' });
    assert.equal(calls[0].url, 'https://api.resend.com/emails');
    assert.equal(calls[0].headers.authorization, 'Bearer resend-test');
    assert.equal(calls[0].body.from, 'Blood Drive <team@example.org>');
    assert.deepEqual(calls[0].body.to, ['donor@example.org']);
    assert.equal(calls[0].body.text, 'Hi');

    // Resend testing mode rejects recipients other than the account owner (403);
    // the optional Brevo key is then tried.
    calls.length = 0;
    replies = [[403, { message: 'testing mode' }], [201, { messageId: 'brevo-1' }]];
    const viaBrevo = await sendEmail(message);
    assert.deepEqual(viaBrevo, { status: 'sent', provider: 'brevo', messageId: 'brevo-1' });
    assert.deepEqual(calls.map((call) => new URL(call.url).host), ['api.resend.com', 'api.brevo.com']);
    assert.equal(calls[1].headers['api-key'], 'brevo-test');
    assert.deepEqual(calls[1].body.sender, { name: 'Blood Drive', email: 'team@example.org' });

    replies = [[403, { message: 'testing mode' }], [401, { message: 'Key not found' }]];
    await assert.rejects(sendEmail(message), /Resend returned 403.*\|.*Brevo returned 401/);
  } finally {
    globalThis.fetch = realFetch;
    setEnv(null);
  }

  assert.deepEqual(parseSender('team@example.org'), { name: 'Blood Donation Drive', email: 'team@example.org' });
  const mail = templates.confirmation({
    id: 'b1', donorName: '<b>Eve</b>', driveTitle: 'Drive', driveDate: '2026-12-01',
    startTime: '09:00', endTime: '10:00', venue: 'Hall', area: 'Maadi', city: 'Cairo'
  });
  assert.match(mail.html, /&lt;b&gt;Eve&lt;\/b&gt;/);
  assert.doesNotMatch(mail.html, /<b>Eve/);
  assert.match(mail.html, /Hall, Maadi, Cairo/);
  assert.match(mail.text, /Hall, Maadi, Cairo/);
});
