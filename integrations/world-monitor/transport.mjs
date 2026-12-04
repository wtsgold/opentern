// SPDX-License-Identifier: AGPL-3.0-only
// Public, attributed observations. Missing coverage is never a zero count.
export const SHIPPING_URL = 'https://www.worldmonitor.app/data/v1/chokepoints/latest.json';
export const FAA_URL = 'https://nasstatus.faa.gov/api/airport-events';
export const REGIONS = [
  { id: 'hormuz', bounds: [55, 25.4, 58.7, 27.5] },
  { id: 'persian_gulf', bounds: [48, 24, 55, 30.6] },
  { id: 'oman', bounds: [58.7, 22, 62, 26.5] },
];
const ms = value => typeof value === 'number' ? (value < 1e12 ? value * 1000 : value) : Date.parse(value);
export function tankerSummary(data, now = Date.now()) {
  const snapshot = data?.snapshot;
  const fresh = data?.dataAvailable === true && Number.isFinite(ms(snapshot?.snapshotAt)) && Math.abs(now - ms(snapshot.snapshotAt)) < 15 * 60_000;
  const vessels = new Map();
  for (const ship of snapshot?.tankerReports ?? []) {
    if (!ship.mmsi || !(ship.shipType >= 80 && ship.shipType <= 89) || !Number.isFinite(ship.lat) || !Number.isFinite(ship.lon)) continue;
    if (!Number.isFinite(ms(ship.timestamp)) || Math.abs(now - ms(ship.timestamp)) >= 15 * 60_000) continue;
    if (!vessels.has(ship.mmsi) || ms(ship.timestamp) > ms(vessels.get(ship.mmsi).timestamp)) vessels.set(ship.mmsi, ship);
  }
  const regions = REGIONS.map(region => {
      const [west, south, east, north] = region.bounds;
      const ships = [...vessels.values()].filter(s => s.lon >= west && s.lon < east && s.lat >= south && s.lat < north);
      const knownSpeed = ships.filter(s => typeof s.speed === 'number' && Number.isFinite(s.speed) && s.speed >= 0 && s.speed < 102.3);
      const covered = fresh && ships.length > 0;
      return { ...region, observed: covered ? ships.length : null, slow: covered && knownSpeed.length > 0 ? knownSpeed.filter(s => s.speed <= 0.5).length : null,
        unknownSpeed: covered ? ships.length - knownSpeed.length : null, vessels: covered ? ships : [] };
    });
  return { available: fresh && regions.some(region=>region.observed !== null), observedAt: fresh ? new Date(ms(snapshot.snapshotAt)).toISOString() : null,
    // Observed slow-moving tankers are not necessarily anchored or obstructed.
    regions };
}

export function normalizeShipping(data, now = Date.now()) {
  if (data?.dataset !== 'worldmonitor-chokepoint-status' || !Array.isArray(data.chokepoints)) throw new Error('Invalid shipping response');
  const observedAt = data.source_fetched_at || data.generated_at;
  const age = now - Date.parse(observedAt);
  return { available: true, stale: !Number.isFinite(age) || age < -5 * 60_000 || age > 48 * 3600_000,
    observedAt, snapshotDate: data.snapshot_date, partial: data.upstream_unavailable === true,
    attribution: data.attribution, license: 'CC-BY-4.0', source: SHIPPING_URL,
    rows: data.chokepoints.filter(c => typeof c.id === 'string' && Number.isFinite(c.lat) && Number.isFinite(c.lon)).map(c => ({
      ...c, todayTotal: c.transit_today_counts_available === true && Number.isFinite(c.transit_today_total) ? c.transit_today_total : null,
      todayTanker: c.transit_today_counts_available === true && Number.isFinite(c.transit_today_tanker) ? c.transit_today_tanker : null,
      // An analytical traffic-light score is not an operational closure claim.
      closureConfirmed: null,
    })) };
}

export function normalizeFaa(data, now = Date.now()) {
  if (!Array.isArray(data)) throw new Error('Invalid FAA response');
  const rows = [];
  const keys = ['groundStop', 'groundDelay', 'airportClosure', 'arrivalDelay', 'departureDelay', 'freeForm', 'deicing'];
  for (const airport of data) for (const type of keys) {
    const event = airport[type];
    if (!event || typeof event !== 'object') continue;
    const end = ms(event.endTime);
    if (Number.isFinite(end) && end < now) continue;
    const start = ms(event.startTime);
    if (Number.isFinite(start) && start > now) continue;
    const lat = Number(airport.latitude), lon = Number(airport.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    rows.push({ id: `${airport.airportId}-${type}-${event.id ?? ''}`, iata: airport.airportId, name: airport.airportLongName,
      lat, lon, type, reason: event.simpleText || event.reason || event.text || '',
      // Keep conditional NOTAM text intact; a free-form advisory does not mean
      // the whole airport, all flights, or all airspace is closed.
      avgDelayMinutes: Number.isFinite(Number(event.averageDelay)) ? Number(event.averageDelay) : null,
      range: event.arrivalDeparture ? [event.arrivalDeparture.min, event.arrivalDeparture.max].filter(Boolean).join(' – ') : '',
      observedAt: event.updateTime || event.updatedAt || event.issuedDate || null,
      endTime: event.endTime || null, source: 'FAA NAS', region: 'US' });
  }
  return { available: true, retrievedAt: new Date(now).toISOString(), source: FAA_URL, region: 'US', rows };
}

export function createTransportService({ fetchJson, snapshot, aviation, now = Date.now }) {
  let cache, pending, expires = 0;
  const get = async () => {
    if (cache && now() < expires) return cache;
    if (pending) return pending;
    pending = (async () => {
      const result = await Promise.allSettled([fetchJson(SHIPPING_URL), fetchJson(FAA_URL), snapshot(), aviation()]);
      const value = (i, normalize) => { try { if (result[i].status !== 'fulfilled') throw new Error(); return normalize(result[i].value, now()); } catch { return { available: false, rows: [] }; } };
      cache = { fetchedAt: new Date(now()).toISOString(), shipping: value(0, normalizeShipping), faa: value(1, normalizeFaa),
        tankers: value(2, tankerSummary), international: value(3, data => {
          if (!Array.isArray(data?.alerts)) throw new Error();
          const alerts = data.alerts.filter(a => !/^(US|USA|United States)$/i.test(a.country ?? ''));
          const covered = alerts.filter(a => a.severity && !/UNKNOWN|UNSPECIFIED/.test(a.severity) && a.source && !/UNSPECIFIED/.test(a.source) && Number.isFinite(ms(a.updatedAt)) && Math.abs(now()-ms(a.updatedAt)) <= 90*60_000);
          return { available: covered.length > 0, covered: covered.length, unknown: alerts.length - covered.length,
            rows: covered.filter(a => !/NORMAL/.test(a.severity)) };
        }) };
      expires = now() + 120_000;
      return cache;
    })().finally(() => { pending = null; });
    return pending;
  };
  get.invalidate=()=>{expires=0;};
  return get;
}
