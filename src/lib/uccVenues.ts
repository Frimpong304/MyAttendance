export interface LatLng {
  lat: number;
  lng: number;
}

export interface UccVenue {
  id: string;
  shortCode: string;
  name: string;
  campusZone: 'New Site' | 'Old Site' | 'Science';
  capacity: number;
  center: LatLng;
  radiusMeters: number;
  /** Clockwise polygon vertices around the lecture hall perimeter (WGS84) */
  polygon: LatLng[];
}

export const UCC_VENUES: UccVenue[] = [
  {
    id: 'CALC',
    shortCode: 'CALC',
    name: 'Central Auditorium & Lecture Complex (CALC)',
    campusZone: 'New Site',
    capacity: 1200,
    center: { lat: 5.1156, lng: -1.2898 },
    radiusMeters: 95,
    polygon: [
      { lat: 5.1163, lng: -1.2906 },
      { lat: 5.1163, lng: -1.2890 },
      { lat: 5.1149, lng: -1.2890 },
      { lat: 5.1149, lng: -1.2906 },
    ],
  },
  {
    id: 'LT',
    shortCode: 'LT',
    name: 'Lecture Theatre Complex (LT)',
    campusZone: 'New Site',
    capacity: 850,
    center: { lat: 5.1174, lng: -1.2923 },
    radiusMeters: 85,
    polygon: [
      { lat: 5.1180, lng: -1.2930 },
      { lat: 5.1180, lng: -1.2916 },
      { lat: 5.1168, lng: -1.2916 },
      { lat: 5.1168, lng: -1.2930 },
    ],
  },
  {
    id: 'SCIENCE',
    shortCode: 'SCI',
    name: 'School of Physical & Biological Sciences',
    campusZone: 'Science',
    capacity: 950,
    center: { lat: 5.1142, lng: -1.2882 },
    radiusMeters: 110,
    polygon: [
      { lat: 5.1150, lng: -1.2891 },
      { lat: 5.1150, lng: -1.2873 },
      { lat: 5.1134, lng: -1.2873 },
      { lat: 5.1134, lng: -1.2891 },
    ],
  },
  {
    id: 'G_BLOCK',
    shortCode: 'G-BLK',
    name: 'G-Block Lecture Halls',
    campusZone: 'Old Site',
    capacity: 480,
    center: { lat: 5.1048, lng: -1.2824 },
    radiusMeters: 90,
    polygon: [
      { lat: 5.1055, lng: -1.2831 },
      { lat: 5.1055, lng: -1.2817 },
      { lat: 5.1041, lng: -1.2817 },
      { lat: 5.1041, lng: -1.2831 },
    ],
  },
  {
    id: 'SAM_JONAH',
    shortCode: 'SJL',
    name: 'Sam Jonah Library Seminar Wing',
    campusZone: 'New Site',
    capacity: 600,
    center: { lat: 5.1165, lng: -1.2907 },
    radiusMeters: 100,
    polygon: [
      { lat: 5.1172, lng: -1.2915 },
      { lat: 5.1172, lng: -1.2899 },
      { lat: 5.1158, lng: -1.2899 },
      { lat: 5.1158, lng: -1.2915 },
    ],
  },
  {
    id: 'CAALT',
    shortCode: 'CAALT',
    name: 'C.A. Ackah Lecture Theatre',
    campusZone: 'New Site',
    capacity: 650,
    center: { lat: 5.1131, lng: -1.2934 },
    radiusMeters: 85,
    polygon: [
      { lat: 5.1137, lng: -1.2941 },
      { lat: 5.1137, lng: -1.2927 },
      { lat: 5.1125, lng: -1.2927 },
      { lat: 5.1125, lng: -1.2941 },
    ],
  },
  {
    id: 'NLT',
    shortCode: 'NLT',
    name: 'New Lecture Theatre (NLT)',
    campusZone: 'New Site',
    capacity: 750,
    center: { lat: 5.1184, lng: -1.2909 },
    radiusMeters: 90,
    polygon: [
      { lat: 5.1190, lng: -1.2916 },
      { lat: 5.1190, lng: -1.2902 },
      { lat: 5.1178, lng: -1.2902 },
      { lat: 5.1178, lng: -1.2916 },
    ],
  },
];

export function getVenueById(venueId: string): UccVenue {
  return UCC_VENUES.find((v) => v.id === venueId) ?? UCC_VENUES[0];
}

/** Haversine distance between two WGS84 coordinates in meters */
export function haversineMeters(a: LatLng, b: LatLng): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h =
    sinLat * sinLat +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinLng * sinLng;
  return 2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

/** Ray-casting point-in-polygon check */
export function isPointInPolygon(point: LatLng, polygon: LatLng[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i].lng;
    const yi = polygon[i].lat;
    const xj = polygon[j].lng;
    const yj = polygon[j].lat;
    const intersect =
      yi > point.lat !== yj > point.lat &&
      point.lng < ((xj - xi) * (point.lat - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export interface GeofenceCheckResult {
  coords: LatLng;
  accuracyMeters: number;
  distanceMeters: number;
  insidePolygon: boolean;
  withinRadius: boolean;
  verifiedInside: boolean;
  mockLocationSuspected: boolean;
  mockReasons: string[];
  source: 'live_gps' | 'test_inside' | 'test_outside' | 'test_spoofed';
}

let lastFix: { coords: LatLng; timestamp: number } | null = null;

/**
 * Evaluates a GPS fix against a UCC lecture hall polygon/radius and runs
 * anti-spoofing heuristics for mock-location detection.
 */
export function evaluateGeofence(
  venue: UccVenue,
  coords: LatLng,
  accuracyMeters: number,
  options?: {
    source?: GeofenceCheckResult['source'];
    forceMockFlag?: boolean;
    altitude?: number | null;
    timestamp?: number;
  }
): GeofenceCheckResult {
  const source = options?.source ?? 'live_gps';
  const distanceMeters = Math.round(haversineMeters(coords, venue.center));
  const insidePolygon = isPointInPolygon(coords, venue.polygon);
  const withinRadius = distanceMeters <= venue.radiusMeters;
  const mockReasons: string[] = [];

  if (options?.forceMockFlag) {
    mockReasons.push('Android/iOS Mock Location Provider flag detected');
  }
  if (source === 'live_gps') {
    if (accuracyMeters === 0 || (accuracyMeters > 0 && accuracyMeters < 1.2)) {
      mockReasons.push('Suspiciously synthetic GPS accuracy (< 1.2m)');
    }
    const latStr = coords.lat.toString();
    const lngStr = coords.lng.toString();
    if (
      latStr.includes('.') &&
      latStr.split('.')[1].length <= 3 &&
      lngStr.includes('.') &&
      lngStr.split('.')[1].length <= 3
    ) {
      mockReasons.push('Truncated coordinate precision typical of GPS spoofing apps');
    }
    const now = options?.timestamp ?? Date.now();
    if (lastFix && now - lastFix.timestamp > 500 && now - lastFix.timestamp < 60000) {
      const moved = haversineMeters(lastFix.coords, coords);
      const speedMps = moved / ((now - lastFix.timestamp) / 1000);
      if (speedMps > 35 && moved > 250) {
        mockReasons.push(`Impossible teleport velocity (${Math.round(speedMps)} m/s)`);
      }
    }
    lastFix = { coords, timestamp: now };
  }

  const mockLocationSuspected = mockReasons.length > 0;
  const verifiedInside = (insidePolygon || withinRadius) && !mockLocationSuspected;

  return {
    coords,
    accuracyMeters: Math.round(accuracyMeters),
    distanceMeters,
    insidePolygon,
    withinRadius,
    verifiedInside,
    mockLocationSuspected,
    mockReasons,
    source,
  };
}

export function requestBrowserLocation(): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      reject(new Error('Browser Geolocation API is unavailable on this device.'));
      return;
    }
    navigator.geolocation.getCurrentPosition(resolve, reject, {
      enableHighAccuracy: true,
      timeout: 12000,
      maximumAge: 5000,
    });
  });
}

/** Built-in UCC Cape Coast location test fixtures for off-campus verification */
export function buildCampusTestFix(
  venue: UccVenue,
  mode: 'test_inside' | 'test_outside' | 'test_spoofed'
): GeofenceCheckResult {
  if (mode === 'test_inside') {
    const jitterLat = venue.center.lat + 0.00012;
    const jitterLng = venue.center.lng - 0.00009;
    return evaluateGeofence(venue, { lat: jitterLat, lng: jitterLng }, 8, {
      source: 'test_inside',
    });
  }
  if (mode === 'test_outside') {
    // Amamoma / Diaspora hostel area ~780m outside New Site lecture halls
    return evaluateGeofence(
      venue,
      { lat: venue.center.lat + 0.0068, lng: venue.center.lng - 0.0044 },
      14,
      { source: 'test_outside' }
    );
  }
  return evaluateGeofence(venue, { lat: venue.center.lat, lng: venue.center.lng }, 0, {
    source: 'test_spoofed',
    forceMockFlag: true,
  });
}
