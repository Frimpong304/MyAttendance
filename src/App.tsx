import React, { useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { collection, doc, onSnapshot, query, where } from 'firebase/firestore';
import {
  Building2,
  GraduationCap,
  LogOut,
  Presentation,
  ShieldCheck,
} from 'lucide-react';
import {
  auth,
  db,
  handleFirestoreError,
  OperationType,
  uccIdentityAdapter,
} from './lib/firebase';
import { seedInitialCoursesIfEmpty } from './lib/attendanceService';
import { getDeviceFingerprint } from './lib/deviceFingerprint';
import {
  BOOTSTRAPPED_ADMIN_EMAIL,
  type AttendanceSession,
  type CheckinRecord,
  type Course,
  type DeviceChangeRequest,
  type SecurityFlag,
  type UserProfile,
  type UserRole,
} from './types/attendance';
import { AuthOnboardingView } from './components/AuthOnboardingView';
import { LecturerDashboard } from './components/LecturerDashboard';
import { StudentDashboard } from './components/StudentDashboard';
import { AdminDashboard } from './components/AdminDashboard';
import { PWAInstallButton } from './components/PWAInstallButton';
import { OfflineIndicator } from './components/OfflineIndicator';
import { ErrorBoundary } from './components/ErrorBoundary';

function AppShell() {
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [profileLoading, setProfileLoading] = useState(false);

  const [deviceId, setDeviceId] = useState<string>('');
  const [deviceLabel, setDeviceLabel] = useState<string>('Web Browser');

  // Active workspace view (admins can switch across Lecturer, Student, and Department Admin views)
  const [activeView, setActiveView] = useState<UserRole>('student');
  const [simulatedOffline, setSimulatedOffline] = useState(false);
  const [offlineQueueCount, setOfflineQueueCount] = useState(0);

  // Live Firestore collections
  const [courses, setCourses] = useState<Course[]>([]);
  const [sessions, setSessions] = useState<AttendanceSession[]>([]);
  const [checkins, setCheckins] = useState<CheckinRecord[]>([]);
  const [deviceRequests, setDeviceRequests] = useState<DeviceChangeRequest[]>([]);
  const [securityFlags, setSecurityFlags] = useState<SecurityFlag[]>([]);
  const [allUsers, setAllUsers] = useState<UserProfile[]>([]);

  // 1. Hardware fingerprint generation
  useEffect(() => {
    void getDeviceFingerprint().then(({ deviceId: id, deviceLabel: label }) => {
      setDeviceId(id);
      setDeviceLabel(label);
    });
  }, []);

  // 2. Firebase Auth state listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setAuthReady(true);
      if (!user) {
        setProfile(null);
        setProfileLoading(false);
      }
    });
    return () => unsub();
  }, []);

  // 3. Subscribe to signed-in user's academic profile
  useEffect(() => {
    if (!authReady || !firebaseUser) return;
    setProfileLoading(true);
    const userDocRef = doc(db, 'users', firebaseUser.uid);
    const unsub = onSnapshot(
      userDocRef,
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as UserProfile;
          setProfile(data);
          setActiveView((prev) => {
            if (data.role === 'admin') return prev === 'student' ? 'lecturer' : prev;
            return data.role;
          });
        } else {
          setProfile(null);
        }
        setProfileLoading(false);
      },
      (err) => {
        setProfileLoading(false);
        handleFirestoreError(err, OperationType.GET, `users/${firebaseUser.uid}`);
      }
    );
    return () => unsub();
  }, [authReady, firebaseUser]);

  const isBootstrappedAdmin =
    firebaseUser?.email?.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL &&
    firebaseUser?.emailVerified === true;

  // 4. Seed realistic UCC courses once if database is freshly provisioned
  useEffect(() => {
    if (profile && (profile.role === 'admin' || profile.role === 'lecturer')) {
      void seedInitialCoursesIfEmpty(profile);
    }
  }, [profile]);

  // 5. Subscribe to live Firestore collections with rule-aligned queries
  useEffect(() => {
    if (!authReady || !firebaseUser || !profile) return;

    const unsubs: Array<() => void> = [];

    // Courses
    const coursesQuery = query(collection(db, 'courses'), where('isActive', '==', true));
    unsubs.push(
      onSnapshot(
        coursesQuery,
        (snap) => {
          const list = snap.docs
            .map((d) => d.data() as Course)
            .sort((a, b) => a.code.localeCompare(b.code));
          setCourses(list);
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'courses')
      )
    );

    // Sessions
    const sessionsQuery = isBootstrappedAdmin
      ? collection(db, 'sessions')
      : profile.role === 'lecturer'
      ? query(collection(db, 'sessions'), where('lecturerUid', '==', profile.uid))
      : query(collection(db, 'sessions'), where('status', '==', 'active'));

    unsubs.push(
      onSnapshot(
        sessionsQuery,
        (snap) => {
          const list = snap.docs
            .map((d) => d.data() as AttendanceSession)
            .sort((a, b) => (b.startedAt?.toMillis?.() || 0) - (a.startedAt?.toMillis?.() || 0));
          setSessions(list);
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'sessions')
      )
    );

    // Check-ins
    const checkinsQuery = isBootstrappedAdmin
      ? collection(db, 'checkins')
      : profile.role === 'lecturer'
      ? query(collection(db, 'checkins'), where('lecturerUid', '==', profile.uid))
      : query(collection(db, 'checkins'), where('studentUid', '==', profile.uid));

    unsubs.push(
      onSnapshot(
        checkinsQuery,
        (snap) => {
          setCheckins(snap.docs.map((d) => d.data() as CheckinRecord));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'checkins')
      )
    );

    // Device Change Requests
    const devReqQuery = isBootstrappedAdmin
      ? collection(db, 'deviceChangeRequests')
      : query(collection(db, 'deviceChangeRequests'), where('studentUid', '==', profile.uid));

    unsubs.push(
      onSnapshot(
        devReqQuery,
        (snap) => {
          const list = snap.docs
            .map((d) => d.data() as DeviceChangeRequest)
            .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
          setDeviceRequests(list);
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'deviceChangeRequests')
      )
    );

    // Security Flags
    const flagsQuery = isBootstrappedAdmin
      ? collection(db, 'securityFlags')
      : profile.role === 'lecturer'
      ? query(collection(db, 'securityFlags'), where('lecturerUid', '==', profile.uid))
      : query(collection(db, 'securityFlags'), where('primaryStudentUid', '==', profile.uid));

    unsubs.push(
      onSnapshot(
        flagsQuery,
        (snap) => {
          const list = snap.docs
            .map((d) => d.data() as SecurityFlag)
            .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
          setSecurityFlags(list);
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'securityFlags')
      )
    );

    // Full User Directory (Admin only)
    if (isBootstrappedAdmin) {
      unsubs.push(
        onSnapshot(
          collection(db, 'users'),
          (snap) => {
            setAllUsers(snap.docs.map((d) => d.data() as UserProfile));
          },
          (err) => handleFirestoreError(err, OperationType.LIST, 'users')
        )
      );
    }

    return () => {
      unsubs.forEach((fn) => fn());
    };
  }, [authReady, firebaseUser, profile, isBootstrappedAdmin]);

  const activeSessions = useMemo(
    () => sessions.filter((s) => s.status === 'active'),
    [sessions]
  );

  const myCheckins = useMemo(
    () => (profile ? checkins.filter((c) => c.studentUid === profile.uid) : []),
    [checkins, profile]
  );

  const myDeviceRequests = useMemo(
    () => (profile ? deviceRequests.filter((r) => r.studentUid === profile.uid) : []),
    [deviceRequests, profile]
  );

  const availableViews = useMemo(() => {
    if (!profile) return [];
    if (profile.role === 'admin' || isBootstrappedAdmin) {
      return [
        { id: 'lecturer' as UserRole, label: 'Lecturer Console', short: 'Lecturer', icon: Presentation },
        { id: 'student' as UserRole, label: 'Student Check-In', short: 'Student', icon: GraduationCap },
        { id: 'admin' as UserRole, label: 'Department Admin', short: 'Admin', icon: Building2 },
      ];
    }
    if (profile.role === 'lecturer') {
      return [
        { id: 'lecturer' as UserRole, label: 'Lecturer Console', short: 'Lecturer', icon: Presentation },
      ];
    }
    return [
      { id: 'student' as UserRole, label: 'Student Check-In', short: 'Student', icon: GraduationCap },
    ];
  }, [profile, isBootstrappedAdmin]);

  if (!authReady || profileLoading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="text-center space-y-2">
          <div className="w-10 h-10 rounded-xl bg-[#0B2545] text-[#C5962B] font-display font-bold flex items-center justify-center mx-auto">
            MA
          </div>
          <p className="text-sm font-medium text-slate-600">Loading MyAttendance...</p>
        </div>
      </div>
    );
  }

  if (!firebaseUser || !profile) {
    return (
      <>
        <AuthOnboardingView
          firebaseUser={firebaseUser}
          deviceId={deviceId}
          deviceLabel={deviceLabel}
          onProfileCreated={(created) => {
            setProfile(created);
            setActiveView(created.role === 'admin' ? 'lecturer' : created.role);
          }}
        />
        <OfflineIndicator simulatedOffline={simulatedOffline} pendingCount={offlineQueueCount} />
      </>
    );
  }

  const currentBreadcrumb =
    activeView === 'lecturer'
      ? 'Lecturer Console'
      : activeView === 'admin'
      ? 'Department Admin'
      : 'Student Check-In';

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col lg:flex-row">
      {/* Desktop Left Sidebar (256px) */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:shrink-0 bg-white border-r border-slate-200 min-h-screen sticky top-0 h-screen justify-between">
        <div>
          <div className="px-6 py-5 border-b border-slate-100 flex items-center gap-2.5">
            <span className="w-8 h-8 rounded-lg bg-[#0B2545] flex items-center justify-center text-[#C5962B] font-display font-bold text-sm shrink-0">
              MA
            </span>
            <span className="font-display text-lg font-bold tracking-tight text-[#0B2545] whitespace-nowrap">
              MyAttendance
            </span>
          </div>

          <nav className="p-4 space-y-1">
            {availableViews.map((item) => {
              const Icon = item.icon;
              const selected = activeView === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => setActiveView(item.id)}
                  className={`w-full min-h-[44px] flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    selected
                      ? 'bg-[#0B2545] text-white'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <Icon className={`w-4 h-4 shrink-0 ${selected ? 'text-[#E5C168]' : 'text-slate-500'}`} />
                  {item.label}
                </button>
              );
            })}
          </nav>

          <div className="px-4 mt-4">
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 space-y-1.5 text-xs">
              <div className="flex items-center gap-1.5 font-semibold text-slate-800">
                <ShieldCheck className="w-3.5 h-3.5 text-[#0B2545]" />
                <span>OSIS / Device Identity</span>
              </div>
              <p className="font-mono text-slate-900 font-semibold">{profile.uccId}</p>
              <p className="text-[11px] text-slate-500 truncate">{profile.department}</p>
              <p className="text-[11px] font-mono text-slate-500 truncate">
                {profile.boundDeviceId}
              </p>
            </div>
          </div>
        </div>

        <div className="p-4 border-t border-slate-100 space-y-2">
          <div className="px-2">
            <p className="text-xs font-semibold text-slate-900 truncate">{profile.displayName}</p>
            <p className="text-[11px] text-slate-500 capitalize">
              {profile.role} · {profile.programme}
            </p>
          </div>
          <button
            onClick={() => void uccIdentityAdapter.signOut()}
            className="w-full min-h-[40px] flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900 transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
          <p className="px-2 pt-1 text-[11px] text-slate-400">
            Created by <span className="text-slate-600 font-medium">Paul Kissi Frimpong</span>
          </p>
        </div>
      </aside>

      {/* Main Content Viewport */}
      <div className="flex-1 flex flex-col min-w-0 pb-20 lg:pb-8">
        {/* Top Context Bar */}
        <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-xs border-b border-slate-200 px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2 min-w-0">
            <span className="lg:hidden font-display font-bold text-[#0B2545] text-base whitespace-nowrap">
              MyAttendance
            </span>
            <span className="lg:hidden text-slate-300">/</span>
            <span className="hidden lg:inline text-sm text-slate-500 whitespace-nowrap">
              University of Cape Coast
            </span>
            <span className="hidden lg:inline text-slate-300">/</span>
            <h1 className="font-display text-sm sm:text-base font-semibold text-slate-900 truncate">
              {currentBreadcrumb}
            </h1>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <PWAInstallButton />
            <button
              onClick={() => void uccIdentityAdapter.signOut()}
              className="lg:hidden min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 cursor-pointer"
              aria-label="Sign out"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Active Role Dashboard */}
        <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6">
          {activeView === 'lecturer' && (
            <LecturerDashboard
              profile={profile}
              courses={courses}
              sessions={sessions}
              checkins={checkins}
              securityFlags={securityFlags}
            />
          )}

          {activeView === 'student' && (
            <StudentDashboard
              profile={profile}
              currentDeviceId={deviceId || profile.boundDeviceId}
              currentDeviceLabel={deviceLabel}
              courses={courses}
              activeSessions={activeSessions}
              myCheckins={myCheckins}
              myDeviceRequests={myDeviceRequests}
              simulatedOffline={simulatedOffline}
              onToggleSimulatedOffline={setSimulatedOffline}
              onOfflineQueueCountChange={setOfflineQueueCount}
            />
          )}

          {activeView === 'admin' && (
            <AdminDashboard
              adminProfile={profile}
              courses={courses}
              sessions={sessions}
              checkins={checkins}
              deviceRequests={deviceRequests}
              securityFlags={securityFlags}
              allUsers={allUsers}
            />
          )}
        </main>
      </div>

      {/* Mobile Bottom Tab Bar (Only when >1 role view available; keeps mobile sticky <= 15% height) */}
      {availableViews.length > 1 && (
        <nav
          aria-label="Role dashboards"
          className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200 h-16 px-2"
        >
          <div className="grid grid-cols-3 h-full items-center">
            {availableViews.map((item) => {
              const Icon = item.icon;
              const selected = activeView === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => setActiveView(item.id)}
                  className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 rounded-lg cursor-pointer ${
                    selected ? 'text-[#0B2545] font-semibold' : 'text-slate-500'
                  }`}
                >
                  <Icon className={`w-5 h-5 ${selected ? 'text-[#0B2545]' : 'text-slate-400'}`} />
                  <span className="text-[10px] tracking-tight">{item.short}</span>
                </button>
              );
            })}
          </div>
        </nav>
      )}

      <OfflineIndicator simulatedOffline={simulatedOffline} pendingCount={offlineQueueCount} />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AppShell />
    </ErrorBoundary>
  );
}
