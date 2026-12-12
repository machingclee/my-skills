#!/usr/bin/env bun
// Usage:
//   Full DDL export:
//     bun to-sql.mjs <diagram.json> [--dialect mysql|postgresql|sqlite|mariadb|transactsql|oraclesql]
//                    [--out schema.sql] [--repo DIR]
//
//   Incremental migration SQL diff (against an earlier diagram JSON OR an existing SQL file/dir):
//     bun to-sql.mjs <diagram.json> --diff <base.json | migrations-dir | base.sql>
//                    [--dialect mysql|postgresql|...] [--out V5__changes.sql]
//                    [--include-down] [--repo DIR]
//
// Reuses drawdb-local's own exportSQL() and generateMigrationSQL(), filtering
// out UML class relationships (composition/aggregation/inheritance) so only
// real SQL foreign keys are emitted.

import fs from "node:fs";
import path from "node:path";
import { findRepoRoot, loadRuntime, normalizeDialect } from "./runtime.mjs";
import { collectSqlFiles, replaySqlFiles } from "./sql.mjs";
import { normalizeSpec, buildDiagram, normalizeFkCardinality } from "./lib.mjs";

function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (!arg.startsWith("--")) {
      positional.push(arg);
      continue;
    }
    const key = arg.slice(2);
    const next = argv[index + 1];
    if (next && !next.startsWith("--")) {
      flags[key] = next;
      index += 1;
    } else {
      flags[key] = true;
    }
  }
  return { positional, flags };
}

function fail(message) {
  console.error(message);
  process.exit(1);
}

function normalizeFieldTypeForExport(field, dialect) {
  const raw = String(field.type ?? "TEXT").trim().toUpperCase();
  const copy = { ...field };
  if (dialect === "mysql" || dialect === "mariadb") {
    const map = {
      INT: "INTEGER",
      BOOL: "BOOLEAN",
      "DOUBLE PRECISION": "DOUBLE",
      TIMESTAMPTZ: "TIMESTAMP",
      JSONB: "JSON",
      BYTEA: "BLOB",
      UUID: "CHAR",
    };
    copy.type = map[raw] ?? raw;
    if (raw === "UUID" && !copy.size) copy.size = 36;
    if (copy.type === "VARCHAR" && !copy.size) copy.size = 255;
  } else if (dialect === "postgresql") {
    const map = {
      INT: "INTEGER",
      INT4: "INTEGER",
      INT8: "BIGINT",
      INT2: "SMALLINT",
      BOOL: "BOOLEAN",
      DATETIME: "TIMESTAMP",
      DOUBLE: "DOUBLE PRECISION",
      MEDIUMTEXT: "TEXT",
      LONGTEXT: "TEXT",
      TINYTEXT: "TEXT",
      TINYINT: "SMALLINT",
      BLOB: "BYTEA",
    };
    copy.type = map[raw] ?? raw;
  } else if (dialect === "sqlite") {
    const map = {
      INT: "INTEGER",
      BIGINT: "INTEGER",
      SMALLINT: "INTEGER",
      TINYINT: "INTEGER",
      BOOLEAN: "INTEGER",
      VARCHAR: "TEXT",
      CHAR: "TEXT",
      MEDIUMTEXT: "TEXT",
      LONGTEXT: "TEXT",
      DATETIME: "TEXT",
      TIMESTAMP: "TEXT",
      DOUBLE: "REAL",
      FLOAT: "REAL",
      DECIMAL: "REAL",
    };
    copy.type = map[raw] ?? raw;
  } else {
    copy.type = raw;
  }
  return copy;
}

function prepareForSqlExport(rawDiagram, dialect) {
  const tables = (rawDiagram.tables ?? [])
    .filter((t) => !t.hidden)
    .map((t) => ({
      ...t,
      fields: (t.fields ?? []).map((f) => normalizeFieldTypeForExport(f, dialect)),
      indices: t.indices ?? [],
      uniqueConstraints: t.uniqueConstraints ?? [],
    }));
  const allRels = rawDiagram.relationships ?? rawDiagram.references ?? [];
  const fkRels = allRels.filter((r) => !r.kind || r.kind === "fk");
  return {
    ...rawDiagram,
    database: dialect,
    tables,
    references: fkRels,
    relationships: fkRels,
    enums: rawDiagram.enums ?? [],
    types: rawDiagram.types ?? [],
    views: rawDiagram.views ?? [],
    sqlHeader: rawDiagram.sqlHeader ?? "",
  };
}

/**
 * Normalizes table, field, and FK relationship IDs to deterministic name-based
 * keys so deepDiff matches by logical table/column/FK name even when the
 * baseline came from replaying SQL files.
 */
function canonicalizeByName(diagram) {
  const tableById = new Map();
  const fieldById = new Map();
  for (const t of diagram.tables) {
    tableById.set(t.id, t);
    for (const f of t.fields) fieldById.set(f.id, { table: t, field: f });
  }

  const tables = diagram.tables.map((t) => ({
    id: t.name,
    name: t.name,
    comment: t.comment ?? "",
    inherits: t.inherits ?? [],
    indices: (t.indices ?? []).map((idx) => ({
      id: idx.name,
      name: idx.name,
      unique: Boolean(idx.unique),
      fields: idx.fields ?? [],
    })),
    uniqueConstraints: (t.uniqueConstraints ?? []).map((uc) => ({
      id: uc.name,
      name: uc.name,
      fields: uc.fields ?? [],
    })),
    fields: t.fields.map((f) => ({
      id: `${t.name}.${f.name}`,
      name: f.name,
      type: f.type,
      size: f.size ?? "",
      unsigned: Boolean(f.unsigned),
      notNull: Boolean(f.notNull),
      unique: Boolean(f.unique),
      primary: Boolean(f.primary),
      increment: Boolean(f.increment),
      default: f.default ?? "",
      check: f.check ?? "",
      comment: f.comment ?? "",
      ...(f.isArray !== undefined ? { isArray: Boolean(f.isArray) } : {}),
      ...(f.values ? { values: f.values } : {}),
    })),
  }));

  const relationships = [];
  for (const r of diagram.relationships ?? []) {
    if (r.kind && r.kind !== "fk") continue;
    const startT = tableById.get(r.startTableId);
    const endT = tableById.get(r.endTableId);
    if (!startT || !endT) continue;
    const rawPairs =
      Array.isArray(r.fields) && r.fields.length
        ? r.fields
        : [{ startFieldId: r.startFieldId, endFieldId: r.endFieldId }];
    const mappedPairs = rawPairs
      .map((p) => ({
        startFieldId: fieldById.get(p.startFieldId)
          ? `${startT.name}.${fieldById.get(p.startFieldId).field.name}`
          : null,
        endFieldId: fieldById.get(p.endFieldId)
          ? `${endT.name}.${fieldById.get(p.endFieldId).field.name}`
          : null,
      }))
      .filter((p) => p.startFieldId && p.endFieldId);
    if (!mappedPairs.length) continue;
    const sig = `${startT.name}(${mappedPairs.map((p) => p.startFieldId).join(",")})->${endT.name}(${mappedPairs.map((p) => p.endFieldId).join(",")})`;
    relationships.push({
      id: sig,
      name: r.name,
      startTableId: startT.name,
      startFieldId: mappedPairs[0].startFieldId,
      endTableId: endT.name,
      endFieldId: mappedPairs[0].endFieldId,
      fields: mappedPairs,
      cardinality: normalizeFkCardinality(r.cardinality, "many_to_one") ?? "many_to_one",
      updateConstraint: r.updateConstraint ?? "No action",
      deleteConstraint: r.deleteConstraint ?? "No action",
    });
  }

  return {
    tables,
    relationships,
    references: relationships,
    enums: (diagram.enums ?? []).map((e) => ({ id: e.name, name: e.name, values: e.values ?? [] })),
    types: (diagram.types ?? []).map((t) => ({ id: t.name, ...t })),
  };
}

const { positional, flags } = parseArgs(process.argv.slice(2));
const diagramPath = positional[0];
if (!diagramPath) {
  fail(
    [
      "Usage: bun to-sql.mjs <diagram.json> [--dialect mysql|postgresql|sqlite|mariadb|transactsql|oraclesql]",
      "       [--diff <base.json | migrations-dir | base.sql>] [--include-down] [--out file.sql] [--repo DIR]",
    ].join("\n"),
  );
}

const repoRoot = findRepoRoot(flags.repo);
if (!repoRoot) {
  fail("Could not find the drawdb-local checkout. Pass --repo or set DRAWDB_REPO.");
}

let rawDiagram;
try {
  rawDiagram = JSON.parse(fs.readFileSync(path.resolve(diagramPath), "utf8"));
} catch (error) {
  fail(`Could not read ${diagramPath}: ${error.message}`);
}

const requestedDialect = flags.dialect ?? flags.database ?? rawDiagram.database;
let dialect = normalizeDialect(requestedDialect, { allowAuto: false });
if (!dialect) {
  fail(
    `Cannot export SQL for database "${requestedDialect}". Pass --dialect mysql|postgresql|sqlite|mariadb|transactsql|oraclesql.`,
  );
}

const rt = await loadRuntime(repoRoot);
const targetPrepared = prepareForSqlExport(rawDiagram, dialect);

let sqlOutput = "";
if (flags.diff) {
  const basePath = path.resolve(String(flags.diff));
  let basePrepared;
  if (fs.statSync(basePath).isFile() && basePath.endsWith(".json")) {
    const rawBase = JSON.parse(fs.readFileSync(basePath, "utf8"));
    basePrepared = prepareForSqlExport(rawBase, dialect);
  } else {
    const baseFiles = collectSqlFiles([basePath]);
    if (!baseFiles.length) fail(`No .sql files found in --diff path ${basePath}`);
    const replayed = replaySqlFiles(baseFiles, rt, {
      name: rawDiagram.name || "Base",
      dialect,
      outputDatabase: dialect,
      comments: false,
    });
    const baseModel = normalizeSpec(replayed.spec);
    const built = buildDiagram(baseModel);
    basePrepared = prepareForSqlExport(
      {
        database: dialect,
        tables: built.tables,
        relationships: built.relationships,
        enums: replayed.spec.enums ?? [],
        types: replayed.spec.types ?? [],
      },
      dialect,
    );
  }

  const fromCanon = canonicalizeByName(basePrepared);
  const toCanon = canonicalizeByName(targetPrepared);
  const diffAcc = {};
  rt.deepDiff(fromCanon, toCanon, diffAcc, [
    "x",
    "y",
    "width",
    "height",
    "color",
    "areaId",
    "note",
    "cardinality",
    "references",
  ]);
  const migration = rt.generateMigrationSQL(diffAcc, dialect, {
    from: fromCanon,
    to: toCanon,
  });

  if (!migration.up.trim()) {
    sqlOutput = "-- No schema changes detected.\n";
  } else if (flags["include-down"] && migration.down.trim()) {
    sqlOutput = `-- UP\n${migration.up.trim()}\n\n-- DOWN\n${migration.down.trim()}\n`;
  } else {
    sqlOutput = `${migration.up.trim()}\n`;
  }
} else {
  sqlOutput = `${rt.exportSQL(targetPrepared).trim()}\n`;
}

if (flags.out) {
  const outPath = path.resolve(String(flags.out));
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, sqlOutput);
  console.log(`Wrote ${outPath} (${dialect}${flags.diff ? ", incremental diff" : ", full DDL"})`);
} else {
  process.stdout.write(sqlOutput);
}
