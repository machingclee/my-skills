#!/usr/bin/env bun
// Usage:
//   bun from-sql.mjs <schema.sql | migrations-dir | file1.sql file2.sql ...>
//                    [--database auto|mysql|postgresql|sqlite|mariadb|transactsql|oraclesql]
//                    [--output-database generic|...] [--name "Title"]
//                    [--out diagram.json] [--out-dir DIR] [--spec-out spec.json]
//                    [--spec-only] [--repo DIR] [--force] [--no-comments] [--now ISO] [--json]
//
// Accepts a single SQL DDL file, multiple SQL files, or a migration folder
// (Flyway V0..Vn, Prisma migrations/*/migration.sql, or numbered SQL files),
// replays CREATE/ALTER/DROP/RENAME/INDEX/ENUM in order, and lays out a
// zero-crossing drawDB Local diagram JSON.

import fs from "node:fs";
import path from "node:path";
import { findRepoRoot, loadRuntime, normalizeDialect } from "./runtime.mjs";
import { normalizeSpec, fileNameFor } from "./lib.mjs";
import { writeDiagram } from "./build.mjs";
import {
  collectSqlFiles,
  replaySqlFiles,
  sqlDiagramToSpec,
  nameFromSqlFile,
} from "./sql.mjs";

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

const { positional, flags } = parseArgs(process.argv.slice(2));
if (!positional.length) {
  fail(
    [
      "Usage: bun from-sql.mjs <schema.sql | migrations-dir | file1.sql file2.sql ...>",
      "       [--database auto|postgresql|mysql|sqlite|mariadb|transactsql|oraclesql]",
      "       [--output-database generic] [--out diagram.json] [--spec-out spec.json]",
      "       [--spec-only] [--name \"Title\"] [--repo DIR] [--force]",
    ].join("\n"),
  );
}

const repoRoot = findRepoRoot(flags.repo);
if (!repoRoot) {
  fail(
    [
      "Could not find the drawdb-local checkout.",
      "Run this from inside the checkout, set DRAWDB_REPO=/path/to/drawdb-local,",
      "or pass --repo /path/to/drawdb-local.",
    ].join("\n"),
  );
}

const sourceDialect = normalizeDialect(flags.database ?? flags.dialect ?? "auto");
if (!sourceDialect) {
  fail(
    `Unknown SQL dialect "${flags.database ?? flags.dialect}". Use auto, mysql, postgresql, sqlite, mariadb, transactsql, or oraclesql.`,
  );
}

let outputDatabase = null;
if (flags["output-database"] !== undefined) {
  outputDatabase =
    String(flags["output-database"]).trim() === "generic"
      ? "generic"
      : normalizeDialect(flags["output-database"], { allowAuto: false });
  if (!outputDatabase) {
    fail(`Unknown output database "${flags["output-database"]}".`);
  }
}

let sqlFiles;
try {
  sqlFiles = collectSqlFiles(positional);
} catch (error) {
  fail(`Could not read SQL input: ${error.message}`);
}
if (!sqlFiles.length) fail("No .sql files found in the provided input.");

const now = flags.now ? new Date(String(flags.now)) : new Date();
if (Number.isNaN(now.getTime())) fail(`--now is not a valid date: ${flags.now}`);

const name = String(flags.name ?? "").trim() || nameFromSqlFile(positional[0]);
const outPath = path.resolve(
  String(flags.out ?? path.join(String(flags["out-dir"] ?? "."), fileNameFor(name))),
);
if (!flags["spec-only"] && fs.existsSync(outPath) && !flags.force) {
  fail(`Refusing to overwrite ${outPath}. Pass --force if that is intended.`);
}

const rt = await loadRuntime(repoRoot);

let spec;
let warnings = [];
let detectedDialect;
let finalDatabase;

const isSequence = sqlFiles.length > 1;
const singleText = !isSequence
  ? fs.readFileSync(sqlFiles[0], "utf8").replace(/^\uFEFF/, "")
  : "";
const hasAlterMutations =
  !isSequence &&
  /\bALTER\s+TABLE\b[\s\S]*?\b(?:ADD\s+(?:COLUMN\s+)?(?!CONSTRAINT|FOREIGN|PRIMARY|UNIQUE|INDEX|KEY)|MODIFY|CHANGE|DROP|RENAME)\b/i.test(
    singleText,
  );

if (isSequence || hasAlterMutations) {
  const replayed = replaySqlFiles(sqlFiles, rt, {
    name,
    dialect: sourceDialect,
    outputDatabase,
    comments: !flags["no-comments"],
  });
  spec = replayed.spec;
  warnings = replayed.warnings;
  detectedDialect = replayed.dialect;
  finalDatabase = replayed.database;
} else {
  if (!singleText.trim()) fail(`${sqlFiles[0]} is empty.`);
  let parsed;
  try {
    parsed = rt.parseSql(singleText, sourceDialect, outputDatabase ?? "auto");
  } catch (error) {
    fail(error.message);
  }
  detectedDialect = parsed.dialect;
  finalDatabase = outputDatabase ?? parsed.dialect;
  const converted = sqlDiagramToSpec(parsed.diagram, {
    name,
    database: finalDatabase,
    comments: !flags["no-comments"],
  });
  spec = converted.spec;
  warnings = converted.warnings;
}

if (flags["spec-out"]) {
  const specPath = path.resolve(String(flags["spec-out"]));
  fs.mkdirSync(path.dirname(specPath), { recursive: true });
  fs.writeFileSync(specPath, `${JSON.stringify(spec, null, 2)}\n`);
}

if (flags["spec-only"]) {
  for (const warning of warnings) console.error(`warning: ${warning}`);
  if (!flags["spec-out"]) {
    console.log(JSON.stringify(spec, null, 2));
  } else {
    console.log(`Wrote spec ${path.resolve(String(flags["spec-out"]))} (${spec.tables.length} tables, ${spec.associations.length} associations, ${sqlFiles.length} SQL file(s))`);
  }
  process.exit(0);
}

const model = normalizeSpec(spec);
for (const warning of [...warnings, ...model.warnings]) console.error(`warning: ${warning}`);
if (model.problems.length) {
  fail(
    [
      "The imported SQL has problems. Nothing was written.",
      ...model.problems.map((problem) => `  - ${problem}`),
    ].join("\n"),
  );
}

let result;
try {
  result = writeDiagram({
    model,
    rt,
    outPath,
    now,
    force: Boolean(flags.force),
    diagramId: flags["diagram-id"] ? String(flags["diagram-id"]) : undefined,
  });
} catch (error) {
  fail(error.message);
}

const { composed, diagram } = result;
const report = {
  file: outPath,
  sources: sqlFiles,
  dialect: detectedDialect,
  database: finalDatabase,
  name,
  tables: model.tables.length,
  associations: model.associations.length,
  notes: diagram.notes.length,
  areas: diagram.subjectAreas.length,
  layout: composed.report.layout,
  config: composed.report.config,
  size: composed.report.size,
  cardCrossings: 0,
  lineCrossings: composed.report.lineCrossings,
  lineOverlaps: composed.report.lineOverlaps,
  specFile: flags["spec-out"] ? path.resolve(String(flags["spec-out"])) : undefined,
  repo: repoRoot,
};

if (flags.json) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log(
    [
      `Wrote ${outPath}`,
      `  sources             ${sqlFiles.length} file(s) (${report.dialect})`,
      `  output database     ${report.database}`,
      `  tables              ${report.tables}`,
      `  associations        ${report.associations}`,
      `  notes               ${report.notes}`,
      `  layout              ${report.config.mode}, ${report.config.cols} col, ${report.config.order} order`,
      `  size                ${Math.round(report.size.width)} x ${Math.round(report.size.height)}`,
      `  lines through cards ${report.cardCrossings}`,
      `  line crossings      ${report.lineCrossings}`,
      `  line overlaps       ${report.lineOverlaps}`,
      ...(report.specFile ? [`  spec                ${report.specFile}`] : []),
    ].join("\n"),
  );
}
