# MEDISOL deployment decision

**Decision:** the current product is a single-device, offline-first app for one pharmacy location.

## Operating model

- One designated computer or tablet is the pharmacy's source of truth for inventory, batches, invoices, and returns.
- Cashiers and managers use separate accounts on that device and browser profile.
- Network access is optional during daily work. It is needed to install or update the app and to refresh the bundled drug catalog.
- Backups are written to a folder chosen by the owner where the browser supports automatic folder access. Other browsers use manual JSON export. The owner should keep that folder on storage that survives loss of the device, such as a synced drive or removable backup drive.
- A second device is a separate database. Staff must not expect its stock or sales to update from the designated device.

## Why this is the current scope

The app stores pharmacy records in browser IndexedDB and supports offline sales. Making multiple devices writable would require conflict handling for stock deductions, batch expiry, invoice returns, and duplicate transactions. Copying or synchronizing local database files would not safely solve those conflicts.

## Requirements before multi-device deployment

If pharmacies need simultaneous workstations, move to a pharmacy-scoped central data service with authenticated devices and server-authoritative stock transactions. Preserve offline checkout through a deliberate queue and reconciliation flow, with idempotent invoice IDs and an audit trail. Define backup retention, restore ownership, and access controls before enabling that mode.

Until those requirements are designed, MEDISOL should be deployed as one canonical device per pharmacy location.
