import React from 'react';
import { UCC_VENUES, type GeofenceCheckResult, type LatLng, type UccVenue } from '../lib/uccVenues';

interface Props {
  selectedVenueId: string;
  onSelectVenue?: (venueId: string) => void;
  studentFix?: GeofenceCheckResult | null;
  compact?: boolean;
}

// Bounding box enclosing UCC Cape Coast New Site, Science, and Old Site venues
const MIN_LAT = 5.1028;
const MAX_LAT = 5.1202;
const MIN_LNG = -1.2958;
const MAX_LNG = -1.2804;

const VIEW_W = 640;
const VIEW_H = 360;
const PAD = 34;

function project(coord: LatLng): { x: number; y: number } {
  const xNorm = (coord.lng - MIN_LNG) / (MAX_LNG - MIN_LNG);
  const yNorm = 1 - (coord.lat - MIN_LAT) / (MAX_LAT - MIN_LAT);
  return {
    x: PAD + xNorm * (VIEW_W - PAD * 2),
    y: PAD + yNorm * (VIEW_H - PAD * 2),
  };
}

export const CampusGeofenceMap: React.FC<Props> = ({
  selectedVenueId,
  onSelectVenue,
  studentFix,
  compact = false,
}) => {
  const activeVenue: UccVenue =
    UCC_VENUES.find((v) => v.id === selectedVenueId) ?? UCC_VENUES[0];
  const activeCenter = project(activeVenue.center);

  // Clamp student pin inside viewBox if user is outside Cape Coast so vector remains visible
  const rawStudentPt = studentFix ? project(studentFix.coords) : null;
  const studentPt = rawStudentPt
    ? {
        x: Math.max(18, Math.min(VIEW_W - 18, rawStudentPt.x)),
        y: Math.max(18, Math.min(VIEW_H - 18, rawStudentPt.y)),
        clamped:
          rawStudentPt.x < 18 ||
          rawStudentPt.x > VIEW_W - 18 ||
          rawStudentPt.y < 18 ||
          rawStudentPt.y > VIEW_H - 18,
      }
    : null;

  return (
    <div className="border border-slate-200 rounded-xl bg-white overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-slate-100">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">
            UCC Cape Coast Geofence Polygons
          </h3>
          <p className="text-xs text-slate-500 font-mono tabular-nums">
            {activeVenue.shortCode} · {activeVenue.center.lat.toFixed(4)}°N, {Math.abs(activeVenue.center.lng).toFixed(4)}°W · Radius {activeVenue.radiusMeters}m
          </p>
        </div>
        <div className="text-xs text-slate-500">
          {activeVenue.campusZone} · Cap. {activeVenue.capacity}
        </div>
      </div>

      <div className="relative bg-slate-50">
        <svg
          viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
          className={`w-full block ${compact ? 'h-52' : 'h-64 sm:h-72'}`}
          role="img"
          aria-label="University of Cape Coast lecture venue geofence polygon map"
        >
          {/* Subtle campus coordinate grid */}
          <defs>
            <pattern id="uccGrid" width="40" height="40" patternUnits="userSpaceOnUse">
              <path
                d="M 40 0 L 0 0 0 40"
                fill="none"
                stroke="#e2e8f0"
                strokeWidth="0.75"
              />
            </pattern>
          </defs>
          <rect width={VIEW_W} height={VIEW_H} fill="url(#uccGrid)" />

          {/* Campus arterial road (Cape Coast New Site to Old Site) */}
          <path
            d="M 110 85 Q 280 120, 385 185 T 555 305"
            fill="none"
            stroke="#cbd5e1"
            strokeWidth="5"
            strokeLinecap="round"
          />
          <path
            d="M 110 85 Q 280 120, 385 185 T 555 305"
            fill="none"
            stroke="#f8fafc"
            strokeWidth="1.5"
            strokeDasharray="6 6"
          />

          {/* Zone labels */}
          <text x="58" y="34" className="fill-slate-400 text-[10px] font-medium">
            NEW SITE ACADEMIC CORE
          </text>
          <text x="456" y="344" className="fill-slate-400 text-[10px] font-medium">
            OLD SITE · COASTAL ROAD
          </text>

          {/* Render all 7 UCC lecture hall geofence polygons */}
          {UCC_VENUES.map((venue) => {
            const isSelected = venue.id === activeVenue.id;
            const pts = venue.polygon
              .map((p) => {
                const { x, y } = project(p);
                return `${x.toFixed(1)},${y.toFixed(1)}`;
              })
              .join(' ');
            const center = project(venue.center);

            return (
              <g
                key={venue.id}
                onClick={() => onSelectVenue?.(venue.id)}
                className={onSelectVenue ? 'cursor-pointer' : undefined}
              >
                {isSelected && (
                  <circle
                    cx={center.x}
                    cy={center.y}
                    r={34}
                    fill="#0B2545"
                    fillOpacity="0.08"
                    stroke="#0B2545"
                    strokeOpacity="0.35"
                    strokeDasharray="4 3"
                    strokeWidth="1.2"
                  />
                )}
                <polygon
                  points={pts}
                  fill={isSelected ? '#0B2545' : '#ffffff'}
                  fillOpacity={isSelected ? '0.22' : '0.88'}
                  stroke={isSelected ? '#0B2545' : '#64748b'}
                  strokeWidth={isSelected ? '2.2' : '1.2'}
                />
                <circle
                  cx={center.x}
                  cy={center.y}
                  r={isSelected ? 4.5 : 3}
                  fill={isSelected ? '#C5962B' : '#475569'}
                />
                <text
                  x={center.x}
                  y={center.y - 16}
                  textAnchor="middle"
                  className={`text-[10px] font-semibold select-none ${
                    isSelected ? 'fill-[#0B2545]' : 'fill-slate-600'
                  }`}
                >
                  {venue.shortCode}
                </text>
              </g>
            );
          })}

          {/* Student GPS fix vector & marker */}
          {studentPt && studentFix && (
            <g>
              <line
                x1={activeCenter.x}
                y1={activeCenter.y}
                x2={studentPt.x}
                y2={studentPt.y}
                stroke={
                  studentFix.mockLocationSuspected
                    ? '#dc2626'
                    : studentFix.verifiedInside
                    ? '#16a34a'
                    : '#d97706'
                }
                strokeWidth="1.75"
                strokeDasharray="4 3"
              />
              <circle
                cx={studentPt.x}
                cy={studentPt.y}
                r="7"
                fill={
                  studentFix.mockLocationSuspected
                    ? '#dc2626'
                    : studentFix.verifiedInside
                    ? '#16a34a'
                    : '#d97706'
                }
                fillOpacity="0.25"
              />
              <circle
                cx={studentPt.x}
                cy={studentPt.y}
                r="4"
                fill={
                  studentFix.mockLocationSuspected
                    ? '#dc2626'
                    : studentFix.verifiedInside
                    ? '#16a34a'
                    : '#d97706'
                }
                stroke="#ffffff"
                strokeWidth="1.5"
              />
              <text
                x={Math.min(VIEW_W - 64, Math.max(48, studentPt.x))}
                y={Math.max(18, studentPt.y + 18)}
                textAnchor="middle"
                className="fill-slate-900 text-[10px] font-semibold font-mono"
              >
                {studentFix.mockLocationSuspected
                  ? 'SPOOF FLAGGED'
                  : studentPt.clamped
                  ? `YOU (${studentFix.distanceMeters}m away)`
                  : `YOU (${studentFix.distanceMeters}m)`}
              </text>
            </g>
          )}
        </svg>
      </div>
    </div>
  );
};
