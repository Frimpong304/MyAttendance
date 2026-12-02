import type { Timestamp } from 'firebase/firestore';

export type UserRole = 'student' | 'lecturer' | 'admin';
export type SessionStatus = 'active' | 'ended';
export type CheckInMethod = 'qr_totp' | 'alphanumeric' | 'offline_cached' | 'manual_override';
export type VerifiedStatus = 'verified' | 'pending_offline_verify' | 'manual';
export type DeviceRequestStatus = 'pending' | 'approved' | 'rejected';
export type SecurityFlagType = 'device_collision' | 'mock_gps' | 'geofence_breach' | 'expired_token';
export type SecurityFlagStatus = 'open' | 'resolved';

// Verbatim patterns & maxLength constraints synchronized with firebase-blueprint.json & firestore.rules
export const UCC_ID_REGEX = /^([A-Z]{2,3}\/[A-Z]{3,4}\/[0-9]{2}\/[0-9]{4}|UCC\/(STF|ADM)\/[0-9]{3,5})$/;
export const UCC_STUDENT_INDEX_REGEX = /^[A-Z]{2,3}\/[A-Z]{3,4}\/[0-9]{2}\/[0-9]{4}$/;
export const COURSE_CODE_REGEX = /^[A-Z]{3} [0-9]{3}[A-Z]?$/;
export const VALID_DOC_ID_REGEX = /^[a-zA-Z0-9_-]+$/;

export const FIELD_LIMITS = {
  displayName: 100,
  uccId: 32,
  department: 80,
  programme: 100,
  deviceLabel: 80,
  courseTitle: 120,
  overrideReason: 200,
  deviceChangeReason: 300,
  reviewNote: 200,
  flagDetails: 300,
} as const;

export const BOOTSTRAPPED_ADMIN_EMAIL = 'paulfrimpong304@gmail.com';

export interface UserProfile {
  uid: string;
  displayName: string;
  role: UserRole;
  uccId: string;
  department: string;
  programme: string;
  boundDeviceId: string;
  deviceLabel: string;
  isFlagged: boolean;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface Course {
  id: string;
  code: string;
  title: string;
  department: string;
  lecturerUid: string;
  lecturerName: string;
  semester: string;
  minAttendancePct: number;
  totalSessions: number;
  enrolledCount: number;
  isActive: boolean;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface AttendanceSession {
  id: string;
  courseId: string;
  courseCode: string;
  courseTitle: string;
  lecturerUid: string;
  lecturerName: string;
  venueId: string;
  venueName: string;
  status: SessionStatus;
  totpIntervalSec: 10 | 15;
  currentStep: number;
  activeTokenHashes: string[];
  activeAlphaHashes: string[];
  geofenceRequired: boolean;
  deviceLockRequired: boolean;
  attendeeCount: number;
  startedAt: Timestamp | null;
  endedAt?: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface CheckinRecord {
  id: string;
  sessionId: string;
  courseId: string;
  courseCode: string;
  lecturerUid: string;
  studentUid: string;
  studentName: string;
  uccIndexNumber: string;
  deviceId: string;
  checkInMethod: CheckInMethod;
  verifiedStatus: VerifiedStatus;
  distanceMeters: number;
  venueId: string;
  withinGeofence: boolean;
  mockLocationSuspected: boolean;
  overrideReason: string;
  offlineSignedAt: number;
  offlineCodeEntered: string;
  offlineSignature: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface DeviceBinding {
  deviceId: string;
  ownerUid: string;
  ownerUccId: string;
  deviceLabel: string;
  boundAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface DeviceChangeRequest {
  id: string;
  studentUid: string;
  studentName: string;
  uccIndexNumber: string;
  oldDeviceId: string;
  newDeviceId: string;
  newDeviceLabel: string;
  reason: string;
  status: DeviceRequestStatus;
  reviewedByUid: string;
  reviewNote: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface SecurityFlag {
  id: string;
  flagType: SecurityFlagType;
  sessionId: string;
  courseCode: string;
  lecturerUid: string;
  primaryStudentUid: string;
  primaryUccId: string;
  secondaryUccId: string;
  deviceId: string;
  details: string;
  status: SecurityFlagStatus;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface OfflineQueuedCheckin {
  localId: string;
  sessionId: string;
  courseId: string;
  courseCode: string;
  lecturerUid: string;
  venueId: string;
  venueName: string;
  studentUid: string;
  studentName: string;
  uccIndexNumber: string;
  deviceId: string;
  codeEntered: string;
  signedAtMs: number;
  distanceMeters: number;
  withinGeofence: boolean;
  mockLocationSuspected: boolean;
  signature: string;
}

export const UCC_DEPARTMENTS = [
  'Computer Science & Information Technology',
  'Mathematics & Statistics',
  'Physics',
  'Molecular Biology & Biotechnology',
  'Accounting & Finance',
  'Economics',
  'English & Communication Studies',
  'Education & Psychology',
  'Medicine & Health Sciences',
] as const;
