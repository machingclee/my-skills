# Multi-format import & reverse export conventions

## 1. Sequences of SQL files → DrawDB JSON

`scripts/from-sql.mjs` accepts a directory or multiple `.sql` files and sorts
them before replaying:

- **Flyway**: `V0__baseline.sql`, `V1__...`, `V2__...`, `V10__...` — sorted
  numerically by version tuple (never lexicographically).
- **Prisma migrations**: `migrations/YYYYMMDDHHMMSS_name/migration.sql` —
  sorted chronologically by folder prefix.
- **Numbered SQL**: `001_init.sql`, `002_alter.sql` — natural numeric sort.

Statements replayed into the effective schema state:

- `CREATE TABLE` (parsed with DrawDB Local's dialect parsers)
- `DROP TABLE`, `RENAME TABLE`, `ALTER TABLE ... RENAME TO`
- `ALTER TABLE` actions: `ADD [COLUMN]`, `MODIFY [COLUMN]`, `CHANGE [COLUMN]`,
  `ALTER [COLUMN]` (`TYPE`, `SET/DROP NOT NULL`, `SET/DROP DEFAULT`),
  `RENAME COLUMN`, `DROP [COLUMN]`
- `ALTER TABLE` constraints: `ADD/DROP FOREIGN KEY`, `ADD/DROP PRIMARY KEY`,
  `ADD/DROP UNIQUE`, `ADD/DROP INDEX`, `DROP CONSTRAINT`
- `CREATE [UNIQUE] INDEX`, `DROP INDEX`
- `CREATE TYPE ... AS ENUM`, `ALTER TYPE ... ADD VALUE`

Any complex or unrecognized statement emits a warning with filename and snippet
so you can inspect `--spec-out` and patch before layout.

## 2. DrawDB JSON → SQL

### Full DDL (`to-sql.mjs`)

- Filters `relationships` to foreign keys (`!r.kind || r.kind === "fk"`) so UML
  class relations never emit broken `ADD FOREIGN KEY()` clauses.
- Normalizes generic/cross-dialect types (`INT` → `INTEGER`, `VARCHAR` default
  size `255` in MySQL, etc.) before calling DrawDB Local's `exportSQL()`.

### New incremental migration SQL file (`to-sql.mjs --diff`)

When the project maintains a sequence of SQL files (such as Flyway):

1. **Never edit an already-applied migration script.**
2. Pass `--diff <migrations-dir>` (or `--diff <previous-diagram.json>`):
   `to-sql.mjs` replays the existing SQL sequence into a baseline diagram,
   canonicalizes tables/columns/FKs by logical name, and runs DrawDB Local's
   `deepDiff` + `generateMigrationSQL`.
3. Inspect the emitted SQL and fix dialect nuances if needed:
   - MySQL `MODIFY COLUMN` must restate the full column definition (type,
     size, `UNSIGNED`, `NOT NULL`, `DEFAULT`) so attributes are not silently
     dropped.
   - Ensure no `USE <schema>;` statement appears in Flyway scripts.
   - Order `CREATE TABLE` before `ALTER TABLE ... ADD CONSTRAINT FOREIGN KEY`,
     and drop referencing FKs before dropping a referenced table/column.
4. Pick the next version number (e.g., `V5__<snake_description>.sql`) and
   confirm the filename + any `DROP` statements with the user before saving.

## 3. Prisma `schema.prisma` ↔ DrawDB JSON

### Author's Prisma conventions

Aligned with `db--prisma-migration` and `db--drawio-schema-design`:

- **Naming**: `snake_case` models and columns matching physical SQL names. Copy
  existing spellings verbatim (including historical typos). Use `@@map` only
  when the Prisma model name differs from the physical table name.
- **Prisma 7 datasource**: `datasource db { provider = "mysql" | "postgresql" }`
  with **no** `url = env("DATABASE_URL")` (URL lives in `prisma.config.ts`).
  Only include `url =` if the existing project is on Prisma 6 or earlier.
- **MySQL timestamps & PKs**:
  ```prisma
  id            Int    @id @default(autoincrement())
  created_at    BigInt @default(dbgenerated("(UNIX_TIMESTAMP(UTC_TIMESTAMP(3)) * 1000)"))
  created_at_hk String @default(dbgenerated("(DATE_FORMAT(UTC_TIMESTAMP() + INTERVAL 8 HOUR, '%Y-%m-%d %H:%i:%s'))"))
  ```
- **PostgreSQL timestamps & PKs**:
  ```prisma
  id            String @id @default(dbgenerated("ulid_as_uuid()")) @db.Uuid
  created_at    Float  @default(dbgenerated("gen_created_at()"))
  created_at_hk String @default(dbgenerated("gen_created_at_hk_timestr()"))
  ```
- **Enums**: Avoid generic enum names like `type` or `status`; qualify them
  (e.g., `annotation_type`, `upload_status`, or `<table_field>`).
- **Relations & class links**:
  - Foreign-key cardinality on the diagram is `many_to_one` (crow's foot) or
    `none` (plain arrow). Import sets `none` when the referencing field is
    `@unique` / `@@unique` or is the whole primary key, and `many_to_one`
    otherwise. Export does not read cardinality: `@unique` comes from the
    field and from unique constraints, and the back-relation is a list unless
    that uniqueness makes it one-to-one.
  - One FK association per `@relation(fields: [...], references: [...])`.
  - Multiple FKs between the same two models (or self-relations) require
    explicit `@relation("...")` disambiguation names on both sides.
  - **Do not turn a composition diamond into `onDelete: Cascade`** unless the
    FK relationship explicitly specifies `deleteConstraint: "Cascade"` (or the
    existing Prisma schema already has it).
  - Never attach a composition/aggregation diamond to a junction table
    (`rel_*`, `*_rel_*`); junction tables have plain FK arrows only.

### Updating an existing `schema.prisma` vs creating a new one

- **Existing file**: Read the existing `schema.prisma`, diff it against
  `to-prisma.mjs` output, and apply targeted edits so `///` comments, existing
  `@@map` / `@relation("...")` names, `@db.*` annotations, `@@index` choices,
  and field ordering stay intact.
- **New file**: Run `to-prisma.mjs --provider <mysql|postgresql|sqlite> --out
  <path/to/schema.prisma>`, then verify with `npx prisma validate` when Prisma
  is installed.
