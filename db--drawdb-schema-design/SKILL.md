---
name: db--drawdb-schema-design
description: >-
  Translate database schemas between DrawDB Local diagram JSON and multiple
  source/target formats: sequences of SQL migration files (Flyway, Prisma
  migrations, numbered SQL), single SQL DDL files, Prisma schemas
  (schema.prisma), DBML, ORM entities, or plain-language descriptions. Also
  translates DrawDB Local JSON back into a new incremental SQL migration file,
  a standalone SQL DDL file, or a Prisma schema, and applies direct user
  instructions to add, edit, update, or delete tables, columns, indexes, enums,
  or relationships across BOTH the DrawDB Local JSON and backing schema files
  (SQL / Prisma) at the same time. Sets up the target folder structure
  (<target>/DrawDB/<schema>.json alongside the macOS or Windows DrawDB Local
  executable cloned/downloaded from
  https://github.com/machingclee/drawdb-local/tree/main/executables), confirms
  the target folder and schema name before saving, and verifies zero
  relationship-through-card crossings with drawDB Local's own router. Use when
  importing SQL/Prisma/domain schemas into DrawDB Local, exporting DrawDB JSON
  back to SQL or Prisma, applying add/edit/update/delete schema changes to both
  DrawDB JSON and SQL/Prisma files together, or setting up a DrawDB Local
  schema-design workspace.
---

# DrawDB Local schema design & round-trip

Bidirectional translation between **DrawDB Local diagram JSON** and real
database schema formats (SQL migration sequences, SQL DDL, Prisma
`schema.prisma`, ORM entities, DBML, or plain-language descriptions).

Layout coordinates are computed by the bundled scripts and checked with
drawDB Local's own router so **no relationship line crosses a table card**.
Never hand-place cards or invent coordinates on a new diagram.

## Resulting workspace structure

Match the reference layout in
`/Users/chingcheonglee/Repos/hkev/schema-doc-and-migration/schema-design`:

```text
<target-folder>/
├── DrawDB Local.app          # macOS (whole .app bundle, never just the inner binary)
│   (or drawdb-local.exe)     # Windows (standalone portable .exe)
└── DrawDB/
    ├── <schema-a>.json
    └── <schema-b>.json
```

On first launch, DrawDB Local automatically reads and saves `*.json` diagrams
inside the `DrawDB/` folder right beside its executable.

## Mandatory checkpoints (ask before writing)

Complete these checks **before** writing any diagram JSON or executable:

1. **Target folder location**: Ask the user where the DrawDB workspace folder
   should live (e.g., `./schema-design` or `/path/to/repo/schema-design`). If
   the folder does not exist yet, create `<target-folder>` and
   `<target-folder>/DrawDB/`.
2. **Executable check & install (OS-aware)**: Check whether the OS-appropriate
   executable is already inside `<target-folder>`:
   - macOS: `<target-folder>/DrawDB Local.app/Contents/MacOS/drawdb-local`
   - Windows: `<target-folder>/drawdb-local.exe`
   - Only `mac` and `win` executables exist in
     `https://github.com/machingclee/drawdb-local/tree/main/executables`. If on
     another OS, tell the user and ask whether to fetch `mac`, `win`, or skip.

   If missing, install it with the bundled script (clones via sparse-checkout
   or downloads raw files from the repo — never fetches the other OS):

   ```bash
   bun ~/.claude/skills/db--drawdb-schema-design/scripts/ensure-executable.mjs \
     --target "<target-folder>"
   ```

   Pass `--os mac` or `--os win` only when overriding auto-detection.
3. **Confirm the schema name before saving**: Before writing any diagram JSON,
   confirm the diagram `name` and its derived filename
   `<target-folder>/DrawDB/<slug>.json` (for example, `esales` →
   `DrawDB/esales.json`, `Orders Schema` → `DrawDB/orders-schema.json`). If
   that JSON file already exists, confirm overwrite vs. in-place update (and
   preserve `diagramId` and settled layout topology — see *Updating an existing
   diagram*).

---

## Workflow A: Schema → DrawDB Local JSON

All scripts run with **Bun** (drawDB Local's source modules use extensionless
ESM imports). The runtime automatically locates the `drawdb-local` checkout
(`--repo`, `DRAWDB_REPO`, cwd/ancestors, or the default local checkout).

### 1. From a sequence of SQL migration files or a single SQL DDL file

Use `from-sql.mjs` — it accepts a single `.sql` file, multiple `.sql` files,
or an entire migration directory (Flyway `V0__*.sql`..`Vn__*.sql`, Prisma
`migrations/*/migration.sql`, or numbered SQL files), sorts them in numeric /
chronological order, and replays `CREATE TABLE`, `ALTER TABLE` (`ADD`/`MODIFY`/
`CHANGE`/`ALTER`/`DROP`/`RENAME` columns, `ADD`/`DROP` constraints/FKs/PKs/
indexes), `DROP TABLE`, `RENAME TABLE`, `CREATE`/`DROP INDEX`, and
`CREATE`/`ALTER TYPE ... AS ENUM`:

```bash
# Step 1: Extract the lossless intermediate spec
bun ~/.claude/skills/db--drawdb-schema-design/scripts/from-sql.mjs \
  "<path/to/migrations-dir-or-file.sql>" \
  --name "<Confirmed Schema Name>" \
  --spec-out "<scratch>/<schema>.spec.json" \
  --spec-only
```

> **Baseline caveat:** If `V0__baseline.sql` is comment-only (an existing DB
> was baselined without dumping pre-existing tables), `from-sql.mjs` can only
> see tables created in `V1`+. Warn the user and ask if they have a schema dump
> (`mysqldump --no-data` / `pg_dump --schema-only`) or ORM entities to merge
> before generating.

### 2. From a Prisma schema (`schema.prisma`)

Use `from-prisma.mjs` to parse `datasource`, `enum`, `model`, `@@map`, `@map`,
`@id`/`@@id`, `@unique`/`@@unique`, `@@index`, `@db.*`, `@default(...)`
(including `dbgenerated(...)`), and `@relation(fields, references, onDelete,
onUpdate)`:

```bash
bun ~/.claude/skills/db--drawdb-schema-design/scripts/from-prisma.mjs \
  "<path/to/prisma/schema.prisma>" \
  --name "<Confirmed Schema Name>" \
  --spec-out "<scratch>/<schema>.spec.json" \
  --spec-only
```

Pass `--infer-class-relations` to pre-populate candidate `composition` links
from required parent-child FKs, then refine them in the spec before layout.

### 3. From other formats (DBML, JPA/Hibernate, Drizzle, TypeORM, plain language)

Extract the tables, columns (exact physical names, types, sizes, nullability,
PK/unique/increment/default/check, indices, uniqueConstraints, enums), foreign
key `associations`, UML `classRelations`, `areas`, and domain-meaning `note`
markdown into `<scratch>/<schema>.spec.json` following
[references/diagram-json.md](references/diagram-json.md). Do not invent
business columns that are not in the source.

Foreign-key `cardinality` is `many_to_one` or `none`. Use `many_to_one` when
the referencing columns are not unique (crow's foot on that table). Use `none`
when they are unique, or they are the whole primary key (plain arrow). Leave
class relations at `cardinality: "one_to_one"`.

### 4. Enrich the spec (areas, class relations, domain notes)

Before running layout, review `<scratch>/<schema>.spec.json` and add:

- **`areas`**: Group tables into logical subject areas (e.g., `Car catalog`,
  `Booking`, `Selling`, `Notifications`).
- **`classRelations`**: Add UML `composition` (filled diamond),
  `aggregation` (hollow diamond), or `inheritance` (hollow triangle) where the
  domain actually has whole/part, folder/many-to-many, or subtype semantics:
  - `part` / `subclass` → `whole` / `superclass` (the marker is always drawn on
    `whole` / `superclass`).
  - Multiplicities: `0..1`, `1`, `0..*`, `1..*`, or `""` (empty for
    inheritance).
  - **Never attach a diamond to a junction table** (`rel_*`, `*_rel_*`); keep
    the junction table's two plain FK associations, and put any hollow
    many-to-many diamond between the two entity tables.
  - **Keep both FK associations and class relations** (the default in
    `generate.mjs`), matching `esales.json` and `echarge.json` so reverse
    export back to SQL/Prisma never loses foreign key column pairs.
- **Table `note`** (markdown on the table card icon) or anchored sticky
  `notes`: State domain meaning only — never generation timestamps, migration
  history, or tooling caveats. Never set table or row `comment` (comments alter
  card height and break router validation).

### 5. Generate & validate the DrawDB Local JSON

After confirming `<Confirmed Schema Name>` and target path with the user:

```bash
bun ~/.claude/skills/db--drawdb-schema-design/scripts/generate.mjs \
  "<scratch>/<schema>.spec.json" \
  --out "<target-folder>/DrawDB/<slug>.json"
```

Pass `--force` only when intentionally replacing an existing diagram (this
preserves its `diagramId` so the desktop app updates it in place). Verify the
written file:

```bash
bun ~/.claude/skills/db--drawdb-schema-design/scripts/validate.mjs \
  "<target-folder>/DrawDB/<slug>.json"
```

`lines through cards` **must be `0`** and `import schema` **must be `ok`**. If
`generate.mjs` refuses because the class-relation graph is too dense or cyclic,
demote ordinary foreign keys out of `classRelations`, make hierarchies trees,
or split into multiple areas/diagrams — never hand-edit coordinates to silence
a failure.

### Updating an existing diagram JSON

When `<target-folder>/DrawDB/<slug>.json` already exists and the user asks for
a content edit (adding/editing columns, tables, notes, or relations):

- **Preserve its settled topology** (which table sits left/right/above/below
  which, area order, and note sides). Edit the JSON content in place and run
  `validate.mjs` + `topology.mjs` rather than running a full re-layout, unless
  the user explicitly asks for a re-layout or the edit introduces a card
  crossing that cannot be resolved locally.

```bash
bun ~/.claude/skills/db--drawdb-schema-design/scripts/topology.mjs \
  "<previous.json>" "<updated.json>"
```

---

## Workflow B: DrawDB Local JSON → SQL or Prisma

Class relationships (`kind` = `composition` | `aggregation` | `inheritance`)
are visual UML overlays with `fields: []` — always ignore them when emitting
DDL or Prisma `@relation`, and use the foreign-key relationships (`!r.kind ||
r.kind === "fk"`).

Foreign-key `cardinality` is visual too. Emit `UNIQUE` and `@unique` from the
referencing column and from unique constraints, not from `cardinality`.
`none` does not add uniqueness, and `many_to_one` does not remove it. Import
derives the picture the other way: a uniquely constrained referencing key is
`none`; every other foreign key is `many_to_one`.

### 1. JSON → SQL (single file OR new migration file in a SQL sequence)

Ask or detect whether the target project uses a **standalone SQL file** or a
**sequence of SQL migration files** (e.g., Flyway `V1__*.sql`, `V2__*.sql`, ...):

#### Case 1a: Project uses a sequence of SQL files (e.g. Flyway)

- **NEVER edit an already-applied migration script.**
- Compute the incremental diff between the existing SQL sequence (or previous
  JSON snapshot) and the updated DrawDB Local JSON:

```bash
bun ~/.claude/skills/db--drawdb-schema-design/scripts/to-sql.mjs \
  "<target-folder>/DrawDB/<slug>.json" \
  --diff "<path/to/existing/migrations-dir>" \
  --dialect mysql \
  --out "<path/to/migrations-dir>/V<next>__<snake_description>.sql"
```

- Determine `<next>` by finding the highest existing version number (e.g.,
  after `V4__*.sql`, propose `V5__<snake_description>.sql`).
- Follow Flyway isolation rules: **no `USE <schema>;`**, valid DDL for the
  dialect, review the generated SQL carefully (especially MySQL `MODIFY COLUMN`
  preserving full column type/nullability/default, and foreign-key drop/add
  ordering).
- **Confirm the new migration filename and any destructive statements (`DROP
  TABLE`, `DROP COLUMN`) with the user before writing.**

#### Case 1b: Standalone / full DDL SQL file

```bash
bun ~/.claude/skills/db--drawdb-schema-design/scripts/to-sql.mjs \
  "<target-folder>/DrawDB/<slug>.json" \
  --dialect mysql \
  --out "<path/to/schema.sql>"
```

If `diagram.database` is `generic`, ask the user which SQL dialect to target
(`mysql`, `postgresql`, `sqlite`, `mariadb`, `transactsql`, `oraclesql`) and
pass `--dialect`.

### 2. JSON → Prisma schema (`schema.prisma`)

#### Case 2a: Updating an existing `schema.prisma`

1. Read the existing `schema.prisma` first — it owns metadata that DrawDB JSON
   may not fully carry: `generator` / `datasource` blocks, `///` doc comments,
   existing `@@map` table-to-model overrides, custom `@relation("...")` names,
   `@db.*` native types, `@default(dbgenerated(...))`, and existing field order.
2. Generate a reference Prisma view with `to-prisma.mjs` (to stdout) and diff
   it against the existing `schema.prisma`.
3. Apply **only the structural changes** (new/removed models, added/removed/
   modified fields, new/changed FKs, indexes, unique constraints, enums) into
   the existing `schema.prisma` without recasing names, breaking `@@map`, or
   dropping comments/defaults.
4. Keep the author's conventions (see
   [references/roundtrip-conventions.md](references/roundtrip-conventions.md)):
   - `snake_case` model and column names (no PascalCase models).
   - Do **not** infer `onDelete: Cascade` from a composition diamond — only
     emit `onDelete` / `onUpdate` when the FK relationship explicitly declares
     a non-`"No action"` constraint (or when already present in the file).
   - Prisma 7 style: `datasource db { provider = "..." }` with no `url =` when
     the project uses `prisma.config.ts`.
5. Ask the user / run `npx prisma validate` (if Prisma CLI is installed) and
   remind them to create a migration via their project script (e.g.
   `npm run local:create -- --name <snake_name>`).

#### Case 2b: Creating a brand-new `schema.prisma`

Confirm provider (`mysql`, `postgresql`, `sqlite`) and Prisma version (default
7, no `url =` in `datasource`), then generate:

```bash
bun ~/.claude/skills/db--drawdb-schema-design/scripts/to-prisma.mjs \
  "<target-folder>/DrawDB/<slug>.json" \
  --provider mysql \
  --prisma-version 7 \
  --out "<path/to/prisma/schema.prisma>"
```

Review the generated models against the provider conventions in
[references/roundtrip-conventions.md](references/roundtrip-conventions.md)
(e.g., MySQL inline `dbgenerated` `created_at`/`created_at_hk`, PostgreSQL
`ulid_as_uuid()` / `gen_created_at()`).

---

## Workflow C: Synchronized Schema Changes (Add / Edit / Update / Delete → JSON + Schema Files Together)

Use this workflow whenever the user instructs you directly what to **add**,
**edit**, **update**, or **delete** in a database schema and wants **both** the
DrawDB Local diagram JSON and the backing schema files (SQL migration sequence,
standalone SQL DDL, and/or Prisma `schema.prisma`) updated together in one pass.

### 1. Discover paired targets & check drift

Before editing any file:

1. **Locate all linked files** (ask the user if ambiguous or not yet linked):
   - DrawDB Local diagram JSON: `<target-folder>/DrawDB/<slug>.json`
   - Backing schema file(s) — one or more of:
     - SQL migration sequence directory (e.g., Flyway `V1__*.sql`..`Vn__*.sql`
       or numbered SQL folder)
     - Standalone SQL DDL file (e.g., `schema.sql`)
     - Prisma schema (`prisma/schema.prisma`)
2. **Check for existing drift**: Compare the current diagram JSON against the
   current SQL/Prisma schema before applying the new request. If they are
   already out of sync, report the differences and confirm which side is the
   baseline before editing.
3. **Present a concise Change Plan & confirm destructive actions**:
   - Group the planned edits explicitly into **Add**, **Edit / Update**, and
     **Delete** across both the JSON and every backing schema target.
   - Always confirm before writing when the request includes:
     - Destructive operations (`DROP TABLE`, `DROP COLUMN`, `DROP FOREIGN KEY`,
       removing enum values, narrowing a column type, or tightening
       `NULL` → `NOT NULL`).
     - Table or column renames (confirm whether SQL should emit
       `RENAME` / `CHANGE` vs. `DROP + ADD`, and whether Prisma should keep or
       add `@@map` / `@map`).
     - The new migration filename when targeting a SQL migration sequence
       (e.g., `V<next>__<snake_description>.sql`).

### 2. Snapshot baseline & update the DrawDB Local JSON in place

1. Copy the pre-edit diagram JSON to a scratch baseline (e.g.,
   `<scratch>/<slug>.before.json`) for exact SQL diffing and topology checks.
2. Apply all **Add / Edit / Update / Delete** operations directly to
   `<target-folder>/DrawDB/<slug>.json` while preserving its `diagramId` and
   settled layout topology:
   - **Add**:
     - New tables: assign unique table/field IDs, place in an open slot inside
       the matching subject area (expanding area bounds if needed), and add
       domain `note` markdown (never `comment`).
     - New columns: use exact physical `snake_case` names, valid dialect types,
       sizes, nullability, defaults, PK/unique/increment flags.
     - New relationships: emit real FK edges (`kind: "fk"` or omitted with
       valid `startTableId`/`startFieldId`/`endTableId`/`endFieldId`), plus
       optional UML `classRelations` (`composition`/`aggregation`/`inheritance`,
       `fields: []`, never attached to junction tables).
     - New indexes, unique constraints, and enums.
   - **Edit / Update**:
     - Modify column types, sizes, nullability, defaults, constraints, FK
       `deleteConstraint`/`updateConstraint`, enum values, or domain `note`
       markdown.
     - When renaming a table or column, update every referencing index, unique
       constraint, FK, class relation, and area/note reference consistently.
   - **Delete**:
     - Remove the deleted tables, columns, indexes, unique constraints, or
       enums.
     - **Cascade-clean all references** in the JSON: remove any FK
       relationships, UML class relations, area memberships (`tableIds`), or
       anchored sticky `notes` pointing to deleted tables or fields so no
       orphaned IDs remain.
3. Validate routing and settled topology:

   ```bash
   bun ~/.claude/skills/db--drawdb-schema-design/scripts/validate.mjs \
     "<target-folder>/DrawDB/<slug>.json"
   bun ~/.claude/skills/db--drawdb-schema-design/scripts/topology.mjs \
     "<scratch>/<slug>.before.json" "<target-folder>/DrawDB/<slug>.json"
   ```

   - `lines through cards` **must be `0`** and `import schema` **must be `ok`**.
   - If adding tables or taller cards introduces a crossing or overlap, adjust
     nearby card positions / area bounds locally and re-verify; only fall back
     to a full `generate.mjs --force` re-layout when zero crossings cannot be
     reached locally (and tell the user).

### 3. Synchronize every linked schema file from the same change set

Using the validated updated JSON as the target state, apply the exact same
**Add / Edit / Update / Delete** changes to every linked schema target in the
same turn:

- **SQL migration sequence (Flyway / numbered SQL)**:
  - **Never edit an already-applied migration script.**
  - Generate the incremental migration diff against the pre-edit baseline
    (or migrations directory):

    ```bash
    bun ~/.claude/skills/db--drawdb-schema-design/scripts/to-sql.mjs \
      "<target-folder>/DrawDB/<slug>.json" \
      --diff "<scratch>/<slug>.before.json" \
      --dialect <dialect> \
      --out "<path/to/migrations-dir>/V<next>__<snake_description>.sql"
    ```

  - Review and refine the generated SQL: no `USE <schema>;`, full MySQL
    `MODIFY COLUMN` definitions, proper FK drop/add ordering, and explicit
    `RENAME COLUMN` / `CHANGE COLUMN` (instead of `DROP` + `ADD`) whenever the
    user asked to rename rather than recreate.
- **Standalone SQL DDL file**:
  - Re-export via `to-sql.mjs` (or apply targeted in-place edits if preserving
    hand-written comments/ordering) so the DDL matches the updated JSON.
- **Prisma (`schema.prisma`)**:
  - Follow Workflow B Case 2a: run `to-prisma.mjs` to stdout, diff against the
    existing `schema.prisma`, and apply only the corresponding **Add / Edit /
    Update / Delete** changes while preserving `generator`/`datasource`, `///`
    comments, `@@map`, `@relation("...")`, `@db.*`,
    `@default(dbgenerated(...))`, and existing field order.
  - Run `npx prisma validate` when Prisma CLI is installed, and remind the user
    to generate a Prisma migration (e.g.,
    `npm run local:create -- --name <snake_name>`) if the project uses Prisma
    Migrate.
- **Multiple targets (e.g., both SQL and Prisma)**: update **all** linked
  schema targets in the same turn so none drifts behind the diagram.

### 4. Cross-verify parity & report

1. Confirm `validate.mjs` reports `lines through cards 0` and `import schema ok`
   on the updated DrawDB Local JSON.
2. Cross-check parity with the updated schema files:
   - For a SQL migration sequence, replay the full migrations directory with
     `from-sql.mjs --spec-only` (or inspect the diff) to confirm every added,
     edited, and deleted element matches the updated JSON.
   - For Prisma, verify `npx prisma validate` succeeds and compare against
     `from-prisma.mjs --spec-only` when non-trivial changes were made.
3. Report a concise summary grouped by **Added**, **Edited / Updated**, and
   **Deleted**, listing every modified or created file path.

---

## Hard rules

- Always ask for the target folder location (create it + `DrawDB/` if missing),
  ensure the OS-matching DrawDB Local executable is installed from
  `https://github.com/machingclee/drawdb-local/tree/main/executables`, and
  confirm the schema name before saving any diagram JSON.
- When the user asks to add, edit, update, or delete schema elements in a
  project that has both a DrawDB Local JSON and SQL/Prisma schema files, update
  **both** in the same pass (Workflow C), confirm destructive operations before
  writing, and verify zero card crossings plus schema parity afterward.
- Copy exact physical table/column spelling from the source (including legacy
  typos and mixed casing) — never silently rename or recase.
- Never set `table.comment` or `field.comment` in generated diagram JSON; use
  `table.note` (markdown) or `notes` instead.
- Never hand-edit `x`, `y`, `width`, or `height` on a fresh diagram, and never
  claim zero card crossings without `generate.mjs` / `validate.mjs` reporting
  `lines through cards 0`.
- When exporting back to a SQL migration sequence, always create a **new**
  versioned migration file; never modify already-applied migration files.
- Do not paste an entire diagram JSON into chat unless the user asks.

## References

- [references/diagram-json.md](references/diagram-json.md) — Spec format,
  DrawDB Local portable JSON schema, field types, notes, areas, and direction
  rules.
- [references/layout-and-validation.md](references/layout-and-validation.md) —
  How layout search, zero-card-crossing verification, and topology checks work.
- [references/roundtrip-conventions.md](references/roundtrip-conventions.md) —
  SQL migration replay, Flyway/Prisma diff rules, and MySQL/PostgreSQL Prisma
  conventions.
