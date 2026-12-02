import React, { useEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Download,
  Maximize2,
  Minimize2,
  Play,
  Plus,
  ShieldAlert,
  Square,
  UserPlus,
  Users,
} from 'lucide-react';
import {
  createCourse,
  endAttendanceSession,
  fetchSessionSecret,
  recordManualOverride,
  resolveSecurityFlag,
  rotateSessionTotpHashes,
  startAttendanceSession,
  verifyOfflineCheckinByLecturer,
} from '../lib/attendanceService';
import { exportCourseGradingCsv, exportSessionRosterCsv } from '../lib/csvExport';
import {
  computeRotatingAlphaCode,
  computeTotpCode,
  encodeQrPayload,
  getSecondsRemainingInStep,
  getTimeStep,
} from '../lib/totpCrypto';
import { UCC_VENUES } from '../lib/uccVenues';
import {
  UCC_DEPARTMENTS,
  type AttendanceSession,
  type CheckinRecord,
  type Course,
  type SecurityFlag,
  type UserProfile,
} from '../types/attendance';
import { CampusGeofenceMap } from './CampusGeofenceMap';

interface Props {
  profile: UserProfile;
  courses: Course[];
  sessions: AttendanceSession[];
  checkins: CheckinRecord[];
  securityFlags: SecurityFlag[];
}

export const LecturerDashboard: React.FC<Props> = ({
  profile,
  courses,
  sessions,
  checkins,
  securityFlags,
}) => {
  const [selectedCourseId, setSelectedCourseId] = useState<string>(courses[0]?.id || '');
  const [selectedVenueId, setSelectedVenueId] = useState<string>('CALC');
  const [totpIntervalSec, setTotpIntervalSec] = useState<10 | 15>(15);
  const [geofenceRequired, setGeofenceRequired] = useState(true);
  const [deviceLockRequired, setDeviceLockRequired] = useState(true);
  const [starting, setStarting] = useState(false);

  // Active session & dynamic TOTP state
  const activeSession = useMemo(
    () =>
      sessions.find((s) => s.status === 'active' && s.lecturerUid === profile.uid) ??
      sessions.find((s) => s.status === 'active') ??
      null,
    [sessions, profile.uid]
  );

  const [sessionSecret, setSessionSecret] = useState<string | null>(null);
  const [currentTotp, setCurrentTotp] = useState<string>('------');
  const [currentAlpha, setCurrentAlpha] = useState<string>('--- ---');
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [qrPayloadText, setQrPayloadText] = useState<string>('');
  const [secondsLeft, setSecondsLeft] = useState<number>(15);
  const [projectorFullscreen, setProjectorFullscreen] = useState(false);
  const [copiedMsg, setCopiedMsg] = useState<string | null>(null);
  const [actionFeedback, setActionFeedback] = useState<string | null>(null);

  // Manual Override modal/form state
  const [overrideIndex, setOverrideIndex] = useState('');
  const [overrideName, setOverrideName] = useState('');
  const [overrideReason, setOverrideReason] = useState('Phone battery depleted — verified UCC ID card');
  const [overrideBusy, setOverrideBusy] = useState(false);

  // Add Course modal state
  const [showNewCourse, setShowNewCourse] = useState(false);
  const [newCourseCode, setNewCourseCode] = useState('');
  const [newCourseTitle, setNewCourseTitle] = useState('');
  const [newCourseDept, setNewCourseDept] = useState<string>(UCC_DEPARTMENTS[0]);
  const [newCourseEnrolled, setNewCourseEnrolled] = useState(120);
  const [creatingCourse, setCreatingCourse] = useState(false);

  const lastPublishedStepRef = useRef<number>(-1);

  useEffect(() => {
    if (!selectedCourseId && courses.length > 0) {
      setSelectedCourseId(courses[0].id);
    }
  }, [courses, selectedCourseId]);

  // Fetch lecturer-private TOTP secret when an active session is mounted
  useEffect(() => {
    let cancelled = false;
    if (!activeSession) {
      setSessionSecret(null);
      setQrDataUrl('');
      lastPublishedStepRef.current = -1;
      return;
    }

    const loadSecret = async () => {
      try {
        const secret = await fetchSessionSecret(activeSession.id);
        if (!cancelled) {
          setSessionSecret(secret);
        }
      } catch {
        if (!cancelled) setSessionSecret(null);
      }
    };
    void loadSecret();
    return () => {
      cancelled = true;
    };
  }, [activeSession?.id]);

  // High-precision 250ms ticker driving 10s/15s cryptographic TOTP QR rotation & Firestore hash publication
  useEffect(() => {
    if (!activeSession || !sessionSecret) return;
    let mounted = true;
    const intervalSec = activeSession.totpIntervalSec;

    const tick = async () => {
      const now = Date.now();
      const rem = getSecondsRemainingInStep(intervalSec, now);
      if (mounted) setSecondsLeft(Math.ceil(rem));

      const step = getTimeStep(intervalSec, now);
      if (step !== lastPublishedStepRef.current) {
        lastPublishedStepRef.current = step;
        try {
          const [totp, alpha] = await Promise.all([
            computeTotpCode(sessionSecret, step),
            computeRotatingAlphaCode(sessionSecret, step),
          ]);
          const uri = encodeQrPayload({
            sessionId: activeSession.id,
            totpCode: totp,
            step,
            courseCode: activeSession.courseCode,
          });
          const dataUrl = await QRCode.toDataURL(uri, {
            width: 340,
            margin: 2,
            color: { dark: '#0B2545', light: '#FFFFFF' },
          });
          if (mounted) {
            setCurrentTotp(totp);
            setCurrentAlpha(alpha);
            setQrPayloadText(uri);
            setQrDataUrl(dataUrl);
          }
          // Publish updated non-reversible SHA-256 hashes to Firestore so students verify against live step only
          await rotateSessionTotpHashes({
            sessionId: activeSession.id,
            totpSecret: sessionSecret,
            intervalSec,
          });
        } catch (err) {
          console.error('TOTP rotation tick error:', err);
        }
      }
    };

    void tick();
    const timer = window.setInterval(() => {
      void tick();
    }, 250);

    return () => {
      mounted = false;
      window.clearInterval(timer);
    };
  }, [activeSession, sessionSecret]);

  const activeSessionCheckins = useMemo(() => {
    if (!activeSession) return [];
    return checkins
      .filter((c) => c.sessionId === activeSession.id)
      .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
  }, [activeSession, checkins]);

  const openFlags = useMemo(
    () => securityFlags.filter((f) => f.status === 'open'),
    [securityFlags]
  );

  const handleStartSession = async () => {
    const course = courses.find((c) => c.id === selectedCourseId);
    if (!course) return;
    setStarting(true);
    setActionFeedback(null);
    try {
      const { totpSecret } = await startAttendanceSession({
        course,
        lecturer: profile,
        venueId: selectedVenueId,
        totpIntervalSec,
        geofenceRequired,
        deviceLockRequired,
      });
      setSessionSecret(totpSecret);
      lastPublishedStepRef.current = -1;
      setActionFeedback(`Live attendance session started for ${course.code}.`);
    } catch (err) {
      setActionFeedback(err instanceof Error ? err.message : 'Unable to start session.');
    } finally {
      setStarting(false);
    }
  };

  const handleEndSession = async () => {
    if (!activeSession) return;
    setProjectorFullscreen(false);
    await endAttendanceSession(activeSession.id);
    setActionFeedback(`Session for ${activeSession.courseCode} closed and locked.`);
  };

  const handleManualOverride = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeSession) return;
    setOverrideBusy(true);
    setActionFeedback(null);
    try {
      await recordManualOverride({
        session: activeSession,
        uccIndexNumber: overrideIndex,
        studentName: overrideName,
        reason: overrideReason,
      });
      setActionFeedback(`Manual override recorded for ${overrideIndex.toUpperCase()}.`);
      setOverrideIndex('');
      setOverrideName('');
    } catch (err) {
      setActionFeedback(err instanceof Error ? err.message : 'Manual override failed.');
    } finally {
      setOverrideBusy(false);
    }
  };

  const handleVerifyOffline = async (checkin: CheckinRecord) => {
    const sess = sessions.find((s) => s.id === checkin.sessionId);
    if (!sess) return;
    const res = await verifyOfflineCheckinByLecturer({ checkin, session: sess });
    setActionFeedback(res.message);
  };

  const handleCreateCourse = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreatingCourse(true);
    setActionFeedback(null);
    try {
      const id = await createCourse({
        code: newCourseCode,
        title: newCourseTitle,
        department: newCourseDept,
        semester: '2026/2027 Sem 1',
        minAttendancePct: 75,
        enrolledCount: newCourseEnrolled,
        lecturerUid: profile.uid,
        lecturerName: profile.displayName,
      });
      setSelectedCourseId(id);
      setNewCourseCode('');
      setNewCourseTitle('');
      setShowNewCourse(false);
      setActionFeedback('Course added to UCC registry.');
    } catch (err) {
      setActionFeedback(err instanceof Error ? err.message : 'Unable to add course.');
    } finally {
      setCreatingCourse(false);
    }
  };

  const copyToClipboard = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedMsg(`${label} copied`);
      window.setTimeout(() => setCopiedMsg(null), 2000);
    } catch {
      setCopiedMsg('Copy unavailable');
    }
  };

  const progressRatio = activeSession
    ? Math.max(0, Math.min(1, secondsLeft / activeSession.totpIntervalSec))
    : 0;
  const ringCircumference = 2 * Math.PI * 20;

  return (
    <div className="space-y-6">
      {actionFeedback && (
        <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs font-medium text-slate-800 flex items-center justify-between gap-3">
          <span>{actionFeedback}</span>
          <button
            onClick={() => setActionFeedback(null)}
            className="text-slate-400 hover:text-slate-700 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Fullscreen Lecture Hall Projector Overlay */}
      {projectorFullscreen && activeSession && (
        <div className="fixed inset-0 z-50 bg-[#0B2545] text-white flex flex-col justify-between p-6 sm:p-10">
          <div className="flex items-center justify-between gap-4">
            <div>
              <p className="text-sm text-[#E5C168] font-medium">
                {activeSession.courseCode} · {activeSession.venueName}
              </p>
              <h2 className="font-display text-2xl sm:text-3xl font-bold text-white mt-0.5">
                {activeSession.courseTitle}
              </h2>
            </div>
            <button
              onClick={() => setProjectorFullscreen(false)}
              className="inline-flex items-center gap-2 rounded-lg border border-white/25 px-4 py-2 text-sm font-medium text-white hover:bg-white/10 cursor-pointer"
            >
              <Minimize2 className="w-4 h-4" />
              Exit Projector View
            </button>
          </div>

          <div className="my-auto flex flex-col lg:flex-row items-center justify-center gap-10 lg:gap-16">
            <div className="bg-white p-5 rounded-3xl shadow-2xl">
              {qrDataUrl && (
                <img
                  src={qrDataUrl}
                  alt="Live rotating TOTP QR code"
                  className="w-72 h-72 sm:w-96 sm:h-96 block"
                />
              )}
            </div>

            <div className="space-y-6 text-center lg:text-left max-w-md">
              <div>
                <p className="text-xs text-slate-300 font-medium">
                  Poor Hall Signal? Enter Rotating Code
                </p>
                <div className="font-mono text-5xl sm:text-6xl font-bold tracking-wider text-[#E5C168] mt-1 tabular-nums">
                  {currentAlpha}
                </div>
              </div>

              <div className="flex items-center justify-center lg:justify-start gap-6 pt-2">
                <div>
                  <p className="text-xs text-slate-300">Token Refreshes In</p>
                  <p className="font-mono text-3xl font-bold tabular-nums">{secondsLeft}s</p>
                </div>
                <div className="h-10 w-px bg-white/20" />
                <div>
                  <p className="text-xs text-slate-300">Verified Headcount</p>
                  <p className="font-mono text-3xl font-bold tabular-nums">
                    {activeSessionCheckins.length}
                  </p>
                </div>
              </div>

              <p className="text-xs text-slate-300 leading-relaxed">
                Tokens expire automatically every {activeSession.totpIntervalSec} seconds.
                Forwarded photos and off-campus GPS coordinates are rejected automatically.
              </p>
            </div>
          </div>

          <div className="flex items-center justify-between text-xs text-slate-300 border-t border-white/15 pt-4">
            <span>MyAttendance · Dynamic TOTP Verification</span>
            <span className="font-mono">TOTP Step #{activeSession.currentStep}</span>
          </div>
        </div>
      )}

      {/* Top Row: Active Session OR One-Click Session Launcher */}
      {activeSession ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left: Dynamic TOTP QR & Offline Alphanumeric Broadcaster */}
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-6 space-y-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-medium text-emerald-700">
                  Active Session · {activeSession.venueName}
                </p>
                <h2 className="font-display text-xl font-bold text-slate-900 mt-0.5">
                  {activeSession.courseCode} — {activeSession.courseTitle}
                </h2>
              </div>
              <button
                onClick={() => setProjectorFullscreen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap shrink-0"
              >
                <Maximize2 className="w-3.5 h-3.5" />
                Projector
              </button>
            </div>

            <div className="flex flex-col items-center justify-center rounded-xl bg-slate-50 border border-slate-200 p-5">
              {qrDataUrl ? (
                <img
                  src={qrDataUrl}
                  alt="Dynamic TOTP attendance QR code"
                  className="w-56 h-56 rounded-lg bg-white p-2 border border-slate-100"
                />
              ) : (
                <div className="w-56 h-56 flex items-center justify-center text-xs text-slate-500">
                  Initializing cryptographic TOTP token...
                </div>
              )}

              <div className="mt-4 w-full flex items-center justify-between border-t border-slate-200 pt-4">
                <div>
                  <span className="block text-[11px] text-slate-500">
                    Offline Rotating Code
                  </span>
                  <span className="font-mono text-2xl font-bold tracking-wider text-[#0B2545] tabular-nums">
                    {currentAlpha}
                  </span>
                </div>

                <div className="flex items-center gap-2.5">
                  <svg className="w-12 h-12 -rotate-90" viewBox="0 0 48 48">
                    <circle
                      cx="24"
                      cy="24"
                      r="20"
                      fill="none"
                      stroke="#e2e8f0"
                      strokeWidth="4"
                    />
                    <circle
                      cx="24"
                      cy="24"
                      r="20"
                      fill="none"
                      stroke={secondsLeft <= 4 ? '#d97706' : '#0B2545'}
                      strokeWidth="4"
                      strokeDasharray={ringCircumference}
                      strokeDashoffset={ringCircumference * (1 - progressRatio)}
                      strokeLinecap="round"
                    />
                  </svg>
                  <div className="text-right">
                    <span className="block font-mono text-lg font-bold text-slate-900 tabular-nums">
                      {secondsLeft}s
                    </span>
                    <span className="block text-[11px] text-slate-500">
                      {activeSession.totpIntervalSec}s window
                    </span>
                  </div>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 font-mono">
              <span>TOTP: {currentTotp}</span>
              <span>
                {activeSession.geofenceRequired ? 'Geofence ON' : 'Geofence OFF'} ·{' '}
                {activeSession.deviceLockRequired ? 'Device Lock ON' : 'Device Lock OFF'}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => void copyToClipboard(qrPayloadText, 'QR payload URI')}
                className="flex-1 min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
              >
                <Copy className="w-3.5 h-3.5" />
                {copiedMsg || 'Copy QR URI'}
              </button>
              <button
                type="button"
                onClick={() => void handleEndSession()}
                className="min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-lg bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700 cursor-pointer whitespace-nowrap"
              >
                <Square className="w-3.5 h-3.5" />
                End Session
              </button>
            </div>
          </div>

          {/* Right: Live Headcount Ticker, Roster, & Manual Override */}
          <div className="lg:col-span-7 space-y-6">
            {/* Live Metric Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
              <div className="bg-white border border-slate-200 rounded-xl p-4">
                <p className="text-xs text-slate-500">Live Headcount</p>
                <p className="font-mono text-2xl font-bold text-[#0B2545] mt-1 tabular-nums">
                  {activeSessionCheckins.length}
                </p>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-4">
                <p className="text-xs text-slate-500">QR / Rotating</p>
                <p className="font-mono text-2xl font-bold text-slate-900 mt-1 tabular-nums">
                  {
                    activeSessionCheckins.filter(
                      (c) => c.checkInMethod === 'qr_totp' || c.checkInMethod === 'alphanumeric'
                    ).length
                  }
                </p>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-4">
                <p className="text-xs text-slate-500">Offline Synced</p>
                <p className="font-mono text-2xl font-bold text-amber-700 mt-1 tabular-nums">
                  {activeSessionCheckins.filter((c) => c.checkInMethod === 'offline_cached').length}
                </p>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-4">
                <p className="text-xs text-slate-500">Manual Overrides</p>
                <p className="font-mono text-2xl font-bold text-slate-900 mt-1 tabular-nums">
                  {
                    activeSessionCheckins.filter((c) => c.checkInMethod === 'manual_override')
                      .length
                  }
                </p>
              </div>
            </div>

            {/* Live Attendance Table */}
            <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 border-b border-slate-100">
                <div className="flex items-center gap-2">
                  <Users className="w-4 h-4 text-[#0B2545]" />
                  <h3 className="text-sm font-semibold text-slate-900">
                    Live Verified Roster ({activeSessionCheckins.length})
                  </h3>
                </div>
                <button
                  onClick={() =>
                    exportSessionRosterCsv(
                      activeSession.courseCode,
                      activeSession.venueName,
                      activeSession.id,
                      activeSessionCheckins
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  Export Session CSV
                </button>
              </div>

              {activeSessionCheckins.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-500">
                  Waiting for students to scan the TOTP QR code or enter{' '}
                  <code className="font-mono font-semibold text-slate-800">{currentAlpha}</code>.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-100 text-[11px] font-semibold text-slate-500 bg-slate-50/70">
                        <th className="py-2.5 px-4">UCC Index</th>
                        <th className="py-2.5 px-4">Student</th>
                        <th className="py-2.5 px-4">Method &amp; Status</th>
                        <th className="py-2.5 px-4 text-right">Distance</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-xs">
                      {activeSessionCheckins.map((c) => (
                        <tr key={c.id} className="hover:bg-slate-50/70">
                          <td className="py-3 px-4 font-mono font-medium text-slate-900 whitespace-nowrap">
                            {c.uccIndexNumber}
                          </td>
                          <td className="py-3 px-4 text-slate-700">
                            <div className="font-medium text-slate-900">{c.studentName}</div>
                            {c.overrideReason && (
                              <div className="text-[11px] text-slate-500">{c.overrideReason}</div>
                            )}
                          </td>
                          <td className="py-3 px-4">
                            <div className="text-slate-700">
                              {c.checkInMethod.replace('_', ' ')} ·{' '}
                              <span
                                className={
                                  c.verifiedStatus === 'pending_offline_verify'
                                    ? 'text-amber-700 font-semibold'
                                    : 'text-emerald-700 font-semibold'
                                }
                              >
                                {c.verifiedStatus === 'pending_offline_verify'
                                  ? 'Pending Offline Proof'
                                  : c.verifiedStatus === 'manual'
                                  ? 'Manual Override'
                                  : 'Verified'}
                              </span>
                            </div>
                            {c.verifiedStatus === 'pending_offline_verify' && (
                              <button
                                onClick={() => void handleVerifyOffline(c)}
                                className="mt-1 text-[11px] font-semibold text-[#0B2545] underline cursor-pointer"
                              >
                                Verify Historical TOTP ({c.offlineCodeEntered})
                              </button>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                            {c.checkInMethod === 'manual_override' ? '—' : `${c.distanceMeters}m`}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Manual Override Form (Phone battery died) */}
            <form
              onSubmit={(e) => void handleManualOverride(e)}
              className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3"
            >
              <div className="flex items-center gap-2">
                <UserPlus className="w-4 h-4 text-[#0B2545]" />
                <h3 className="text-sm font-semibold text-slate-900">
                  Manual Override (Depleted Phone Battery / ID Card Check)
                </h3>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <input
                  type="text"
                  required
                  value={overrideIndex}
                  onChange={(e) => setOverrideIndex(e.target.value.toUpperCase())}
                  placeholder="PS/CSC/22/0042"
                  className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0B2545]"
                />
                <input
                  type="text"
                  required
                  value={overrideName}
                  onChange={(e) => setOverrideName(e.target.value)}
                  placeholder="Student Full Name"
                  className="rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0B2545]"
                />
                <input
                  type="text"
                  required
                  value={overrideReason}
                  onChange={(e) => setOverrideReason(e.target.value)}
                  placeholder="Override Reason"
                  className="rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0B2545]"
                />
              </div>
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={overrideBusy}
                  className="min-h-[40px] rounded-lg bg-[#0B2545] px-4 py-2 text-xs font-semibold text-white hover:bg-[#133866] cursor-pointer disabled:opacity-60"
                >
                  {overrideBusy ? 'Recording...' : 'Record Manual Attendance'}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : (
        /* One-Click Session Start Console */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-6 bg-white border border-slate-200 rounded-2xl p-6 space-y-5">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-xl font-bold text-slate-900">
                  Start Attendance Session
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Generates a dynamic TOTP QR stream and activates the UCC lecture venue geofence.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowNewCourse((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                New Course
              </button>
            </div>

            {showNewCourse && (
              <form
                onSubmit={(e) => void handleCreateCourse(e)}
                className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-3"
              >
                <p className="text-xs font-semibold text-slate-800">Register New UCC Course</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <input
                    type="text"
                    required
                    value={newCourseCode}
                    onChange={(e) => setNewCourseCode(e.target.value.toUpperCase())}
                    placeholder="CSC 312"
                    className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono"
                  />
                  <input
                    type="number"
                    min={1}
                    max={5000}
                    value={newCourseEnrolled}
                    onChange={(e) => setNewCourseEnrolled(Number(e.target.value))}
                    placeholder="Enrolled Students"
                    className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono"
                  />
                </div>
                <input
                  type="text"
                  required
                  value={newCourseTitle}
                  onChange={(e) => setNewCourseTitle(e.target.value)}
                  placeholder="Course Title (e.g. Computer Networks)"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                />
                <div className="flex items-center justify-between gap-2">
                  <select
                    value={newCourseDept}
                    onChange={(e) => setNewCourseDept(e.target.value)}
                    className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                  >
                    {UCC_DEPARTMENTS.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                  <button
                    type="submit"
                    disabled={creatingCourse}
                    className="rounded-lg bg-[#0B2545] px-4 py-2 text-xs font-semibold text-white cursor-pointer"
                  >
                    {creatingCourse ? 'Saving...' : 'Save Course'}
                  </button>
                </div>
              </form>
            )}

            <div className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Select Course
                </label>
                <select
                  value={selectedCourseId}
                  onChange={(e) => setSelectedCourseId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0B2545]"
                >
                  {courses.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.code} — {c.title} ({c.enrolledCount} enrolled)
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  UCC Lecture Venue (Geofence Polygon)
                </label>
                <select
                  value={selectedVenueId}
                  onChange={(e) => setSelectedVenueId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0B2545]"
                >
                  {UCC_VENUES.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name} — {v.campusZone} ({v.radiusMeters}m radius)
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    TOTP QR Rotation Window
                  </label>
                  <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
                    {([10, 15] as const).map((sec) => (
                      <button
                        key={sec}
                        type="button"
                        onClick={() => setTotpIntervalSec(sec)}
                        className={`py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                          totpIntervalSec === sec
                            ? 'bg-white text-[#0B2545] shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Every {sec}s
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-2 pt-1">
                  <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={geofenceRequired}
                      onChange={(e) => setGeofenceRequired(e.target.checked)}
                      className="rounded border-slate-300 text-[#0B2545]"
                    />
                    Enforce campus hall geofence &amp; mock-GPS block
                  </label>
                  <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={deviceLockRequired}
                      onChange={(e) => setDeviceLockRequired(e.target.checked)}
                      className="rounded border-slate-300 text-[#0B2545]"
                    />
                    Enforce hardware device binding lock
                  </label>
                </div>
              </div>

              <button
                type="button"
                onClick={() => void handleStartSession()}
                disabled={starting || courses.length === 0}
                className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl bg-[#0B2545] px-5 py-3 text-sm font-semibold text-white hover:bg-[#133866] transition-colors cursor-pointer disabled:opacity-50"
              >
                <Play className="w-4 h-4 text-[#E5C168]" />
                {starting ? 'Starting Cryptographic Session...' : 'Start Live Attendance Session'}
              </button>
            </div>
          </div>

          <div className="lg:col-span-6">
            <CampusGeofenceMap
              selectedVenueId={selectedVenueId}
              onSelectVenue={setSelectedVenueId}
            />
          </div>
        </div>
      )}

      {/* Semester Grading Exports & Course Summary */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Courses &amp; End-of-Semester Grading Export
              </h3>
              <p className="text-xs text-slate-500">
                One-click Excel-compatible CSV formatted for UCC 75% exam eligibility grading.
              </p>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-100 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                  <th className="py-2.5 px-4">Course</th>
                  <th className="py-2.5 px-4 text-right">Sessions</th>
                  <th className="py-2.5 px-4 text-right">Recorded</th>
                  <th className="py-2.5 px-4 text-right">Export</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {courses.map((course) => {
                  const courseCheckins = checkins.filter((c) => c.courseId === course.id);
                  return (
                    <tr key={course.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900">
                          {course.code} · {course.title}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {course.semester} · Min {course.minAttendancePct}%
                        </div>
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                        {course.totalSessions}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                        {courseCheckins.length}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          onClick={() => exportCourseGradingCsv(course, checkins)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-[#0B2545] hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                        >
                          <Download className="w-3.5 h-3.5" />
                          Grading CSV
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Open Anti-Spoof Flags */}
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-red-600" />
              <h3 className="text-sm font-semibold text-slate-900">
                Anti-Spoof Security Alerts ({openFlags.length})
              </h3>
            </div>
          </div>

          {openFlags.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500 flex flex-col items-center gap-2">
              <CheckCircle2 className="w-5 h-5 text-emerald-600" />
              <span>No unresolved spoof, geofence, or device collision flags.</span>
            </div>
          ) : (
            <div className="divide-y divide-slate-100 max-h-80 overflow-y-auto">
              {openFlags.map((flag) => (
                <div key={flag.id} className="p-4 space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-red-700 flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                      {flag.flagType.replace('_', ' ')} · {flag.courseCode}
                    </span>
                    <button
                      onClick={() => void resolveSecurityFlag(flag.id)}
                      className="text-[11px] font-semibold text-slate-600 hover:text-slate-900 underline cursor-pointer"
                    >
                      Mark Resolved
                    </button>
                  </div>
                  <p className="text-slate-700 leading-relaxed">{flag.details}</p>
                  <p className="text-[11px] font-mono text-slate-500">
                    Primary: {flag.primaryUccId}
                    {flag.secondaryUccId ? ` · Flagged Buddy: ${flag.secondaryUccId}` : ''} ·{' '}
                    {flag.deviceId}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
