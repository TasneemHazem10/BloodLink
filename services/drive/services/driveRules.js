'use strict';

// Business rules for drive management (Student 1).
const { badRequest, conflict, forbidden, notFound } = require('../../../shared/errors');
const { isDate, isTime } = require('../../../shared/validate');
const { distanceKm } = require('../../../shared/external/geo');

const STATUSES = ['scheduled', 'cancelled', 'completed'];

// Every drive takes place in Cairo. The organizer picks one of these areas;
// frontend/js/areas.js shows the same list, but this one is the authority.
const CITY = 'Cairo';
const CAIRO_AREAS = [
  'Downtown', 'Garden City', 'Zamalek', 'Abbassia', 'Heliopolis', 'Nasr City',
  'New Cairo', 'Maadi', 'Mokattam', 'Shubra', 'Ain Shams', 'Helwan'
];

// Centre of each area, taken from OpenStreetMap Nominatim (Nov 2026). Used when
// the venue itself cannot be geocoded, so the map link still lands in the right
// district. Plain "<area>, Cairo" lookups are not reliable for every area
// ("Downtown" matches a guest house, "Heliopolis" the ancient site), hence the table.
const AREA_CENTRES = {
  Downtown: [30.0444, 31.2357], // Tahrir Square
  'Garden City': [30.0348, 31.2315],
  Zamalek: [30.0630, 31.2196],
  Abbassia: [30.0728, 31.2841],
  Heliopolis: [30.1006, 31.3329],
  'Nasr City': [30.0521, 31.3422],
  'New Cairo': [30.0278, 31.4757],
  Maadi: [29.9603, 31.2631],
  Mokattam: [30.0333, 31.2833],
  Shubra: [30.0806, 31.2454], // Rod El-Farag, Shubra
  'Ain Shams': [30.1305, 31.3167],
  Helwan: [29.8500, 31.3333]
};

// Greater Cairo, generously: anything the geocoder returns outside this box
// is the wrong place (a same-named street elsewhere in Egypt).
function withinCairo(point) {
  return Boolean(point) && Number.isFinite(point.lat) && Number.isFinite(point.lon)
    && point.lat >= 29.7 && point.lat <= 30.3 && point.lon >= 30.9 && point.lon <= 31.8;
}

function areaCentre(area) {
  const [lat, lon] = AREA_CENTRES[area];
  return { lat, lon, label: `${area}, ${CITY}, Egypt`, source: 'area-centre' };
}

// Geocode the venue (external API); fall back to the area centre when the
// venue is unknown or resolves outside Cairo.
async function locate(input, geocodeFn) {
  const point = await geocodeFn(placeFor(input));
  return withinCairo(point) ? point : areaCentre(input.area);
}

function canonicalArea(value) {
  const wanted = String(value || '').trim().toLowerCase();
  return CAIRO_AREAS.find((area) => area.toLowerCase() === wanted) || null;
}

function assertOwner(drive, user) {
  if (drive.organizerId !== user.id) throw forbidden('Only the organizer who created this drive can change it');
}

function assertEditable(drive) {
  if (drive.status !== 'scheduled') throw conflict(`A ${drive.status} drive cannot be edited`);
}

function validateDriveInput(body) {
  const title = String(body.title || '').trim();
  const venue = String(body.venue || '').trim();
  const city = String(body.city || CITY).trim();
  if (title.length < 3 || title.length > 120) throw badRequest('title must be 3-120 characters');
  if (venue.length < 3 || venue.length > 160) throw badRequest('venue must be 3-160 characters');
  if (city.toLowerCase() !== CITY.toLowerCase()) throw badRequest('Drives can only be held in Cairo');
  const area = canonicalArea(body.area);
  if (!area) throw badRequest(`area must be one of: ${CAIRO_AREAS.join(', ')}`);
  if (!isDate(body.date)) throw badRequest('date must be a valid date in YYYY-MM-DD format');
  if (body.description !== undefined && String(body.description).length > 1000) throw badRequest('description is too long');
  return {
    title,
    venue,
    city: CITY,
    area,
    date: body.date,
    description: String(body.description || '').trim()
  };
}

function validateSlotInput(body) {
  const { startTime, endTime, capacity } = body;
  if (!isTime(startTime) || !isTime(endTime)) throw badRequest('Times must be HH:MM (24-hour)');
  if (startTime >= endTime) throw badRequest('End time must be after start time');
  const seats = Number(capacity);
  if (!Number.isInteger(seats) || seats < 1 || seats > 200) throw badRequest('capacity must be an integer from 1 to 200');
  return { startTime, endTime, capacity: seats };
}

function assertNoOverlap(slots, candidate, ignoreId = null) {
  const clash = slots.find((slot) => slot.id !== ignoreId
    && slot.startTime < candidate.endTime && candidate.startTime < slot.endTime);
  if (clash) throw conflict(`Time overlaps with slot ${clash.startTime}-${clash.endTime}`);
}

function filterDrives(drives, query) {
  let result = drives;
  if (query.city) {
    const city = String(query.city).toLowerCase();
    result = result.filter((drive) => drive.city.toLowerCase().includes(city));
  }
  if (query.area) {
    const area = canonicalArea(query.area);
    if (!area) throw badRequest(`area must be one of: ${CAIRO_AREAS.join(', ')}`);
    result = result.filter((drive) => drive.area === area);
  }
  if (query.status) {
    if (!STATUSES.includes(query.status)) throw badRequest('status filter is not valid');
    result = result.filter((drive) => drive.status === query.status);
  }
  if (query.dateFrom || query.dateTo) {
    if (query.dateFrom && !isDate(query.dateFrom)) throw badRequest('dateFrom must be YYYY-MM-DD');
    if (query.dateTo && !isDate(query.dateTo)) throw badRequest('dateTo must be YYYY-MM-DD');
    result = result.filter((drive) => (!query.dateFrom || drive.date >= query.dateFrom)
      && (!query.dateTo || drive.date <= query.dateTo));
  }
  return result;
}

function filterNear(drives, point, radiusKm) {
  const radius = Number(radiusKm || 25);
  if (!Number.isFinite(radius) || radius <= 0 || radius > 500) throw badRequest('radius must be between 1 and 500 km');
  return drives
    .filter((drive) => Number.isFinite(drive.lat) && Number.isFinite(drive.lon))
    .map((drive) => ({ drive, distance: distanceKm(point.lat, point.lon, drive.lat, drive.lon) }))
    .filter((entry) => entry.distance <= radius)
    .sort((a, b) => a.distance - b.distance)
    .map((entry) => ({ ...entry.drive, distanceKm: Math.round(entry.distance * 10) / 10 }));
}

function buildReport(drive, slots, stats) {
  const capacity = slots.reduce((total, slot) => total + Number(slot.capacity || 0), 0);
  const booked = stats.booked || 0;
  const attended = stats.attended || 0;
  const noShow = stats.noShow || 0;
  const cancelled = stats.cancelled || 0;
  return {
    driveId: drive.id,
    driveTitle: drive.title,
    date: drive.date,
    slots: slots.length,
    capacity,
    booked,
    attended,
    noShow,
    cancelled,
    fillRate: capacity ? Math.round((booked / capacity) * 1000) / 10 : 0,
    turnoutRate: booked ? Math.round((attended / booked) * 1000) / 10 : 0,
    noShowRate: booked ? Math.round((noShow / booked) * 1000) / 10 : 0,
    generatedAt: new Date().toISOString()
  };
}

function requireDrive(drive) {
  if (!drive) throw notFound('Drive not found');
  return drive;
}

// The address sent to the geocoder: the venue, inside Cairo, Egypt. The area is
// left out on purpose: Nominatim's free-text search finds "Cairo Tower, Cairo,
// Egypt" but not "Cairo Tower, Zamalek, Cairo, Egypt". The area is used as the
// fallback point instead (see locate()).
function placeFor(input) {
  return `${input.venue}, ${CITY}, Egypt`;
}

module.exports = {
  STATUSES, CITY, CAIRO_AREAS, canonicalArea, placeFor, withinCairo, areaCentre, locate, assertOwner, assertEditable, validateDriveInput, validateSlotInput,
  assertNoOverlap, filterDrives, filterNear, buildReport, requireDrive
};
