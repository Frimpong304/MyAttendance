# MyAttendance

**Anti-spoof smart lecture attendance Progressive Web App (PWA) built for the University of Cape Coast (UCC).**

Created by **Paul Kissi Frimpong**.

MyAttendance eliminates forwarded WhatsApp QR screenshots, off-campus GPS spoofing, and buddy check-ins across UCC lecture venues while remaining installable on any smartphone with offline-resilient fallback support.

---

## Core Anti-Spoofing & Campus Features

- **Dynamic TOTP QR Codes (10s / 15s Rotation)**  
  Generates RFC 6238-compatible HMAC-SHA1 tokens directly in the browser via the Web Crypto API. The lecturer's screen publishes only non-reversible SHA-256 hashes of the current and previous time steps while keeping the session secret strictly isolated to the lecturer. Any QR photo shared to a WhatsApp group expires before an absent student can scan it.
- **UCC Campus Polygon Geofencing & Mock-GPS Guard**  
  Maps GPS polygon perimeters and radii for major UCC lecture venues:
  - **CALC** — Central Auditorium & Lecture Complex
  - **LT** — Lecture Theatre Complex (New Site)
  - **Science Complex** — School of Physical & Biological Sciences
  - **G-Block** — Old Site Academic Block G
  - **Sam Jonah Library** — Seminar Wing
  - **CAALT** — C.A. Ackah Lecture Theatre
  - **NLT** — New Lecture Theatre
  Runs ray-casting point-in-polygon and Haversine checks against the Browser Geolocation API alongside heuristics to catch synthetic accuracy and impossible teleportation speeds.
- **Hardware Device Binding**  
  Binds each student's UCC account to a deterministic device fingerprint (`UCC-DEV-...`) on first registration. If a second account attempts to check in from the same phone, the check-in is blocked and both accounts are logged in the security audit queue.
- **Offline-Resilient Fallback**  
  In halls with weak cellular coverage, lecturers display a synchronized rotating 6-character alphanumeric code (e.g., `K7M-49P`). Students offline can cache a cryptographically signed local attendance receipt that automatically syncs once connectivity returns for historical TOTP verification by the lecturer.

---

## Role-Based Dashboards

| Role | Capabilities |
| :--- | :--- |
| **Lecturer Console** | One-click session launch, fullscreen projector QR mode, live headcount ticker, manual override for students with dead phones, historical offline check-in verification, and one-click Excel-compatible CSV grading exports. |
| **Student Check-In** | Rear-camera QR scanning (`html5-qrcode`), rotating alphanumeric fallback input, live UCC geofence verification, offline check-in queue & auto-sync, semester attendance percentages per course with automated **75% minimum exam-eligibility warnings**, and device-change requests. |
| **Department / Admin** | Course-level turnout analytics, one-click approval/rejection queue for legitimate student phone replacements, anti-spoof security incident audit log, and UCC user role management. |

---

## UCC Identity & MYUCC / OSIS Readiness

- Validates official UCC student index formats (e.g., `PS/CSC/22/0001`) and staff IDs (`UCC/STF/0104`).
- Authentication is abstracted behind an `IdentityProviderAdapter` interface (`src/lib/firebase.ts`) so Google Auth can be swapped with UCC's centralized MYUCC / OSIS SAML 2.0 or OIDC SSO without modifying UI or database schemas.

---

## Tech Stack

- **Frontend / PWA**: React 19, TypeScript, Vite, Tailwind CSS v4, `vite-plugin-pwa` (Workbox)
- **Database & Auth**: Firebase Authentication + Cloud Firestore (with hardened `firestore.rules`)
- **Cryptography & QR**: Browser Web Crypto API (HMAC-SHA1 TOTP + SHA-256), `qrcode`, `html5-qrcode`
- **Geolocation**: Browser Geolocation API + custom ray-casting polygon & Haversine engine

---

## Local Setup

### Prerequisites
- Node.js 20+ (or Bun)
- A Firebase project with **Google Authentication** and **Cloud Firestore** enabled

### 1. Install Dependencies
```bash
npm install
```

### 2. Configure Firebase
Provide your Firebase web app configuration in `firebase-applet-config.json` at the project root:
```json
{
  "projectId": "your-firebase-project-id",
  "appId": "your-web-app-id",
  "apiKey": "your-web-api-key",
  "authDomain": "your-project.firebaseapp.com",
  "firestoreDatabaseId": "(default)",
  "storageBucket": "your-project.firebasestorage.app",
  "messagingSenderId": "your-sender-id"
}
```
Deploy the included `firestore.rules` to your Firestore database and update the initial administrator email in `firestore.rules` and `src/types/attendance.ts` before deploying to production.

### 3. Run Development Server
```bash
npm run dev
```
The app runs at `http://localhost:3000`.

### 4. Type-Check, Lint Rules, and Build
```bash
npm run lint
npx eslint firestore.rules
npm run build
```

---

## Project Structure

```text
├── public/                     # PWA icons (192px, 512px, maskable, Apple touch icon, SVG)
├── src/
│   ├── components/             # Role dashboards, QR scanner, campus polygon map, PWA prompts
│   ├── hooks/                  # usePWAInstall, useOnlineStatus
│   ├── lib/                    # Firebase SDK, TOTP crypto, UCC venues, device fingerprint, CSV export
│   ├── types/                  # Synchronized TypeScript schemas & regex validation limits
│   ├── App.tsx                 # Multi-role workspace shell & live Firestore subscriptions
│   └── main.tsx                # App entry point & PWA service worker registration
├── firestore.rules             # Hardened role- and attribute-based Firestore security rules
├── firebase-blueprint.json     # Schema blueprint for Firestore entities & collections
├── security_spec.md            # Security invariants & adversarial payload specification
└── vite.config.ts              # Vite + VitePWA Workbox configuration
```

---

## License

Released under the [MIT License](LICENSE).  
Copyright (c) 2026 **Paul Kissi Frimpong**.
