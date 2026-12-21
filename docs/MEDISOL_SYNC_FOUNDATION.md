# MEDISOL Sync Foundation — Architecture Audit

Branch: `feature/medisol-sync-foundation`
Baseline: `main` at the time this branch was created.

## Product modes

- **Local:** current single-device, offline-first behavior remains the default. No cloud account is required.
- **Sync:** the same local-first application is linked to one pharmacy workspace. Each device keeps a Dexie database and exchanges durable operations with a central service when online.

Do not enable multi-device writes until the server-side transaction and reconciliation rules are implemented and tested.

## Existing foundations confirmed

- React 18, TypeScript, Vite, PWA, Dexie 3.
- IndexedDB database currently named `PharmacyDB`, schema version 10.
- UUID string IDs are already used for drugs and sale lines.
- Stock is represented by batches; `Drug.stock` is refreshed as a derived summary.
- `recordSales` writes invoice lines, invoice header, and batch deductions in one Dexie transaction.
- Returns are represented in `saleReturns` and restore original batch allocations where possible.
- PWA updates use prompt mode, which avoids reloading during checkout.
- Existing review reports passing type-check, tests, and production build for the reviewed baseline. Re-run all checks after implementation.

## Gaps before Sync mode

1. No durable installation/device identity.
2. No pharmacy/workspace identity or membership model.
3. No outbox/inbox or operation idempotency protocol.
4. No server-side tenant isolation or authenticated device registration.
5. Existing business mutations do not emit sync operations.
6. Local PIN users are browser-local and must not be copied to the cloud as PIN hashes.
7. Current backup/restore is a local full-data import/export flow; cloud sync must not be implemented by copying IndexedDB snapshots.
8. Simultaneous offline sales can oversell shared stock. This requires an explicit policy; a later sync cannot retroactively prevent two offline devices from selling the same last units.

## Mutation inventory to cover

Business data mutations are currently concentrated in `src/utils/dbOperations.ts`:

- `addDrug`
- `updateDrug`
- `receiveDrugBatch`
- `deleteDrug`
- `recordSales` / `recordSale`
- `returnSaleTransaction` / `voidSale`
- `importData` and `clearAllData` (administrative local restore/reset paths)

Other local-only data:
- `users` and PIN/recovery settings in `src/services/userService.ts`
- `backupTargets` in `src/services/automaticBackup.ts`
- static drug catalog loaded by `src/services/catalogLoader.ts`

The first sync release should explicitly decide which settings are pharmacy-scoped and which remain device-local.

## Proposed local foundation

Add a versioned Dexie migration (next schema version) for:

- `appMeta`: stable installation ID, mode (`local` or `sync`), and optional linked pharmacy ID.
- `syncOutbox`: operation ID, entity/aggregate type, aggregate ID, payload, creation time, status, retry count, and last error.
- `syncCursor`: last successfully applied server sequence/cursor per linked pharmacy.

Keep these records separate from pharmacy PIN users and backup folder handles. Generate the installation ID once and never regenerate it during ordinary app startup or update.

Do not add a cloud SDK or start network sync in this foundation migration.

## Sync protocol constraints

- Each operation has a globally unique idempotency key.
- A complete sale invoice is one logical operation containing its header, lines, and stock/batch effects.
- A return is a separate immutable operation referencing the original invoice.
- Batch receipt and product metadata changes are explicit operations.
- The server validates membership, device registration, and pharmacy scope for every write.
- The server stores an immutable operation/audit record and applies stock effects transactionally.
- Pull uses a monotonic server cursor; client clocks are not trusted for conflict ordering.
- Replays are safe: sending the same operation more than once must not duplicate a sale or stock deduction.
- Conflict handling must be visible to the pharmacist and must never silently discard an invoice.

## Offline stock policy decision required before launch

Two offline devices can each sell the last unit before either reconnects. Initial Sync beta should therefore:
- allow offline checkout only under a clearly displayed provisional-stock policy;
- reconcile server-side stock atomically on upload;
- flag shortages for manager review without deleting or rewriting the invoice;
- consider per-device stock reservations/allocations or online authorization for strict stock guarantees in a later release.

## Implementation sequence

1. Add and test local metadata/outbox/cursor tables with a safe Dexie migration.
2. Add typed operation contracts and unit tests for enqueueing within the same local transaction as each business mutation.
3. Add Supabase schema, authentication, row-level security, and server-side RPCs only after the local operation contract is stable.
4. Implement push/pull with idempotency, cursoring, retries, and reconciliation.
5. Pilot with two test devices and simulated disconnect/reconnect scenarios.
6. Add license and subscription enforcement only after Sync reliability is demonstrated.

## Files inspected

- `src/db/index.ts`
- `src/utils/dbOperations.ts`
- `src/pages/SalesPage.tsx`
- `src/pages/InventoryPage.tsx`
- `src/pages/RestockPage.tsx`
- `src/pages/DrugFormPage.tsx`
- `src/services/userService.ts`
- `src/contexts/AuthContext.tsx`
- `src/services/automaticBackup.ts`
- `src/utils/backupReminder.ts`
- `src/utils/id.ts`
- `vite.config.ts`
- `DEPLOYMENT_DECISION.md`
- `REVIEW.md`
