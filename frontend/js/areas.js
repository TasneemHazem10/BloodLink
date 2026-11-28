// Every drive is held in Cairo. The list of Cairo areas comes from the Drive
// API (GET /api/drives/areas), which also rejects any other area, so the page
// never keeps its own copy of the data.
import { request } from './api.js';
import { esc } from './ui.js';

export const CITY = 'Cairo';

let cached = null;

// Loads the areas once per page load. On failure the next call tries again.
export async function loadAreas() {
  if (!cached) {
    cached = request('drive', 'GET', '/api/drives/areas', { auth: false })
      .then((data) => data.areas || [])
      .catch((error) => { cached = null; throw error; });
  }
  return cached;
}

export function areaOptions(areas, selected = '', placeholder = '') {
  const first = placeholder ? `<option value="">${esc(placeholder)}</option>` : '';
  return first + areas.map((area) =>
    `<option value="${esc(area)}" ${area === selected ? 'selected' : ''}>${esc(area)}</option>`).join('');
}

// "Nasr City, Cairo" for new drives; older records without an area still show their city.
export function locationText(drive) {
  return [drive.area, drive.city || CITY].filter(Boolean).join(', ');
}
