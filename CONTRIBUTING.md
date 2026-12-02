# Contributing to MyAttendance

Thank you for your interest in improving **MyAttendance** for the University of Cape Coast community.

## Getting Started

1. Fork the repository and create a feature branch from `main`:
   ```bash
   git checkout -b feat/your-feature-name
   ```
2. Install dependencies:
   ```bash
   npm install
   ```
3. Run the development server:
   ```bash
   npm run dev
   ```

## Guidelines

- **Type Safety**: Ensure `npm run lint` (`tsc --noEmit`) passes with zero errors.
- **Firestore Security Rules**: Any schema change must update `firebase-blueprint.json`, `firestore.rules`, and pass `npx eslint firestore.rules`.
- **Anti-Spoof Integrity**: Do not weaken TOTP expiration windows, campus geofence polygon validation, or device-binding checks.
- **Venue Coordinates**: When adding new UCC lecture halls to `src/lib/uccVenues.ts`, verify WGS84 polygon coordinates on campus and include realistic hall capacities and radii.
- **PWA Compliance**: Keep mobile touch targets at least `44x44px` and ensure offline fallback flows remain functional without network access.

## Submitting Changes

1. Run verification checks before opening a pull request:
   ```bash
   npm run lint
   npx eslint firestore.rules
   npm run build
   ```
2. Open a pull request using the repository's pull request template with a clear summary of your changes and test steps.
