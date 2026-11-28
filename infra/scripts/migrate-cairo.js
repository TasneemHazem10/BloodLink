'use strict';

/*
 * One-off data migration: every drive is held in Cairo (see driveRules.js).
 * Older drives were created with other cities (for example Kuwait City). This
 * script moves each of them to Cairo, gives it a valid Cairo area, looks the
 * address up again with OpenStreetMap (Egypt only) and copies the area onto
 * the drive's bookings so confirmation/reminder emails show the right place.
 *
 * It reads the same settings as the services:
 *   Floci (Git Bash):  DATA_DRIVER=dynamo AWS_ENDPOINT_URL=http://localhost:4566 node infra/scripts/migrate-cairo.js
 *   Neon:              DATA_DRIVER=neon DATABASE_URL=<connection string> node infra/scripts/migrate-cairo.js
 * Add --dry-run to print the plan without writing anything. Safe to re-run:
 * drives that are already in Cairo with a valid area are left alone, unless
 * --relocate is given, which looks every drive's address up again.
 */
const { createStore } = require('../../shared/store');
const { setStore } = require('../../shared/context');
const { geocode } = require('../../shared/external/geo');
const { CITY, CAIRO_AREAS, canonicalArea, locate, withinCairo } = require('../../services/drive/services/driveRules');

const dryRun = process.argv.includes('--dry-run');
const relocate = process.argv.includes('--relocate');
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

(async () => {
  const store = setStore(createStore());
  await store.init();
  const drives = (await store.all('bdo_drives')).sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  const bookings = await store.all('bdo_bookings');
  let moved = 0;

  for (const [index, drive] of drives.entries()) {
    const area = canonicalArea(drive.area);
    // Already in Cairo with a valid area and a point inside Cairo: nothing to
    // do, unless --relocate asks to look every drive up again.
    if (!relocate && drive.city === CITY && area && withinCairo(drive)) continue;
    // Spread old drives across the Cairo areas so the area filter has something to show.
    const newArea = area || CAIRO_AREAS[index % CAIRO_AREAS.length];
    const next = { venue: drive.venue, area: newArea, city: CITY };
    console.log(`${dryRun ? 'would move' : 'moving'} ${drive.id} "${drive.title}": ${drive.city || '?'} -> ${newArea}, ${CITY}`);
    if (dryRun) { moved += 1; continue; }

    // Same rule as the Drive service: geocode the venue, fall back to the area
    // centre. Nominatim asks for at most one request per second.
    const point = await locate(next, geocode);
    await pause(1100);
    await store.update('bdo_drives', drive.id, {
      city: CITY,
      area: newArea,
      lat: point.lat,
      lon: point.lon,
      locationLabel: point.label
    });
    for (const booking of bookings.filter((row) => row.driveId === drive.id)) {
      await store.update('bdo_bookings', booking.id, { city: CITY, area: newArea });
    }
    moved += 1;
  }

  console.log(`${dryRun ? 'Dry run: ' : ''}${moved} of ${drives.length} drive(s) ${dryRun ? 'need moving' : 'moved'} to ${CITY}.`);
  if (store.close) store.close();
})().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
