# Database and D1 guide

## Sources of truth

- [Root migrations](../../db/migrations/) define the tracked D1 schema changes; Wrangler points to this directory in [workers/api/wrangler.toml](../../workers/api/wrangler.toml).
- Worker source and tests define current query behavior. Inspect both before changing schema.
- [Seed utilities](../../db/seed/) and exports provide development/import data; they do not replace migrations or define the schema.
- There is also a radio migration under `db/migrations/radio/`. It is outside the configured root migrations directory; do not assume Wrangler applies it. Resolve migration strategy before operationalizing radio storage.

## String special and public site message

The singleton `site_settings` row holds the public message and one manually maintained string special, updated as needed each month. Migration `0016_monthly_string_special.sql` adds the special title, optional details, listed and special prices in integer USD cents, and a visibility flag. Migration `0017_monthly_string_special_subtitle.sql` adds a separate optional setup subtitle. The Worker exposes both settings from the public `GET /api/site-settings` endpoint. Admin `PUT` requests update either the message fields or the `monthlySpecial` object independently, so saving one panel does not replace the other.

For a visible special, the title must be present, the listed price must be greater than zero, and the special price must be lower than the listed price. The Worker derives the whole-number percent-off value from those prices; it is not separately stored or editable. The public homepage presents compact information in this order: title, small uppercase setup subtitle, prices, then optional details. Desktop shows this inline; mobile shows a title/price summary and the info button opens the full content in a keyboard-operable modal dialog.

**Security limitation:** This feature continues to use the existing `validateAdminSession()` check on settings writes. When `SESSION_SECRET` is configured, that function currently accepts any non-empty bearer token or session cookie rather than validating a signed or stored session. This inherited authorization gap is not fixed by this feature; do not treat the public-settings write route as securely admin-protected until that is addressed.

## Inventory consumption history

`inventory_consumption.inventory_id` references `inventory.id` without cascading deletion. Inventory items with consumption history cannot be hard-deleted: the API returns HTTP 409 with an actionable message, and the admin UI displays that message. Keep the inventory row to preserve the relationship and history; do not delete consumption rows to force removal. If inventory retirement is needed, design archiving/soft deletion as a separate data-model change.

## Schema change workflow

1. Inspect existing migrations, migration metadata/sequence, Worker queries, and tests.
2. Add a new migration for a schema change. Never edit an already-applied migration to change production history.
3. Update Worker logic and tests in the same change; update API/UI data-contract docs if the contract changed.
4. Review the exact Wrangler command and target. Local and remote operations are different. Remote D1 writes, deployment, destructive changes, and migrations require explicit user authorization.
5. Validate locally where safe and report the database target and checks performed. Do not claim a migration ran unless execution confirmed it.

Root scripts include `yarn setup:local`, which applies the site-settings SQL file locally, and workspace scripts for local/remote migrations. The full historical migration set may not apply cleanly to an already-seeded local database; inspect current state and migration history before running. Never infer that a command named `d1:migrate` is remote: read its script first.

## Seed data

Review generated SQL and source data before executing it, especially because exports may contain personal information. Do not include real customer data in docs, prompts, test fixtures, or logs. Prefer anonymized fixtures for tests. Use local databases for development unless remote access is explicitly required and authorized.
