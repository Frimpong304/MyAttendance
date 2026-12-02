import type { CheckinRecord, Course } from '../types/attendance';

function escapeCsvCell(value: string | number | boolean): string {
  const str = String(value ?? '');
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Exports a UCC end-of-semester grading sheet (.csv with UTF-8 BOM for direct Microsoft Excel compatibility).
 * Aggregates each student's sessions attended against the course's total sessions and 75% threshold.
 */
export function exportCourseGradingCsv(course: Course, checkins: CheckinRecord[]): void {
  const byStudent = new Map<
    string,
    {
      indexNumber: string;
      name: string;
      attended: number;
      manualOverrides: number;
      offlineVerified: number;
      lastCheckin: string;
    }
  >();

  for (const c of checkins) {
    if (c.courseId !== course.id) continue;
    const key = c.uccIndexNumber;
    const prev = byStudent.get(key) ?? {
      indexNumber: c.uccIndexNumber,
      name: c.studentName,
      attended: 0,
      manualOverrides: 0,
      offlineVerified: 0,
      lastCheckin: '',
    };
    prev.attended += 1;
    if (c.checkInMethod === 'manual_override') prev.manualOverrides += 1;
    if (c.checkInMethod === 'offline_cached') prev.offlineVerified += 1;
    const ts = c.createdAt?.toDate ? c.createdAt.toDate().toISOString() : '';
    if (ts > prev.lastCheckin) prev.lastCheckin = ts;
    byStudent.set(key, prev);
  }

  const totalSessions = Math.max(course.totalSessions, 1);
  const headers = [
    'UCC Index Number',
    'Student Full Name',
    'Course Code',
    'Course Title',
    'Semester',
    'Sessions Attended',
    'Total Sessions Held',
    'Attendance (%)',
    `Exam Eligibility (>= ${course.minAttendancePct}%)`,
    'Manual Overrides',
    'Offline Synced',
    'Last Verified Timestamp',
  ];

  const rows = Array.from(byStudent.values())
    .sort((a, b) => a.indexNumber.localeCompare(b.indexNumber))
    .map((s) => {
      const pct = Math.min(100, Math.round((s.attended / totalSessions) * 1000) / 10);
      const eligible = pct >= course.minAttendancePct ? 'ELIGIBLE' : 'AT RISK (< THRESHOLD)';
      return [
        s.indexNumber,
        s.name,
        course.code,
        course.title,
        course.semester,
        s.attended,
        totalSessions,
        `${pct.toFixed(1)}%`,
        eligible,
        s.manualOverrides,
        s.offlineVerified,
        s.lastCheckin,
      ];
    });

  const csvLines = [headers, ...rows].map((row) => row.map(escapeCsvCell).join(','));
  const bom = '\uFEFF';
  const blob = new Blob([bom + csvLines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  const safeCode = course.code.replace(/\s+/g, '_');
  const dateStamp = new Date().toISOString().slice(0, 10);
  link.href = url;
  link.setAttribute('download', `UCC_${safeCode}_Attendance_Grading_${dateStamp}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

/** Exports a single live lecture session roster as an Excel-ready CSV file */
export function exportSessionRosterCsv(
  courseCode: string,
  venueName: string,
  sessionId: string,
  checkins: CheckinRecord[]
): void {
  const headers = [
    'UCC Index Number',
    'Student Name',
    'Course Code',
    'Venue',
    'Check-In Method',
    'Verification Status',
    'Distance to Hall (m)',
    'Within Geofence',
    'Device ID',
    'Override Reason',
    'Timestamp',
  ];

  const rows = checkins
    .slice()
    .sort((a, b) => a.uccIndexNumber.localeCompare(b.uccIndexNumber))
    .map((c) => [
      c.uccIndexNumber,
      c.studentName,
      courseCode,
      venueName,
      c.checkInMethod,
      c.verifiedStatus,
      c.distanceMeters,
      c.withinGeofence ? 'YES' : 'NO',
      c.deviceId,
      c.overrideReason || '-',
      c.createdAt?.toDate ? c.createdAt.toDate().toISOString() : '',
    ]);

  const csvLines = [headers, ...rows].map((row) => row.map(escapeCsvCell).join(','));
  const blob = new Blob(['\uFEFF' + csvLines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute(
    'download',
    `UCC_${courseCode.replace(/\s+/g, '_')}_Session_${sessionId.slice(-6)}.csv`
  );
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
