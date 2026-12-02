import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Check,
  CheckCircle2,
  Download,
  ShieldAlert,
  Smartphone,
  Users,
  X,
} from 'lucide-react';
import {
  adjudicateDeviceChangeRequest,
  resolveSecurityFlag,
  updateUserRoleOrFlag,
} from '../lib/attendanceService';
import { exportCourseGradingCsv } from '../lib/csvExport';
import type {
  AttendanceSession,
  CheckinRecord,
  Course,
  DeviceChangeRequest,
  SecurityFlag,
  UserProfile,
  UserRole,
} from '../types/attendance';
import { CampusGeofenceMap } from './CampusGeofenceMap';

interface Props {
  adminProfile: UserProfile;
  courses: Course[];
  sessions: AttendanceSession[];
  checkins: CheckinRecord[];
  deviceRequests: DeviceChangeRequest[];
  securityFlags: SecurityFlag[];
  allUsers: UserProfile[];
}

export const AdminDashboard: React.FC<Props> = ({
  adminProfile,
  courses,
  sessions,
  checkins,
  deviceRequests,
  securityFlags,
  allUsers,
}) => {
  const [selectedVenueId, setSelectedVenueId] = useState('CALC');
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [flagFilter, setFlagFilter] = useState<'open' | 'all'>('open');

  const pendingRequests = useMemo(
    () => deviceRequests.filter((r) => r.status === 'pending'),
    [deviceRequests]
  );

  const visibleFlags = useMemo(
    () =>
      flagFilter === 'open'
        ? securityFlags.filter((f) => f.status === 'open')
        : securityFlags,
    [securityFlags, flagFilter]
  );

  const handleDecision = async (req: DeviceChangeRequest, decision: 'approved' | 'rejected') => {
    setBusyId(req.id);
    setStatusMessage(null);
    try {
      await adjudicateDeviceChangeRequest({
        request: req,
        adminUid: adminProfile.uid,
        decision,
        reviewNote:
          reviewNotes[req.id] ||
          (decision === 'approved'
            ? 'Verified student ID card at departmental office.'
            : 'Insufficient verification provided.'),
      });
      setStatusMessage(
        `${req.uccIndexNumber} device transfer ${decision}. Hardware binding updated.`
      );
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'Unable to process request.');
    } finally {
      setBusyId(null);
    }
  };

  const handleRoleChange = async (user: UserProfile, nextRole: UserRole) => {
    setBusyId(user.uid);
    try {
      await updateUserRoleOrFlag({ targetUid: user.uid, role: nextRole });
      setStatusMessage(`Updated ${user.uccId} role to ${nextRole}.`);
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'Role update failed.');
    } finally {
      setBusyId(null);
    }
  };

  const totalOpenFlags = securityFlags.filter((f) => f.status === 'open').length;

  return (
    <div className="space-y-6">
      {statusMessage && (
        <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs font-medium text-slate-800 flex items-center justify-between gap-2">
          <span>{statusMessage}</span>
          <button
            onClick={() => setStatusMessage(null)}
            className="text-slate-400 hover:text-slate-700 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Department KPI Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Active Courses</p>
          <p className="font-mono text-2xl font-bold text-[#0B2545] mt-1 tabular-nums">
            {courses.length}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Total Verified Check-Ins</p>
          <p className="font-mono text-2xl font-bold text-slate-900 mt-1 tabular-nums">
            {checkins.length}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Pending Device Transfers</p>
          <p className="font-mono text-2xl font-bold text-amber-700 mt-1 tabular-nums">
            {pendingRequests.length}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Open Anti-Spoof Flags</p>
          <p className="font-mono text-2xl font-bold text-red-700 mt-1 tabular-nums">
            {totalOpenFlags}
          </p>
        </div>
      </div>

      {/* Row 1: Device-Change Approval Queue + Anti-Spoof Audit Log */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-6 bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Smartphone className="w-4 h-4 text-[#0B2545]" />
              <h3 className="text-sm font-semibold text-slate-900">
                Device-Change Approval Queue ({pendingRequests.length} pending)
              </h3>
            </div>
          </div>

          {deviceRequests.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              No student device-change requests submitted yet.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 max-h-[420px] overflow-y-auto">
              {deviceRequests.map((req) => (
                <div key={req.id} className="p-4 space-y-3 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-semibold text-slate-900">
                        {req.studentName}{' '}
                        <span className="font-mono text-slate-500 font-normal">
                          · {req.uccIndexNumber}
                        </span>
                      </div>
                      <div className="text-[11px] font-mono text-slate-500 mt-0.5">
                        {req.oldDeviceId} &rarr; {req.newDeviceId} ({req.newDeviceLabel})
                      </div>
                    </div>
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

                  <p className="text-slate-700 bg-slate-50 rounded-lg px-3 py-2">{req.reason}</p>

                  {req.status === 'pending' && (
                    <div className="space-y-2">
                      <input
                        type="text"
                        value={reviewNotes[req.id] || ''}
                        onChange={(e) =>
                          setReviewNotes((prev) => ({ ...prev, [req.id]: e.target.value }))
                        }
                        placeholder="Optional verification note (e.g. Checked student ID card)"
                        className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
                      />
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={busyId === req.id}
                          onClick={() => void handleDecision(req, 'approved')}
                          className="flex-1 min-h-[38px] inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 cursor-pointer disabled:opacity-50"
                        >
                          <Check className="w-3.5 h-3.5" />
                          Approve &amp; Re-Bind
                        </button>
                        <button
                          type="button"
                          disabled={busyId === req.id}
                          onClick={() => void handleDecision(req, 'rejected')}
                          className="min-h-[38px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-red-200 bg-white px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50 cursor-pointer disabled:opacity-50"
                        >
                          <X className="w-3.5 h-3.5" />
                          Reject
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Anti-Spoof Security Audit Log */}
        <div className="lg:col-span-6 bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-red-600" />
              <h3 className="text-sm font-semibold text-slate-900">
                Anti-Spoof Audit Log
              </h3>
            </div>
            <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-lg">
              {(['open', 'all'] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setFlagFilter(tab)}
                  className={`px-2.5 py-1 text-[11px] font-semibold rounded-md capitalize cursor-pointer ${
                    flagFilter === tab ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  {tab}
                </button>
              ))}
            </div>
          </div>

          {visibleFlags.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500 flex flex-col items-center gap-2">
              <CheckCircle2 className="w-5 h-5 text-emerald-600" />
              <span>No {flagFilter === 'open' ? 'open ' : ''}security incidents recorded.</span>
            </div>
          ) : (
            <div className="divide-y divide-slate-100 max-h-[420px] overflow-y-auto">
              {visibleFlags.map((flag) => (
                <div key={flag.id} className="p-4 space-y-1.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-red-700 inline-flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5" />
                      {flag.flagType.replace('_', ' ')} · {flag.courseCode}
                    </span>
                    {flag.status === 'open' ? (
                      <button
                        onClick={() => void resolveSecurityFlag(flag.id)}
                        className="text-[11px] font-semibold text-[#0B2545] underline cursor-pointer"
                      >
                        Resolve
                      </button>
                    ) : (
                      <span className="text-[11px] text-emerald-700 font-medium">Resolved</span>
                    )}
                  </div>
                  <p className="text-slate-700">{flag.details}</p>
                  <p className="text-[11px] font-mono text-slate-500">
                    Primary: {flag.primaryUccId}
                    {flag.secondaryUccId ? ` · Buddy: ${flag.secondaryUccId}` : ''} · Device:{' '}
                    {flag.deviceId}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Row 2: Course-Level Analytics & Campus Venue Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-100 flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-[#0B2545]" />
            <h3 className="text-sm font-semibold text-slate-900">
              Department Course-Level Analytics
            </h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-100 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                  <th className="py-2.5 px-4">Course</th>
                  <th className="py-2.5 px-4 text-right">Sessions</th>
                  <th className="py-2.5 px-4 text-right">Check-Ins</th>
                  <th className="py-2.5 px-4 text-right">Avg Turnout</th>
                  <th className="py-2.5 px-4 text-right">Export</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {courses.map((course) => {
                  const courseCheckins = checkins.filter((c) => c.courseId === course.id);
                  const courseSessions = sessions.filter((s) => s.courseId === course.id);
                  const denom = Math.max(course.enrolledCount * Math.max(courseSessions.length, 1), 1);
                  const turnoutPct = Math.min(100, Math.round((courseCheckins.length / denom) * 100));

                  return (
                    <tr key={course.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900">
                          {course.code} · {course.title}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {course.department} · {course.enrolledCount} enrolled
                        </div>
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                        {course.totalSessions}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                        {courseCheckins.length}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-slate-900">
                        {turnoutPct}%
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          onClick={() => exportCourseGradingCsv(course, checkins)}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-[#0B2545] hover:bg-slate-50 cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5" />
                          CSV
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        <div className="lg:col-span-5">
          <CampusGeofenceMap
            selectedVenueId={selectedVenueId}
            onSelectVenue={setSelectedVenueId}
          />
        </div>
      </div>

      {/* Row 3: Registered UCC Users & Role Governance */}
      {allUsers.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-100 flex items-center gap-2">
            <Users className="w-4 h-4 text-[#0B2545]" />
            <h3 className="text-sm font-semibold text-slate-900">
              UCC Identity &amp; Role Directory ({allUsers.length})
            </h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-100 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                  <th className="py-2.5 px-4">UCC ID</th>
                  <th className="py-2.5 px-4">Name &amp; Department</th>
                  <th className="py-2.5 px-4">Bound Device</th>
                  <th className="py-2.5 px-4 text-right">Role Assignment</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {allUsers.map((u) => (
                  <tr key={u.uid} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4 font-mono font-medium text-slate-900">{u.uccId}</td>
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900">{u.displayName}</div>
                      <div className="text-[11px] text-slate-500">{u.department}</div>
                    </td>
                    <td className="py-3 px-4 font-mono text-slate-600">{u.boundDeviceId}</td>
                    <td className="py-3 px-4 text-right">
                      <select
                        disabled={busyId === u.uid}
                        value={u.role}
                        onChange={(e) => void handleRoleChange(u, e.target.value as UserRole)}
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800"
                      >
                        <option value="student">Student</option>
                        <option value="lecturer">Lecturer</option>
                        <option value="admin">Department Admin</option>
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
