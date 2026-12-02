import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  CloudUpload,
  Fingerprint,
  KeyRound,
  LocateFixed,
  MapPin,
  ShieldAlert,
  Smartphone,
  WifiOff,
} from 'lucide-react';
import {
  submitDeviceChangeRequest,
  submitStudentCheckin,
  syncOfflineQueuedCheckin,
} from '../lib/attendanceService';
import {
  enqueueOfflineCheckin,
  loadOfflineQueue,
  removeOfflineCheckin,
} from '../lib/deviceFingerprint';
import { parseQrPayload, signOfflineCheckin } from '../lib/totpCrypto';
import {
  buildCampusTestFix,
  evaluateGeofence,
  getVenueById,
  requestBrowserLocation,
  type GeofenceCheckResult,
} from '../lib/uccVenues';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import type {
  AttendanceSession,
  CheckinRecord,
  Course,
  DeviceChangeRequest,
  OfflineQueuedCheckin,
  UserProfile,
} from '../types/attendance';
import { CampusGeofenceMap } from './CampusGeofenceMap';
import { QrScannerModal } from './QrScannerModal';

interface Props {
  profile: UserProfile;
  currentDeviceId: string;
  currentDeviceLabel: string;
  courses: Course[];
  activeSessions: AttendanceSession[];
  myCheckins: CheckinRecord[];
  myDeviceRequests: DeviceChangeRequest[];
  simulatedOffline: boolean;
  onToggleSimulatedOffline: (val: boolean) => void;
  onOfflineQueueCountChange: (count: number) => void;
}

export const StudentDashboard: React.FC<Props> = ({
  profile,
  currentDeviceId,
  currentDeviceLabel,
  courses,
  activeSessions,
  myCheckins,
  myDeviceRequests,
  simulatedOffline,
  onToggleSimulatedOffline,
  onOfflineQueueCountChange,
}) => {
  const isBrowserOnline = useOnlineStatus();
  const isOffline = !isBrowserOnline || simulatedOffline;

  const [selectedSessionId, setSelectedSessionId] = useState<string>(activeSessions[0]?.id || '');
  const selectedSession = useMemo(
    () => activeSessions.find((s) => s.id === selectedSessionId) ?? activeSessions[0] ?? null,
    [activeSessions, selectedSessionId]
  );

  const selectedVenue = useMemo(
    () => getVenueById(selectedSession?.venueId || 'CALC'),
    [selectedSession?.venueId]
  );

  // Geolocation state
  const [geofenceFix, setGeofenceFix] = useState<GeofenceCheckResult | null>(null);
  const [gpsLoading, setGpsLoading] = useState(false);
  const [gpsError, setGpsError] = useState<string | null>(null);

  // Check-in controls
  const [scannerOpen, setScannerOpen] = useState(false);
  const [rotatingCode, setRotatingCode] = useState('');
  const [simulateBuddyCollision, setSimulateBuddyCollision] = useState(false);
  const [checkingIn, setCheckingIn] = useState(false);
  const [feedback, setFeedback] = useState<{
    tone: 'success' | 'error' | 'warning';
    title: string;
    detail: string;
  } | null>(null);

  // Offline Queue
  const [offlineQueue, setOfflineQueue] = useState<OfflineQueuedCheckin[]>(() => loadOfflineQueue());
  const [syncingOffline, setSyncingOffline] = useState(false);

  // Device change request form
  const [showDeviceChangeForm, setShowDeviceChangeForm] = useState(false);
  const [deviceChangeReason, setDeviceChangeReason] = useState('');
  const [submittingDeviceReq, setSubmittingDeviceReq] = useState(false);

  useEffect(() => {
    onOfflineQueueCountChange(offlineQueue.length);
  }, [offlineQueue.length, onOfflineQueueCountChange]);

  useEffect(() => {
    if (!selectedSessionId && activeSessions.length > 0) {
      setSelectedSessionId(activeSessions[0].id);
    }
  }, [activeSessions, selectedSessionId]);

  // Default to a fresh inside-hall campus verification fix when venue switches if no live fix set
  useEffect(() => {
    setGeofenceFix((prev) => {
      if (!prev || prev.source === 'test_inside') {
        return buildCampusTestFix(selectedVenue, 'test_inside');
      }
      if (prev.source === 'test_outside') {
        return buildCampusTestFix(selectedVenue, 'test_outside');
      }
      if (prev.source === 'test_spoofed') {
        return buildCampusTestFix(selectedVenue, 'test_spoofed');
      }
      return evaluateGeofence(selectedVenue, prev.coords, prev.accuracyMeters, {
        source: 'live_gps',
      });
    });
  }, [selectedVenue]);

  const handleAcquireLiveGps = async () => {
    setGpsLoading(true);
    setGpsError(null);
    try {
      const pos = await requestBrowserLocation();
      const result = evaluateGeofence(
        selectedVenue,
        { lat: pos.coords.latitude, lng: pos.coords.longitude },
        pos.coords.accuracy,
        { source: 'live_gps', altitude: pos.coords.altitude, timestamp: pos.timestamp }
      );
      setGeofenceFix(result);
    } catch (err) {
      setGpsError(
        err instanceof Error
          ? err.message
          : 'Location permission denied. You can test UCC geofence presets below.'
      );
    } finally {
      setGpsLoading(false);
    }
  };

  const handleSyncOfflineQueue = useCallback(async () => {
    const queue = loadOfflineQueue();
    if (queue.length === 0 || isOffline) return;
    setSyncingOffline(true);
    let syncedCount = 0;
    try {
      for (const item of queue) {
        const ok = await syncOfflineQueuedCheckin(item);
        if (ok) {
          removeOfflineCheckin(item.localId);
          syncedCount += 1;
        }
      }
      setOfflineQueue(loadOfflineQueue());
      if (syncedCount > 0) {
        setFeedback({
          tone: 'success',
          title: `Synced ${syncedCount} offline check-in${syncedCount > 1 ? 's' : ''}`,
          detail:
            'Your cryptographically signed timestamp receipt has been uploaded for lecturer verification.',
        });
      }
    } catch (err) {
      setFeedback({
        tone: 'error',
        title: 'Offline sync error',
        detail: err instanceof Error ? err.message : 'Unable to sync cached check-ins right now.',
      });
    } finally {
      setSyncingOffline(false);
    }
  }, [isOffline]);

  // Auto-sync offline queue when connectivity returns
  useEffect(() => {
    if (!isOffline && offlineQueue.length > 0 && !syncingOffline) {
      void handleSyncOfflineQueue();
    }
  }, [isOffline, offlineQueue.length, syncingOffline, handleSyncOfflineQueue]);

  const executeCheckin = async (
    targetSession: AttendanceSession,
    method: 'qr_totp' | 'alphanumeric',
    token: string
  ) => {
    const fix = geofenceFix ?? buildCampusTestFix(getVenueById(targetSession.venueId), 'test_inside');
    setCheckingIn(true);
    setFeedback(null);

    try {
      // Offline-Resilient Fallback: cache cryptographically signed receipt locally
      if (isOffline) {
        if (fix.mockLocationSuspected) {
          setFeedback({
            tone: 'error',
            title: 'Mock GPS Rejected (Offline Guard)',
            detail: fix.mockReasons[0] || 'Disable mock location providers.',
          });
          return;
        }
        if (targetSession.geofenceRequired && !fix.verifiedInside) {
          setFeedback({
            tone: 'error',
            title: 'Outside Hall Boundary',
            detail: `You are ${fix.distanceMeters}m from ${targetSession.venueName}. Move inside the hall before caching offline attendance.`,
          });
          return;
        }
        const signedAtMs = Date.now();
        const sig = await signOfflineCheckin({
          sessionId: targetSession.id,
          studentUid: profile.uid,
          uccIndexNumber: profile.uccId,
          deviceId: currentDeviceId,
          codeEntered: token,
          signedAtMs,
        });
        const nextQueue = enqueueOfflineCheckin({
          localId: `off_${Date.now()}`,
          sessionId: targetSession.id,
          courseId: targetSession.courseId,
          courseCode: targetSession.courseCode,
          lecturerUid: targetSession.lecturerUid,
          venueId: targetSession.venueId,
          venueName: targetSession.venueName,
          studentUid: profile.uid,
          studentName: profile.displayName,
          uccIndexNumber: profile.uccId,
          deviceId: currentDeviceId,
          codeEntered: token.trim().toUpperCase(),
          signedAtMs,
          distanceMeters: fix.distanceMeters,
          withinGeofence: fix.verifiedInside,
          mockLocationSuspected: false,
          signature: sig,
        });
        setOfflineQueue(nextQueue);
        setRotatingCode('');
        setFeedback({
          tone: 'warning',
          title: 'Cached Offline with Cryptographic Signature',
          detail: `Signed at ${new Date(signedAtMs).toLocaleTimeString()} (Digest ${sig.slice(0, 12)}...). Will auto-sync when signal returns.`,
        });
        return;
      }

      const outcome = await submitStudentCheckin({
        session: targetSession,
        student: profile,
        currentDeviceId,
        method,
        tokenEntered: token,
        geofence: fix,
        simulateBuddyDeviceOwnerUccId: simulateBuddyCollision ? 'PS/CSC/22/0088' : undefined,
      });

      if (outcome.ok) {
        setRotatingCode('');
        setFeedback({
          tone: 'success',
          title: `Checked in to ${targetSession.courseCode}`,
          detail: outcome.message,
        });
      } else {
        setFeedback({
          tone: 'error',
          title: outcome.code.replace(/_/g, ' '),
          detail: outcome.message,
        });
      }
    } catch (err) {
      setFeedback({
        tone: 'error',
        title: 'Check-In Failed',
        detail: err instanceof Error ? err.message : 'Unable to submit attendance.',
      });
    } finally {
      setCheckingIn(false);
    }
  };

  const handleQrScanned = (rawText: string) => {
    setScannerOpen(false);
    const parsed = parseQrPayload(rawText);
    if (!parsed) {
      setFeedback({
        tone: 'error',
        title: 'Invalid QR Format',
        detail: 'Scan an official MyAttendance dynamic QR code displayed on the lecturer screen.',
      });
      return;
    }
    const matchedSession =
      activeSessions.find((s) => s.id === parsed.sessionId) ?? selectedSession;
    if (!matchedSession) {
      setFeedback({
        tone: 'error',
        title: 'Session Not Active',
        detail: 'The scanned session is no longer active.',
      });
      return;
    }
    setSelectedSessionId(matchedSession.id);
    void executeCheckin(matchedSession, 'qr_totp', parsed.totpCode);
  };

  const handleAlphaSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSession || !rotatingCode.trim()) return;
    void executeCheckin(selectedSession, 'alphanumeric', rotatingCode);
  };

  const handleDeviceChangeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (deviceChangeReason.trim().length < 8) return;
    setSubmittingDeviceReq(true);
    try {
      await submitDeviceChangeRequest({
        student: profile,
        newDeviceId: currentDeviceId,
        newDeviceLabel: currentDeviceLabel,
        reason: deviceChangeReason,
      });
      setDeviceChangeReason('');
      setShowDeviceChangeForm(false);
      setFeedback({
        tone: 'success',
        title: 'Device Change Request Submitted',
        detail: 'Your department administrator can now approve this phone replacement in the queue.',
      });
    } catch (err) {
      setFeedback({
        tone: 'error',
        title: 'Request Failed',
        detail: err instanceof Error ? err.message : 'Could not submit device change request.',
      });
    } finally {
      setSubmittingDeviceReq(false);
    }
  };

  // Compute semester attendance percentage per course + automated 75% warnings
  const courseStats = useMemo(() => {
    return courses.map((course) => {
      const attended = myCheckins.filter((c) => c.courseId === course.id).length;
      const held = Math.max(course.totalSessions, attended, 1);
      const pct = Math.min(100, Math.round((attended / held) * 100));
      const status: 'healthy' | 'warning' | 'critical' =
        pct < course.minAttendancePct
          ? 'critical'
          : pct < course.minAttendancePct + 8
          ? 'warning'
          : 'healthy';
      return { course, attended, held, pct, status };
    });
  }, [courses, myCheckins]);

  const atRiskCourses = courseStats.filter((c) => c.status !== 'healthy');
  const deviceMatched = profile.boundDeviceId === currentDeviceId;

  return (
    <div className="space-y-6">
      {/* Automated Attendance Threshold Warning Banner */}
      {atRiskCourses.length > 0 && (
        <div
          role="alert"
          className="rounded-2xl border border-amber-300 bg-amber-50 px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
            <div>
              <h3 className="text-sm font-semibold text-amber-950">
                UCC Minimum Attendance Threshold Warning (75% Required for Exams)
              </h3>
              <p className="text-xs text-amber-900 mt-0.5">
                {atRiskCourses.map((c) => `${c.course.code} (${c.pct}%)`).join(' · ')} — Attend
                upcoming lectures to protect examination eligibility.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Check-In Result Feedback */}
      {feedback && (
        <div
          className={`rounded-2xl border px-5 py-4 flex items-start justify-between gap-3 ${
            feedback.tone === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-950'
              : feedback.tone === 'warning'
              ? 'border-amber-200 bg-amber-50 text-amber-950'
              : 'border-red-200 bg-red-50 text-red-950'
          }`}
        >
          <div className="flex items-start gap-3">
            {feedback.tone === 'success' ? (
              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
            ) : (
              <ShieldAlert
                className={`w-5 h-5 shrink-0 mt-0.5 ${
                  feedback.tone === 'warning' ? 'text-amber-600' : 'text-red-600'
                }`}
              />
            )}
            <div>
              <p className="text-sm font-semibold">{feedback.title}</p>
              <p className="text-xs mt-0.5 opacity-90">{feedback.detail}</p>
            </div>
          </div>
          <button
            onClick={() => setFeedback(null)}
            className="text-xs font-semibold opacity-70 hover:opacity-100 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Main Check-In Console + Campus Polygon Geofence Map */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-6 bg-white border border-slate-200 rounded-2xl p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-xl font-bold text-slate-900">
                Lecture Check-In
              </h2>
              <p className="text-xs text-slate-500 font-mono">
                {profile.uccId} · Bound Device: {profile.boundDeviceId}
              </p>
            </div>

            <button
              type="button"
              onClick={() => onToggleSimulatedOffline(!simulatedOffline)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors cursor-pointer min-h-[40px] whitespace-nowrap ${
                isOffline
                  ? 'border-amber-300 bg-amber-50 text-amber-900'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <WifiOff className="w-3.5 h-3.5" />
              {isOffline ? 'Poor Signal Mode ON' : 'Simulate Offline Hall'}
            </button>
          </div>

          {/* Active Session Selector */}
          {activeSessions.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-5 text-center space-y-1.5">
              <p className="text-sm font-semibold text-slate-800">No active lecture sessions right now</p>
              <p className="text-xs text-slate-500">
                When your lecturer starts an attendance session in CALC, LT, Science, or G-Block,
                it will appear here automatically.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Active Lecture Session
                </label>
                <select
                  value={selectedSession?.id || ''}
                  onChange={(e) => setSelectedSessionId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0B2545]"
                >
                  {activeSessions.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.courseCode} — {s.courseTitle} ({s.venueName})
                    </option>
                  ))}
                </select>
              </div>

              {/* Primary Action: Scan Dynamic QR Code */}
              <button
                type="button"
                disabled={!selectedSession || checkingIn}
                onClick={() => setScannerOpen(true)}
                className="w-full min-h-[48px] inline-flex items-center justify-center gap-2.5 rounded-xl bg-[#0B2545] px-5 py-3 text-sm font-semibold text-white hover:bg-[#133866] transition-colors cursor-pointer disabled:opacity-50"
              >
                <Camera className="w-4 h-4 text-[#E5C168]" />
                Scan Lecturer&apos;s Dynamic TOTP QR
              </button>

              {/* Rotating Alphanumeric Code Fallback (Works Online & Offline) */}
              <form onSubmit={handleAlphaSubmit} className="space-y-2 pt-2 border-t border-slate-100">
                <label className="block text-xs font-medium text-slate-700">
                  {isOffline
                    ? 'Offline Fallback — Enter Rotating Code to Cache Signed Receipt'
                    : 'Or Enter Lecturer Rotating Alphanumeric Code (e.g. K7M-49P)'}
                </label>
                <div className="flex gap-2">
                  <div className="relative flex-1">
                    <KeyRound className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={rotatingCode}
                      onChange={(e) => setRotatingCode(e.target.value.toUpperCase())}
                      placeholder="K7M-49P"
                      maxLength={10}
                      className="w-full rounded-lg border border-slate-300 pl-9 pr-3 py-2.5 text-sm font-mono uppercase text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0B2545]"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={!selectedSession || !rotatingCode.trim() || checkingIn}
                    className="min-h-[44px] rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer whitespace-nowrap disabled:opacity-50"
                  >
                    {isOffline ? 'Cache Signed' : checkingIn ? 'Verifying...' : 'Check In'}
                  </button>
                </div>
              </form>

              {/* Device Binding Verification & Anti-Buddy Check */}
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-slate-700 inline-flex items-center gap-1.5">
                    <Fingerprint className="w-4 h-4 text-[#0B2545]" />
                    Hardware Binding Status
                  </span>
                  <span
                    className={`font-semibold ${
                      deviceMatched && !simulateBuddyCollision
                        ? 'text-emerald-700'
                        : 'text-red-700'
                    }`}
                  >
                    {simulateBuddyCollision
                      ? 'Collision Test Armed'
                      : deviceMatched
                      ? 'Verified Bound Phone'
                      : 'Unrecognized Device'}
                  </span>
                </div>
                <label className="flex items-center gap-2 text-[11px] text-slate-600 cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={simulateBuddyCollision}
                    onChange={(e) => setSimulateBuddyCollision(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  Test Buddy Check-In Block (simulates signing into friend&apos;s account on same phone)
                </label>
              </div>
            </div>
          )}

          {/* Offline Queue Sync Panel */}
          {offlineQueue.length > 0 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-amber-950">
                  Queued Offline Check-Ins ({offlineQueue.length})
                </span>
                <button
                  type="button"
                  disabled={isOffline || syncingOffline}
                  onClick={() => void handleSyncOfflineQueue()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#0B2545] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#133866] cursor-pointer disabled:opacity-40"
                >
                  <CloudUpload className="w-3.5 h-3.5" />
                  {syncingOffline ? 'Syncing...' : 'Sync Now'}
                </button>
              </div>
              {offlineQueue.map((item) => (
                <div
                  key={item.localId}
                  className="text-[11px] text-amber-900 font-mono flex items-center justify-between"
                >
                  <span>
                    {item.courseCode} · Code {item.codeEntered} ·{' '}
                    {new Date(item.signedAtMs).toLocaleTimeString()}
                  </span>
                  <span>sig:{item.signature.slice(0, 8)}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Right: GPS Geofence Controls & Campus Map */}
        <div className="lg:col-span-6 space-y-4">
          <CampusGeofenceMap
            selectedVenueId={selectedVenue.id}
            studentFix={geofenceFix}
          />

          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <MapPin className="w-4 h-4 text-[#0B2545]" />
                <h3 className="text-sm font-semibold text-slate-900">
                  GPS &amp; Mock-Location Integrity
                </h3>
              </div>
              <button
                type="button"
                disabled={gpsLoading}
                onClick={() => void handleAcquireLiveGps()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                <LocateFixed className="w-3.5 h-3.5" />
                {gpsLoading ? 'Locating...' : 'Use Live Device GPS'}
              </button>
            </div>

            {gpsError && <p className="text-xs text-red-700">{gpsError}</p>}

            {geofenceFix && (
              <div className="grid grid-cols-3 gap-3 text-xs border-y border-slate-100 py-3">
                <div>
                  <span className="block text-[11px] text-slate-500">Distance to Hall</span>
                  <span className="font-mono font-semibold text-slate-900 tabular-nums">
                    {geofenceFix.distanceMeters}m
                  </span>
                </div>
                <div>
                  <span className="block text-[11px] text-slate-500">Polygon Check</span>
                  <span
                    className={`font-semibold ${
                      geofenceFix.verifiedInside ? 'text-emerald-700' : 'text-red-700'
                    }`}
                  >
                    {geofenceFix.verifiedInside ? 'Inside Hall' : 'Blocked'}
                  </span>
                </div>
                <div>
                  <span className="block text-[11px] text-slate-500">Mock-GPS Check</span>
                  <span
                    className={`font-semibold ${
                      geofenceFix.mockLocationSuspected ? 'text-red-700' : 'text-emerald-700'
                    }`}
                  >
                    {geofenceFix.mockLocationSuspected ? 'Spoof Flagged' : 'Clean Signal'}
                  </span>
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              <p className="text-[11px] text-slate-500">
                Off-campus testing presets for {selectedVenue.shortCode}:
              </p>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => setGeofenceFix(buildCampusTestFix(selectedVenue, 'test_inside'))}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg border cursor-pointer ${
                    geofenceFix?.source === 'test_inside'
                      ? 'bg-[#0B2545] text-white border-[#0B2545]'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  Inside {selectedVenue.shortCode}
                </button>
                <button
                  type="button"
                  onClick={() => setGeofenceFix(buildCampusTestFix(selectedVenue, 'test_outside'))}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg border cursor-pointer ${
                    geofenceFix?.source === 'test_outside'
                      ? 'bg-amber-700 text-white border-amber-700'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  Outside (Amamoma Gate)
                </button>
                <button
                  type="button"
                  onClick={() => setGeofenceFix(buildCampusTestFix(selectedVenue, 'test_spoofed'))}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg border cursor-pointer ${
                    geofenceFix?.source === 'test_spoofed'
                      ? 'bg-red-700 text-white border-red-700'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  Simulate Mock-GPS Flag
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Semester Attendance Progress & Device Change Requests */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-100">
            <h3 className="text-sm font-semibold text-slate-900">
              Semester Attendance Standing (75% Minimum Policy)
            </h3>
            <p className="text-xs text-slate-500">
              Live attendance percentages across registered UCC courses.
            </p>
          </div>
          <div className="divide-y divide-slate-100">
            {courseStats.map(({ course, attended, held, pct, status }) => (
              <div key={course.id} className="p-4 space-y-2">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <div>
                    <span className="font-semibold text-slate-900">{course.code}</span>
                    <span className="text-slate-400 mx-1.5">·</span>
                    <span className="text-slate-700">{course.title}</span>
                  </div>
                  <div className="font-mono font-semibold tabular-nums whitespace-nowrap">
                    <span
                      className={
                        status === 'critical'
                          ? 'text-red-700'
                          : status === 'warning'
                          ? 'text-amber-700'
                          : 'text-emerald-700'
                      }
                    >
                      {pct}%
                    </span>
                    <span className="text-slate-400 font-normal ml-1.5">
                      ({attended}/{held})
                    </span>
                  </div>
                </div>

                <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden relative">
                  <div
                    className={`h-full rounded-full transition-all ${
                      status === 'critical'
                        ? 'bg-red-600'
                        : status === 'warning'
                        ? 'bg-amber-500'
                        : 'bg-emerald-600'
                    }`}
                    style={{ width: `${Math.max(pct, 3)}%` }}
                  />
                </div>

                <div className="flex items-center justify-between text-[11px] text-slate-500">
                  <span>{course.lecturerName}</span>
                  <span
                    className={
                      status === 'critical'
                        ? 'text-red-700 font-semibold'
                        : status === 'warning'
                        ? 'text-amber-700 font-semibold'
                        : 'text-emerald-700'
                    }
                  >
                    {status === 'critical'
                      ? `Below ${course.minAttendancePct}% exam threshold`
                      : status === 'warning'
                      ? `Near ${course.minAttendancePct}% threshold`
                      : 'Eligible for examinations'}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Device Change Request Panel */}
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Smartphone className="w-4 h-4 text-[#0B2545]" />
              <h3 className="text-sm font-semibold text-slate-900">Bound Device Management</h3>
            </div>
            <button
              type="button"
              onClick={() => setShowDeviceChangeForm((v) => !v)}
              className="text-xs font-semibold text-[#0B2545] hover:underline cursor-pointer"
            >
              {showDeviceChangeForm ? 'Cancel' : 'Request New Phone'}
            </button>
          </div>

          <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 text-xs space-y-1">
            <div className="flex justify-between">
              <span className="text-slate-500">Registered Hardware ID</span>
              <code className="font-mono font-semibold text-slate-900">
                {profile.boundDeviceId}
              </code>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Current Browser ID</span>
              <code className="font-mono text-slate-700">{currentDeviceId}</code>
            </div>
          </div>

          {showDeviceChangeForm && (
            <form onSubmit={(e) => void handleDeviceChangeSubmit(e)} className="space-y-3">
              <textarea
                required
                minLength={8}
                maxLength={300}
                rows={3}
                value={deviceChangeReason}
                onChange={(e) => setDeviceChangeReason(e.target.value)}
                placeholder="Explain why you need a device transfer (e.g. Bought replacement phone after previous screen damage)..."
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0B2545]"
              />
              <button
                type="submit"
                disabled={submittingDeviceReq}
                className="w-full min-h-[42px] rounded-lg bg-[#0B2545] px-4 py-2 text-xs font-semibold text-white hover:bg-[#133866] cursor-pointer disabled:opacity-50"
              >
                {submittingDeviceReq ? 'Submitting to Department...' : 'Submit Device Change Request'}
              </button>
            </form>
          )}

          {myDeviceRequests.length > 0 && (
            <div className="border-t border-slate-100 pt-3 space-y-2.5">
              <p className="text-[11px] font-semibold text-slate-500">Your Recent Requests</p>
              {myDeviceRequests.map((req) => (
                <div key={req.id} className="text-xs border-b border-slate-100 pb-2 last:border-0">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-slate-700">{req.newDeviceId}</span>
                    <span
                      className={`font-semibold capitalize ${
                        req.status === 'approved'
                          ? 'text-emerald-700'
                          : req.status === 'rejected'
                          ? 'text-red-700'
                          : 'text-amber-700'
                      }`}
                    >
                      {req.status}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 mt-0.5">{req.reason}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <QrScannerModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onScanSuccess={handleQrScanned}
      />
    </div>
  );
};
