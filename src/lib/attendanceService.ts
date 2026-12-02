import {
  collection,
  doc,
  getDoc,
  getDocs,
  increment,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import {
  computeRotatingAlphaCode,
  computeTotpCode,
  generateTotpSecret,
  getTimeStep,
  hashSessionToken,
  verifyHistoricalOfflineCode,
} from './totpCrypto';
import { getVenueById, type GeofenceCheckResult } from './uccVenues';
import {
  BOOTSTRAPPED_ADMIN_EMAIL,
  COURSE_CODE_REGEX,
  FIELD_LIMITS,
  UCC_ID_REGEX,
  type AttendanceSession,
  type CheckinRecord,
  type Course,
  type DeviceBinding,
  type DeviceChangeRequest,
  type OfflineQueuedCheckin,
  type SecurityFlag,
  type UserProfile,
  type UserRole,
} from '../types/attendance';

function sanitizeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 60);
}

function makeUniqueId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

export async function registerUserProfile(params: {
  uid: string;
  email: string;
  displayName: string;
  requestedRole: UserRole;
  uccId: string;
  department: string;
  programme: string;
  deviceId: string;
  deviceLabel: string;
}): Promise<{ profile: UserProfile; deviceConflictWith?: string }> {
  const cleanUccId = params.uccId.trim().toUpperCase();
  if (!UCC_ID_REGEX.test(cleanUccId)) {
    throw new Error('Invalid UCC ID format. Use e.g. PS/CSC/22/0001 or UCC/STF/0102.');
  }

  const isBootAdmin = params.email.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL;
  const safeRole: UserRole = isBootAdmin ? params.requestedRole : 'student';
  const cleanName = params.displayName.trim().slice(0, FIELD_LIMITS.displayName);
  const cleanDept = params.department.trim().slice(0, FIELD_LIMITS.department);
  const cleanProg = params.programme.trim().slice(0, FIELD_LIMITS.programme);
  const cleanDeviceLabel = params.deviceLabel.trim().slice(0, FIELD_LIMITS.deviceLabel);

  // Check if this hardware device is already bound to a different UCC account
  let deviceConflictWith: string | undefined;
  const bindingRef = doc(db, 'deviceBindings', params.deviceId);
  try {
    const existingBinding = await getDoc(bindingRef);
    if (existingBinding.exists()) {
      const data = existingBinding.data() as DeviceBinding;
      if (data.ownerUid !== params.uid) {
        deviceConflictWith = data.ownerUccId;
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `deviceBindings/${params.deviceId}`);
  }

  const userRef = doc(db, 'users', params.uid);
  const privateRef = doc(db, 'users', params.uid, 'private', 'contact');
  const batch = writeBatch(db);

  batch.set(userRef, {
    uid: params.uid,
    displayName: cleanName,
    role: safeRole,
    uccId: cleanUccId,
    department: cleanDept,
    programme: cleanProg,
    boundDeviceId: params.deviceId,
    deviceLabel: cleanDeviceLabel,
    isFlagged: false,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.set(privateRef, {
    uid: params.uid,
    email: params.email.slice(0, 160),
    osisLinked: true,
    updatedAt: serverTimestamp(),
  });

  if (!deviceConflictWith) {
    batch.set(bindingRef, {
      deviceId: params.deviceId,
      ownerUid: params.uid,
      ownerUccId: cleanUccId,
      deviceLabel: cleanDeviceLabel,
      boundAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${params.uid}`);
  }

  const snap = await getDoc(userRef);
  return {
    profile: snap.data() as UserProfile,
    deviceConflictWith,
  };
}

export async function seedInitialCoursesIfEmpty(profile: UserProfile): Promise<void> {
  if (profile.role !== 'lecturer' && profile.role !== 'admin') return;
  const coursesCol = collection(db, 'courses');
  try {
    const existing = await getDocs(query(coursesCol, where('isActive', '==', true)));
    if (!existing.empty) return;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'courses');
  }

  const defaults = [
    {
      id: 'course_csc305',
      code: 'CSC 305',
      title: 'Operating Systems & Concurrency',
      department: 'Computer Science & Information Technology',
      semester: '2026/2027 Sem 1',
      minAttendancePct: 75,
      totalSessions: 8,
      enrolledCount: 142,
    },
    {
      id: 'course_csc309',
      code: 'CSC 309',
      title: 'Software Engineering Principles',
      department: 'Computer Science & Information Technology',
      semester: '2026/2027 Sem 1',
      minAttendancePct: 75,
      totalSessions: 6,
      enrolledCount: 128,
    },
    {
      id: 'course_mat201',
      code: 'MAT 201',
      title: 'Linear Algebra II',
      department: 'Mathematics & Statistics',
      semester: '2026/2027 Sem 1',
      minAttendancePct: 75,
      totalSessions: 9,
      enrolledCount: 210,
    },
    {
      id: 'course_inf401',
      code: 'INF 401',
      title: 'Information Security & Applied Cryptography',
      department: 'Computer Science & Information Technology',
      semester: '2026/2027 Sem 1',
      minAttendancePct: 75,
      totalSessions: 5,
      enrolledCount: 94,
    },
  ];

  const batch = writeBatch(db);
  for (const c of defaults) {
    batch.set(doc(db, 'courses', c.id), {
      ...c,
      lecturerUid: profile.uid,
      lecturerName: profile.displayName,
      isActive: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, 'courses');
  }
}

export async function createCourse(params: {
  code: string;
  title: string;
  department: string;
  semester: string;
  minAttendancePct: number;
  enrolledCount: number;
  lecturerUid: string;
  lecturerName: string;
}): Promise<string> {
  const cleanCode = params.code.trim().toUpperCase();
  if (!COURSE_CODE_REGEX.test(cleanCode)) {
    throw new Error('Course code must follow UCC format, e.g. CSC 305 or MAT 201A.');
  }
  const courseId = makeUniqueId(`crs_${sanitizeId(cleanCode.replace(/\s+/g, ''))}`);
  const ref = doc(db, 'courses', courseId);
  try {
    await setDoc(ref, {
      id: courseId,
      code: cleanCode,
      title: params.title.trim().slice(0, FIELD_LIMITS.courseTitle),
      department: params.department.trim().slice(0, FIELD_LIMITS.department),
      lecturerUid: params.lecturerUid,
      lecturerName: params.lecturerName.trim().slice(0, FIELD_LIMITS.displayName),
      semester: params.semester.trim().slice(0, 40),
      minAttendancePct: Math.min(100, Math.max(50, Math.round(params.minAttendancePct))),
      totalSessions: 0,
      enrolledCount: Math.max(1, Math.min(5000, Math.round(params.enrolledCount))),
      isActive: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return courseId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `courses/${courseId}`);
  }
}

export async function startAttendanceSession(params: {
  course: Course;
  lecturer: UserProfile;
  venueId: string;
  totpIntervalSec: 10 | 15;
  geofenceRequired: boolean;
  deviceLockRequired: boolean;
}): Promise<{ sessionId: string; totpSecret: string }> {
  const venue = getVenueById(params.venueId);
  const sessionId = makeUniqueId('sess');
  const totpSecret = generateTotpSecret(32);
  const currentStep = getTimeStep(params.totpIntervalSec);

  const [currTotp, prevTotp, currAlpha, prevAlpha] = await Promise.all([
    computeTotpCode(totpSecret, currentStep),
    computeTotpCode(totpSecret, Math.max(0, currentStep - 1)),
    computeRotatingAlphaCode(totpSecret, currentStep),
    computeRotatingAlphaCode(totpSecret, Math.max(0, currentStep - 1)),
  ]);

  const [hCurrTotp, hPrevTotp, hCurrAlpha, hPrevAlpha] = await Promise.all([
    hashSessionToken(sessionId, currTotp),
    hashSessionToken(sessionId, prevTotp),
    hashSessionToken(sessionId, currAlpha),
    hashSessionToken(sessionId, prevAlpha),
  ]);

  const batch = writeBatch(db);
  batch.set(doc(db, 'sessions', sessionId), {
    id: sessionId,
    courseId: params.course.id,
    courseCode: params.course.code,
    courseTitle: params.course.title,
    lecturerUid: params.lecturer.uid,
    lecturerName: params.lecturer.displayName,
    venueId: venue.id,
    venueName: venue.name,
    status: 'active',
    totpIntervalSec: params.totpIntervalSec,
    currentStep,
    activeTokenHashes: [hCurrTotp, hPrevTotp],
    activeAlphaHashes: [hCurrAlpha, hPrevAlpha],
    geofenceRequired: params.geofenceRequired,
    deviceLockRequired: params.deviceLockRequired,
    attendeeCount: 0,
    startedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'sessions', sessionId, 'private', 'secret'), {
    sessionId,
    lecturerUid: params.lecturer.uid,
    totpSecret,
    createdAt: serverTimestamp(),
  });

  batch.update(doc(db, 'courses', params.course.id), {
    totalSessions: increment(1),
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    return { sessionId, totpSecret };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `sessions/${sessionId}`);
  }
}

export async function fetchSessionSecret(sessionId: string): Promise<string | null> {
  const ref = doc(db, 'sessions', sessionId, 'private', 'secret');
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) return null;
    return (snap.data() as { totpSecret: string }).totpSecret;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `sessions/${sessionId}/private/secret`);
  }
}

export async function rotateSessionTotpHashes(params: {
  sessionId: string;
  totpSecret: string;
  intervalSec: 10 | 15;
}): Promise<{ step: number; totpCode: string; alphaCode: string }> {
  const step = getTimeStep(params.intervalSec);
  const [currTotp, prevTotp, currAlpha, prevAlpha] = await Promise.all([
    computeTotpCode(params.totpSecret, step),
    computeTotpCode(params.totpSecret, Math.max(0, step - 1)),
    computeRotatingAlphaCode(params.totpSecret, step),
    computeRotatingAlphaCode(params.totpSecret, Math.max(0, step - 1)),
  ]);

  const [hCurrTotp, hPrevTotp, hCurrAlpha, hPrevAlpha] = await Promise.all([
    hashSessionToken(params.sessionId, currTotp),
    hashSessionToken(params.sessionId, prevTotp),
    hashSessionToken(params.sessionId, currAlpha),
    hashSessionToken(params.sessionId, prevAlpha),
  ]);

  try {
    await updateDoc(doc(db, 'sessions', params.sessionId), {
      currentStep: step,
      activeTokenHashes: [hCurrTotp, hPrevTotp],
      activeAlphaHashes: [hCurrAlpha, hPrevAlpha],
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `sessions/${params.sessionId}`);
  }

  return { step, totpCode: currTotp, alphaCode: currAlpha };
}

export async function endAttendanceSession(sessionId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'sessions', sessionId), {
      status: 'ended',
      endedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `sessions/${sessionId}`);
  }
}

export async function logSecurityFlag(params: {
  flagType: SecurityFlag['flagType'];
  sessionId: string;
  courseCode: string;
  lecturerUid: string;
  primaryStudentUid: string;
  primaryUccId: string;
  secondaryUccId?: string;
  deviceId: string;
  details: string;
}): Promise<void> {
  const flagId = makeUniqueId('flg');
  try {
    await setDoc(doc(db, 'securityFlags', flagId), {
      id: flagId,
      flagType: params.flagType,
      sessionId: params.sessionId.slice(0, 64),
      courseCode: params.courseCode.slice(0, 16),
      lecturerUid: params.lecturerUid.slice(0, 128),
      primaryStudentUid: params.primaryStudentUid,
      primaryUccId: params.primaryUccId.slice(0, 32),
      secondaryUccId: (params.secondaryUccId || '').slice(0, 32),
      deviceId: params.deviceId.slice(0, 64),
      details: params.details.slice(0, FIELD_LIMITS.flagDetails),
      status: 'open',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `securityFlags/${flagId}`);
  }
}

export interface StudentCheckinOutcome {
  ok: boolean;
  code:
    | 'SUCCESS'
    | 'ALREADY_CHECKED_IN'
    | 'SESSION_ENDED'
    | 'TOKEN_EXPIRED'
    | 'GEOFENCE_BLOCKED'
    | 'MOCK_GPS_BLOCKED'
    | 'DEVICE_MISMATCH'
    | 'DEVICE_COLLISION';
  message: string;
}

export async function submitStudentCheckin(params: {
  session: AttendanceSession;
  student: UserProfile;
  currentDeviceId: string;
  method: 'qr_totp' | 'alphanumeric';
  tokenEntered: string;
  geofence: GeofenceCheckResult;
  simulateBuddyDeviceOwnerUccId?: string;
}): Promise<StudentCheckinOutcome> {
  const { session, student, currentDeviceId, method, tokenEntered, geofence } = params;

  if (session.status !== 'active') {
    return { ok: false, code: 'SESSION_ENDED', message: 'This attendance session has already ended.' };
  }

  // 1. Check duplicate check-in
  const checkinId = `${session.id}__${student.uid}`;
  try {
    const existingCheckin = await getDoc(doc(db, 'checkins', checkinId));
    if (existingCheckin.exists()) {
      return {
        ok: false,
        code: 'ALREADY_CHECKED_IN',
        message: 'Your attendance is already recorded for this session.',
      };
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `checkins/${checkinId}`);
  }

  // 2. Hardware Device Binding & Buddy Check-In Guard
  if (session.deviceLockRequired) {
    if (params.simulateBuddyDeviceOwnerUccId) {
      await logSecurityFlag({
        flagType: 'device_collision',
        sessionId: session.id,
        courseCode: session.courseCode,
        lecturerUid: session.lecturerUid,
        primaryStudentUid: student.uid,
        primaryUccId: student.uccId,
        secondaryUccId: params.simulateBuddyDeviceOwnerUccId,
        deviceId: currentDeviceId,
        details: `Buddy check-in blocked: ${student.uccId} attempted check-in on device already bound to ${params.simulateBuddyDeviceOwnerUccId} during ${session.courseCode}.`,
      });
      return {
        ok: false,
        code: 'DEVICE_COLLISION',
        message: `Check-in blocked: Device ${currentDeviceId} is already bound to ${params.simulateBuddyDeviceOwnerUccId}. Both accounts have been flagged for department review.`,
      };
    }

    if (student.boundDeviceId !== currentDeviceId) {
      await logSecurityFlag({
        flagType: 'device_collision',
        sessionId: session.id,
        courseCode: session.courseCode,
        lecturerUid: session.lecturerUid,
        primaryStudentUid: student.uid,
        primaryUccId: student.uccId,
        secondaryUccId: '',
        deviceId: currentDeviceId,
        details: `Unrecognized device ${currentDeviceId} used by ${student.uccId} (expected bound device ${student.boundDeviceId}).`,
      });
      return {
        ok: false,
        code: 'DEVICE_MISMATCH',
        message: `This device (${currentDeviceId}) does not match your registered device (${student.boundDeviceId}). Submit a Device Change Request if you changed phones.`,
      };
    }

    // Verify global hardware binding registry to catch buddy login on shared phone
    try {
      const bindSnap = await getDoc(doc(db, 'deviceBindings', currentDeviceId));
      if (bindSnap.exists()) {
        const binding = bindSnap.data() as DeviceBinding;
        if (binding.ownerUid !== student.uid) {
          await logSecurityFlag({
            flagType: 'device_collision',
            sessionId: session.id,
            courseCode: session.courseCode,
            lecturerUid: session.lecturerUid,
            primaryStudentUid: student.uid,
            primaryUccId: student.uccId,
            secondaryUccId: binding.ownerUccId,
            deviceId: currentDeviceId,
            details: `Device collision: ${student.uccId} attempted session check-in on phone bound to ${binding.ownerUccId}.`,
          });
          return {
            ok: false,
            code: 'DEVICE_COLLISION',
            message: `Blocked: This hardware device is bound to ${binding.ownerUccId}. Both accounts have been flagged.`,
          };
        }
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, `deviceBindings/${currentDeviceId}`);
    }
  }

  // 3. Mock-GPS & Campus Polygon Geofence Verification
  if (geofence.mockLocationSuspected) {
    await logSecurityFlag({
      flagType: 'mock_gps',
      sessionId: session.id,
      courseCode: session.courseCode,
      lecturerUid: session.lecturerUid,
      primaryStudentUid: student.uid,
      primaryUccId: student.uccId,
      deviceId: currentDeviceId,
      details: `Mock GPS rejected at ${session.venueName}: ${geofence.mockReasons.join('; ')}.`,
    });
    return {
      ok: false,
      code: 'MOCK_GPS_BLOCKED',
      message: `Mock location detected (${geofence.mockReasons[0]}). Disable GPS spoofing apps to check in.`,
    };
  }

  if (session.geofenceRequired && !geofence.verifiedInside) {
    await logSecurityFlag({
      flagType: 'geofence_breach',
      sessionId: session.id,
      courseCode: session.courseCode,
      lecturerUid: session.lecturerUid,
      primaryStudentUid: student.uid,
      primaryUccId: student.uccId,
      deviceId: currentDeviceId,
      details: `Student located ${geofence.distanceMeters}m from ${session.venueName} (outside hall geofence boundary).`,
    });
    return {
      ok: false,
      code: 'GEOFENCE_BLOCKED',
      message: `Outside ${session.venueName} boundary (${geofence.distanceMeters}m away). Move inside the lecture hall to check in.`,
    };
  }

  // 4. Cryptographic TOTP / Rotating Alphanumeric Hash Validation (Anti-WhatsApp-Photo)
  const normalizedToken = tokenEntered.trim().toUpperCase();
  const formattedAlpha =
    method === 'alphanumeric' && !normalizedToken.includes('-') && normalizedToken.length === 6
      ? `${normalizedToken.slice(0, 3)}-${normalizedToken.slice(3, 6)}`
      : normalizedToken;

  const candidateHash = await hashSessionToken(session.id, formattedAlpha);
  const validPool = method === 'qr_totp' ? session.activeTokenHashes : session.activeAlphaHashes;

  if (!validPool.includes(candidateHash)) {
    await logSecurityFlag({
      flagType: 'expired_token',
      sessionId: session.id,
      courseCode: session.courseCode,
      lecturerUid: session.lecturerUid,
      primaryStudentUid: student.uid,
      primaryUccId: student.uccId,
      deviceId: currentDeviceId,
      details: `Expired or invalid ${method === 'qr_totp' ? 'TOTP QR' : 'rotating'} token rejected (possible forwarded screenshot).`,
    });
    return {
      ok: false,
      code: 'TOKEN_EXPIRED',
      message: `Token expired or invalid. Tokens rotate every ${session.totpIntervalSec} seconds—scan the live screen directly.`,
    };
  }

  // 5. Atomic Batch Write: Create Check-In + Increment Session Headcount
  const batch = writeBatch(db);
  batch.set(doc(db, 'checkins', checkinId), {
    id: checkinId,
    sessionId: session.id,
    courseId: session.courseId,
    courseCode: session.courseCode,
    lecturerUid: session.lecturerUid,
    studentUid: student.uid,
    studentName: student.displayName,
    uccIndexNumber: student.uccId,
    deviceId: currentDeviceId,
    checkInMethod: method,
    verifiedStatus: 'verified',
    distanceMeters: geofence.distanceMeters,
    venueId: session.venueId,
    withinGeofence: geofence.verifiedInside,
    mockLocationSuspected: false,
    overrideReason: '',
    offlineSignedAt: 0,
    offlineCodeEntered: '',
    offlineSignature: '',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.update(doc(db, 'sessions', session.id), {
    attendeeCount: increment(1),
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    return {
      ok: true,
      code: 'SUCCESS',
      message: `Verified in ${session.venueName} (${geofence.distanceMeters}m from hall center).`,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `checkins/${checkinId}`);
  }
}

export async function syncOfflineQueuedCheckin(item: OfflineQueuedCheckin): Promise<boolean> {
  const checkinId = `${item.sessionId}__${item.studentUid}`;
  const checkinRef = doc(db, 'checkins', checkinId);
  try {
    const existing = await getDoc(checkinRef);
    if (existing.exists()) {
      return true;
    }
    const sessSnap = await getDoc(doc(db, 'sessions', item.sessionId));
    if (!sessSnap.exists()) {
      return false;
    }
    const session = sessSnap.data() as AttendanceSession;

    // Check if the cached code is still within the live active window for immediate verification
    const formattedCode =
      !item.codeEntered.includes('-') && item.codeEntered.trim().length === 6
        ? `${item.codeEntered.trim().toUpperCase().slice(0, 3)}-${item.codeEntered.trim().toUpperCase().slice(3, 6)}`
        : item.codeEntered.trim().toUpperCase();
    const tokenHash = await hashSessionToken(item.sessionId, formattedCode);
    const liveMatch =
      session.status === 'active' &&
      (session.activeAlphaHashes.includes(tokenHash) || session.activeTokenHashes.includes(tokenHash));

    const batch = writeBatch(db);
    batch.set(checkinRef, {
      id: checkinId,
      sessionId: item.sessionId,
      courseId: item.courseId,
      courseCode: item.courseCode,
      lecturerUid: item.lecturerUid,
      studentUid: item.studentUid,
      studentName: item.studentName,
      uccIndexNumber: item.uccIndexNumber,
      deviceId: item.deviceId,
      checkInMethod: 'offline_cached',
      verifiedStatus: liveMatch ? 'verified' : 'pending_offline_verify',
      distanceMeters: item.distanceMeters,
      venueId: item.venueId,
      withinGeofence: item.withinGeofence,
      mockLocationSuspected: item.mockLocationSuspected,
      overrideReason: '',
      offlineSignedAt: item.signedAtMs,
      offlineCodeEntered: formattedCode.slice(0, 24),
      offlineSignature: item.signature.slice(0, 128),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    if (session.status === 'active') {
      batch.update(doc(db, 'sessions', item.sessionId), {
        attendeeCount: increment(1),
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();
    return true;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `checkins/${checkinId}`);
  }
}

export async function verifyOfflineCheckinByLecturer(params: {
  checkin: CheckinRecord;
  session: AttendanceSession;
}): Promise<{ verified: boolean; message: string }> {
  const secret = await fetchSessionSecret(params.session.id);
  if (!secret) {
    return { verified: false, message: 'Session cryptographic secret could not be retrieved.' };
  }
  const isValid = await verifyHistoricalOfflineCode({
    totpSecret: secret,
    intervalSec: params.session.totpIntervalSec,
    signedAtMs: params.checkin.offlineSignedAt,
    codeEntered: params.checkin.offlineCodeEntered,
  });

  if (!isValid) {
    return {
      verified: false,
      message: `Code "${params.checkin.offlineCodeEntered}" does not match TOTP step for timestamp ${new Date(params.checkin.offlineSignedAt).toLocaleTimeString()}.`,
    };
  }

  try {
    await updateDoc(doc(db, 'checkins', params.checkin.id), {
      verifiedStatus: 'verified',
      updatedAt: serverTimestamp(),
    });
    return {
      verified: true,
      message: `Cryptographically verified offline check-in for ${params.checkin.uccIndexNumber}.`,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `checkins/${params.checkin.id}`);
  }
}

export async function recordManualOverride(params: {
  session: AttendanceSession;
  uccIndexNumber: string;
  studentName: string;
  reason: string;
}): Promise<void> {
  const cleanIndex = params.uccIndexNumber.trim().toUpperCase();
  if (!UCC_ID_REGEX.test(cleanIndex)) {
    throw new Error('Invalid UCC Index Number (expected format e.g. PS/CSC/22/0042).');
  }
  const syntheticUid = `manual_${sanitizeId(cleanIndex)}`;
  const checkinId = `${params.session.id}__${syntheticUid}`;
  const batch = writeBatch(db);

  batch.set(doc(db, 'checkins', checkinId), {
    id: checkinId,
    sessionId: params.session.id,
    courseId: params.session.courseId,
    courseCode: params.session.courseCode,
    lecturerUid: params.session.lecturerUid,
    studentUid: syntheticUid,
    studentName: params.studentName.trim().slice(0, FIELD_LIMITS.displayName),
    uccIndexNumber: cleanIndex,
    deviceId: 'MANUAL-OVERRIDE',
    checkInMethod: 'manual_override',
    verifiedStatus: 'manual',
    distanceMeters: 0,
    venueId: params.session.venueId,
    withinGeofence: true,
    mockLocationSuspected: false,
    overrideReason: params.reason.trim().slice(0, FIELD_LIMITS.overrideReason),
    offlineSignedAt: 0,
    offlineCodeEntered: '',
    offlineSignature: '',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  if (params.session.status === 'active') {
    batch.update(doc(db, 'sessions', params.session.id), {
      attendeeCount: increment(1),
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `checkins/${checkinId}`);
  }
}

export async function submitDeviceChangeRequest(params: {
  student: UserProfile;
  newDeviceId: string;
  newDeviceLabel: string;
  reason: string;
}): Promise<string> {
  const requestId = makeUniqueId('dcr');
  try {
    await setDoc(doc(db, 'deviceChangeRequests', requestId), {
      id: requestId,
      studentUid: params.student.uid,
      studentName: params.student.displayName,
      uccIndexNumber: params.student.uccId,
      oldDeviceId: params.student.boundDeviceId,
      newDeviceId: params.newDeviceId,
      newDeviceLabel: params.newDeviceLabel.slice(0, FIELD_LIMITS.deviceLabel),
      reason: params.reason.trim().slice(0, FIELD_LIMITS.deviceChangeReason),
      status: 'pending',
      reviewedByUid: '',
      reviewNote: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return requestId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `deviceChangeRequests/${requestId}`);
  }
}

export async function adjudicateDeviceChangeRequest(params: {
  request: DeviceChangeRequest;
  adminUid: string;
  decision: 'approved' | 'rejected';
  reviewNote: string;
}): Promise<void> {
  const batch = writeBatch(db);
  batch.update(doc(db, 'deviceChangeRequests', params.request.id), {
    status: params.decision,
    reviewedByUid: params.adminUid,
    reviewNote: params.reviewNote.trim().slice(0, FIELD_LIMITS.reviewNote),
    updatedAt: serverTimestamp(),
  });

  if (params.decision === 'approved') {
    batch.update(doc(db, 'users', params.request.studentUid), {
      boundDeviceId: params.request.newDeviceId,
      deviceLabel: params.request.newDeviceLabel,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'deviceBindings', params.request.newDeviceId), {
      deviceId: params.request.newDeviceId,
      ownerUid: params.request.studentUid,
      ownerUccId: params.request.uccIndexNumber,
      deviceLabel: params.request.newDeviceLabel,
      boundAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `deviceChangeRequests/${params.request.id}`);
  }
}

export async function resolveSecurityFlag(flagId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'securityFlags', flagId), {
      status: 'resolved',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `securityFlags/${flagId}`);
  }
}

export async function updateUserRoleOrFlag(params: {
  targetUid: string;
  role?: UserRole;
  isFlagged?: boolean;
}): Promise<void> {
  const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (params.role !== undefined) payload.role = params.role;
  if (params.isFlagged !== undefined) payload.isFlagged = params.isFlagged;
  try {
    await updateDoc(doc(db, 'users', params.targetUid), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${params.targetUid}`);
  }
}
