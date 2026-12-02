import React, { useState } from 'react';
import { ArrowRight, GraduationCap, ShieldCheck } from 'lucide-react';
import type { User } from 'firebase/auth';
import { uccIdentityAdapter } from '../lib/firebase';
import { registerUserProfile } from '../lib/attendanceService';
import {
  BOOTSTRAPPED_ADMIN_EMAIL,
  UCC_DEPARTMENTS,
  UCC_ID_REGEX,
  type UserProfile,
  type UserRole,
} from '../types/attendance';
import { PWAInstallButton } from './PWAInstallButton';

interface Props {
  firebaseUser: User | null;
  deviceId: string;
  deviceLabel: string;
  onProfileCreated: (profile: UserProfile) => void;
}

export const AuthOnboardingView: React.FC<Props> = ({
  firebaseUser,
  deviceId,
  deviceLabel,
  onProfileCreated,
}) => {
  const isBootAdmin =
    firebaseUser?.email?.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL;

  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [displayName, setDisplayName] = useState(firebaseUser?.displayName || '');
  const [role, setRole] = useState<UserRole>(isBootAdmin ? 'admin' : 'student');
  const [uccId, setUccId] = useState(isBootAdmin ? 'UCC/ADM/0001' : 'PS/CSC/22/0001');
  const [department, setDepartment] = useState<string>(UCC_DEPARTMENTS[0]);
  const [programme, setProgramme] = useState('B.Sc. Computer Science');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const handleGoogleSignIn = async () => {
    setAuthError(null);
    setAuthLoading(true);
    try {
      await uccIdentityAdapter.signIn();
    } catch (err) {
      setAuthError(
        err instanceof Error ? err.message : 'Unable to complete sign-in. Please try again.'
      );
    } finally {
      setAuthLoading(false);
    }
  };

  const handleCompleteOnboarding = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;
    setFormError(null);

    const trimmedId = uccId.trim().toUpperCase();
    if (!UCC_ID_REGEX.test(trimmedId)) {
      setFormError(
        'Enter a valid UCC ID: e.g. PS/CSC/22/0001 (student) or UCC/STF/0104 (staff).'
      );
      return;
    }
    if (displayName.trim().length < 2) {
      setFormError('Enter your full academic name.');
      return;
    }

    setSubmitting(true);
    try {
      const { profile } = await registerUserProfile({
        uid: firebaseUser.uid,
        email: firebaseUser.email || '',
        displayName: displayName.trim(),
        requestedRole: isBootAdmin ? role : 'student',
        uccId: trimmedId,
        department,
        programme: programme.trim() || department,
        deviceId,
        deviceLabel,
      });
      onProfileCreated(profile);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Registration failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-between">
      {/* Minimal Header */}
      <header className="w-full bg-white border-b border-slate-200 px-6 py-4">
        <div className="max-w-5xl mx-auto flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
            <span className="w-8 h-8 rounded-lg bg-[#0B2545] flex items-center justify-center text-[#C5962B] font-display font-bold text-sm">
              MA
            </span>
            <span className="font-display text-lg font-bold tracking-tight text-[#0B2545]">
              MyAttendance
            </span>
          </div>

          <PWAInstallButton />
        </div>
      </header>

      {/* Focused Login / Registration Card */}
      <main className="flex-1 flex items-center justify-center px-4 py-10">
        <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-6 sm:p-8">
          {!firebaseUser ? (
            <div className="space-y-6">
              <div className="space-y-1.5">
                <p className="text-xs font-medium text-slate-500">
                  University of Cape Coast · Smart Attendance
                </p>
                <h1 className="font-display text-2xl font-bold text-slate-900">
                  Sign in to your account
                </h1>
                <p className="text-sm text-slate-600 leading-relaxed">
                  Use your Google account (MYUCC / OSIS ready) to access your Student, Lecturer, or
                  Department dashboard.
                </p>
              </div>

              {authError && (
                <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">
                  {authError}
                </div>
              )}

              <button
                onClick={() => void handleGoogleSignIn()}
                disabled={authLoading}
                className="w-full min-h-[48px] inline-flex items-center justify-center gap-3 rounded-xl bg-[#0B2545] px-5 py-3 text-sm font-semibold text-white hover:bg-[#133866] transition-colors cursor-pointer disabled:opacity-60"
              >
                <GraduationCap className="w-4 h-4 text-[#E5C168]" />
                {authLoading ? 'Signing in...' : 'Sign in with Google'}
                <ArrowRight className="w-4 h-4" />
              </button>

              <div className="border-t border-slate-100 pt-4 space-y-2 text-xs text-slate-600">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-slate-500">
                    <ShieldCheck className="w-3.5 h-3.5 text-[#0B2545]" />
                    Device Fingerprint
                  </span>
                  <code className="font-mono font-semibold text-slate-800">
                    {deviceId || 'Initializing...'}
                  </code>
                </div>
                <p className="text-[11px] text-slate-500">
                  {deviceLabel} · Supports UCC Index format (e.g.{' '}
                  <code className="font-mono">PS/CSC/22/0001</code>)
                </p>
              </div>
            </div>
          ) : (
            <form onSubmit={(e) => void handleCompleteOnboarding(e)} className="space-y-4">
              <div className="space-y-1">
                <p className="text-xs text-slate-500">Signed in as {firebaseUser.email}</p>
                <h1 className="font-display text-xl font-bold text-slate-900">
                  Complete UCC Profile
                </h1>
                <p className="text-xs text-slate-600">
                  Bind your UCC index number or staff ID to this device to continue.
                </p>
              </div>

              {formError && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">
                  {formError}
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Full Name</label>
                <input
                  type="text"
                  required
                  maxLength={100}
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="e.g. Kwame Mensah"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0B2545]"
                />
              </div>

              {isBootAdmin && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Role</label>
                  <div className="grid grid-cols-3 gap-1.5 p-1 bg-slate-100 rounded-lg">
                    {(['admin', 'lecturer', 'student'] as UserRole[]).map((r) => (
                      <button
                        key={r}
                        type="button"
                        onClick={() => {
                          setRole(r);
                          setUccId(
                            r === 'student'
                              ? 'PS/CSC/22/0001'
                              : r === 'lecturer'
                              ? 'UCC/STF/0104'
                              : 'UCC/ADM/0001'
                          );
                        }}
                        className={`py-2 text-xs font-semibold rounded-md capitalize transition-colors cursor-pointer ${
                          role === r
                            ? 'bg-white text-[#0B2545] shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {r}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {role === 'student' ? 'UCC Index Number' : 'UCC Staff / Admin ID'}
                </label>
                <input
                  type="text"
                  required
                  maxLength={32}
                  value={uccId}
                  onChange={(e) => setUccId(e.target.value.toUpperCase())}
                  placeholder={role === 'student' ? 'PS/CSC/22/0001' : 'UCC/STF/0104'}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0B2545]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Department</label>
                  <select
                    value={department}
                    onChange={(e) => setDepartment(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-[#0B2545]"
                  >
                    {UCC_DEPARTMENTS.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Programme</label>
                  <input
                    type="text"
                    maxLength={100}
                    value={programme}
                    onChange={(e) => setProgramme(e.target.value)}
                    placeholder="B.Sc. Computer Science"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#0B2545]"
                  />
                </div>
              </div>

              <div className="rounded-xl bg-slate-50 border border-slate-200 px-3.5 py-2.5 text-xs text-slate-600 flex items-center justify-between">
                <span>Bound Device</span>
                <code className="font-mono text-[#0B2545] font-semibold">{deviceId}</code>
              </div>

              <div className="flex items-center gap-3 pt-1">
                <button
                  type="submit"
                  disabled={submitting}
                  className="flex-1 min-h-[44px] rounded-xl bg-[#0B2545] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#133866] transition-colors cursor-pointer disabled:opacity-60"
                >
                  {submitting ? 'Saving Profile...' : 'Continue to Dashboard'}
                </button>
                <button
                  type="button"
                  onClick={() => void uccIdentityAdapter.signOut()}
                  className="min-h-[44px] px-3 py-2.5 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                >
                  Sign Out
                </button>
              </div>
            </form>
          )}
        </div>
      </main>

      {/* Quiet Creator Attribution Footer */}
      <footer className="w-full border-t border-slate-200 bg-white px-6 py-4">
        <div className="max-w-5xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-500">
          <span>MyAttendance · University of Cape Coast</span>
          <span>
            Created by <strong className="font-semibold text-slate-800">Paul Kissi Frimpong</strong>
          </span>
        </div>
      </footer>
    </div>
  );
};
