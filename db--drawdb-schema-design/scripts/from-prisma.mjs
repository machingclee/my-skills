#!/usr/bin/env bun
// Usage:
//   bun from-prisma.mjs <schema.prisma>
//                       [--name "Title"] [--out diagram.json] [--out-dir DIR]
//                       [--spec-out spec.json] [--spec-only]
//                       [--infer-class-relations] [--repo DIR] [--force] [--now ISO] [--json]
//
// Translates a Prisma schema (models, enums, @id/@@id, @unique/@@unique,
// @@index, @@map, @map, @db.*, @default, @relation) into a lossless drawDB Local
// spec and verified diagram JSON.

import fs from "node:fs";
import path from "node:path";
import { findRepoRoot, loadRuntime } from "./runtime.mjs";
import { normalizeSpec, fileNameFor } from "./lib.mjs";
import { writeDiagram } from "./build.mjs";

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

function providerToDatabase(provider) {
  const p = String(provider ?? "").toLowerCase();
  if (p === "mysql") return "mysql";
  if (p === "postgresql" || p === "postgres") return "postgresql";
  if (p === "sqlite") return "sqlite";
  if (p === "sqlserver") return "transactsql";
  if (p === "cockroachdb") return "postgresql";
  return "generic";
}

function extractBalanced(str, startIdx) {
  let depth = 0;
  let inQuote = false;
  for (let i = startIdx; i < str.length; i++) {
    const ch = str[i];
    if (ch === '"' && str[i - 1] !== "\\") inQuote = !inQuote;
    if (inQuote) continue;
    if (ch === "(") depth += 1;
    else if (ch === ")") {
      depth -= 1;
      if (depth === 0) return { content: str.slice(startIdx + 1, i), end: i };
    }
  }
  return null;
}

function parseAttrArgs(line, attrName) {
  const re = new RegExp(`@${attrName}\\s*\\(`);
  const match = re.exec(line);
  if (!match) return null;
  const openIdx = match.index + match[0].length - 1;
  return extractBalanced(line, openIdx)?.content ?? null;
}

function parseBlockAttrArgs(line, attrName) {
  const re = new RegExp(`@@${attrName}\\s*\\(`);
  const match = re.exec(line);
  if (!match) return null;
  const openIdx = match.index + match[0].length - 1;
  return extractBalanced(line, openIdx)?.content ?? null;
}

function parseListIdent(raw) {
  return raw
    .split(",")
    .map((s) => s.trim().replace(/\([^)]*\)/g, "").trim())
    .filter(Boolean);
}

function mapPrismaType(prismaType, dbAttr, database, enumMap) {
  const isEnum = enumMap.has(prismaType);
  if (isEnum) {
    if (database === "mysql" || database === "mariadb") {
      return { type: "ENUM", values: enumMap.get(prismaType) };
    }
    return { type: prismaType };
  }

  let size;
  let unsigned;
  let sqlType;

  if (dbAttr) {
    const m = dbAttr.match(/^([A-Za-z0-9_]+)(?:\(([^)]+)\))?$/);
    if (m) {
      const native = m[1].toLowerCase();
      const args = m[2]?.replace(/\s+/g, "");
      if (native === "varchar") { sqlType = "VARCHAR"; size = args; }
      else if (native === "char") { sqlType = "CHAR"; size = args; }
      else if (native === "text") sqlType = "TEXT";
      else if (native === "mediumtext") sqlType = "MEDIUMTEXT";
      else if (native === "longtext") sqlType = "LONGTEXT";
      else if (native === "tinytext") sqlType = "TINYTEXT";
      else if (native === "decimal") { sqlType = "DECIMAL"; size = args; }
      else if (native === "uuid") sqlType = "UUID";
      else if (native === "datetime") { sqlType = "DATETIME"; size = args; }
      else if (native === "timestamp") { sqlType = "TIMESTAMP"; size = args; }
      else if (native === "timestamptz") sqlType = "TIMESTAMPTZ";
      else if (native === "date") sqlType = "DATE";
      else if (native === "jsonb") sqlType = "JSONB";
      else if (native === "json") sqlType = "JSON";
      else if (native === "unsignedint") { sqlType = "INTEGER"; unsigned = true; }
      else if (native === "unsignedbigint") { sqlType = "BIGINT"; unsigned = true; }
      else if (native === "unsignedtinyint") { sqlType = "TINYINT"; unsigned = true; }
      else if (native === "tinyint") { sqlType = "TINYINT"; size = args; }
      else if (native === "smallint") sqlType = "SMALLINT";
      else if (native === "bigint") sqlType = "BIGINT";
      else if (native === "double") sqlType = "DOUBLE";
      else if (native === "float") sqlType = "FLOAT";
      else if (native === "blob" || native === "longblob" || native === "mediumblob") sqlType = native.toUpperCase();
      else if (native === "bytea") sqlType = "BYTEA";
    }
  }

  if (!sqlType) {
    switch (prismaType) {
      case "Int":
        sqlType = database === "generic" ? "INT" : "INTEGER";
        break;
      case "BigInt":
        sqlType = "BIGINT";
        break;
      case "Float":
        sqlType = database === "mysql" ? "DOUBLE" : "DOUBLE PRECISION";
        break;
      case "Decimal":
        sqlType = "DECIMAL";
        break;
      case "Boolean":
        sqlType = "BOOLEAN";
        break;
      case "String":
        sqlType = database === "postgresql" ? "TEXT" : "VARCHAR";
        break;
      case "DateTime":
        sqlType = database === "postgresql" ? "TIMESTAMP" : "DATETIME";
        break;
      case "Json":
        sqlType = database === "postgresql" ? "JSONB" : "JSON";
        break;
      case "Bytes":
        sqlType = database === "postgresql" ? "BYTEA" : "BLOB";
        break;
      default:
        sqlType = prismaType.toUpperCase();
    }
  }

  const out = { type: sqlType };
  if (size !== undefined) out.size = size;
  if (unsigned) out.unsigned = true;
  return out;
}

function mapPrismaAction(action) {
  const s = String(action ?? "").trim().toLowerCase();
  if (s === "cascade") return "Cascade";
  if (s === "restrict") return "Restrict";
  if (s === "setnull") return "Set null";
  if (s === "setdefault") return "Set default";
  return "No action";
}

export function parsePrismaSchema(text, { name, inferClassRelations = false } = {}) {
  const warnings = [];
  let provider = "generic";
  const dsMatch = text.match(/datasource\s+\w+\s*\{([\s\S]*?)\}/);
  if (dsMatch) {
    const pMatch = dsMatch[1].match(/provider\s*=\s*"([^"]+)"/);
    if (pMatch) provider = pMatch[1];
  }
  const database = providerToDatabase(provider);

  // 1. Parse enums
  const enumMap = new Map();
  const enumRegex = /\benum\s+([A-Za-z_][A-Za-z0-9_]*)\s*\{([\s\S]*?)\}/g;
  let m;
  while ((m = enumRegex.exec(text))) {
    const enumName = m[1];
    const values = m[2]
      .split("\n")
      .map((line) => line.replace(/\/\/.*$/, "").trim())
      .filter((line) => line && !line.startsWith("@"))
      .map((line) => line.split(/\s+/)[0]);
    enumMap.set(enumName, values);
  }

  // 2. First pass over models: collect names and @@map table names
  const rawModels = [];
  const modelRegex = /\bmodel\s+([A-Za-z_][A-Za-z0-9_]*)\s*\{([\s\S]*?)\}/g;
  while ((m = modelRegex.exec(text))) {
    const modelName = m[1];
    const body = m[2];
    const mapArgs = parseBlockAttrArgs(body, "map");
    const mappedName = mapArgs ? mapArgs.trim().replace(/^"|"$/g, "") : null;
    rawModels.push({
      modelName,
      tableName: mappedName || modelName,
      body,
    });
  }

  const modelToTable = new Map(rawModels.map((rm) => [rm.modelName, rm.tableName]));
  const modelNames = new Set(rawModels.map((rm) => rm.modelName));

  // 3. Second pass: parse fields, keys, indexes, relations
  const tables = [];
  const associations = [];
  const relationMeta = []; // for optional class-relation inference

  for (const rm of rawModels) {
    const lines = rm.body.split("\n");
    const rows = [];
    const fieldNameToColumn = new Map();
    const compositePks = [];
    const uniqueConstraints = [];
    const indices = [];
    const singleUniqueCols = new Set();
    const pendingRelations = [];
    const backRelations = [];

    for (const rawLine of lines) {
      const line = rawLine.replace(/\/\/.*$/, "").trim();
      if (!line) continue;

      // Model-level attributes
      if (line.startsWith("@@")) {
        const idArgs = parseBlockAttrArgs(line, "id");
        if (idArgs) {
          const bracket = idArgs.match(/\[([^\]]+)\]/);
          if (bracket) compositePks.push(...parseListIdent(bracket[1]));
          continue;
        }
        const uniqArgs = parseBlockAttrArgs(line, "unique");
        if (uniqArgs) {
          const bracket = uniqArgs.match(/\[([^\]]+)\]/);
          if (bracket) {
            const cols = parseListIdent(bracket[1]);
            const mapM = uniqArgs.match(/map\s*:\s*"([^"]+)"/);
            if (cols.length === 1) {
              singleUniqueCols.add(cols[0]);
            } else {
              uniqueConstraints.push({
                name: mapM ? mapM[1] : `${rm.tableName}_${cols.join("_")}_key`,
                fields: cols,
              });
            }
          }
          continue;
        }
        const idxArgs = parseBlockAttrArgs(line, "index");
        if (idxArgs) {
          const bracket = idxArgs.match(/\[([^\]]+)\]/);
          if (bracket) {
            const cols = parseListIdent(bracket[1]);
            const mapM = idxArgs.match(/map\s*:\s*"([^"]+)"/);
            indices.push({
              name: mapM ? mapM[1] : `${rm.tableName}_${cols.join("_")}_idx`,
              unique: false,
              fields: cols,
            });
          }
          continue;
        }
        continue;
      }

      // Field line: name Type[?|[]] [attributes...]
      const fieldMatch = line.match(/^([A-Za-z_][A-Za-z0-9_]*)\s+([A-Za-z_][A-Za-z0-9_]*)(\[\]|\?)?(.*)$/);
      if (!fieldMatch) continue;
      const [, fieldName, rawType, modifier = "", attrs = ""] = fieldMatch;
      const isList = modifier === "[]";
      const isOptional = modifier === "?";

      // Relation field pointing to another model
      if (modelNames.has(rawType)) {
        const relArgs = parseAttrArgs(attrs, "relation");
        if (relArgs && /\bfields\s*:/.test(relArgs) && /\breferences\s*:/.test(relArgs)) {
          const fieldsMatch = relArgs.match(/fields\s*:\s*\[([^\]]+)\]/);
          const refsMatch = relArgs.match(/references\s*:\s*\[([^\]]+)\]/);
          const mapM = relArgs.match(/map\s*:\s*"([^"]+)"/);
          const onDel = relArgs.match(/onDelete\s*:\s*([A-Za-z]+)/);
          const onUpd = relArgs.match(/onUpdate\s*:\s*([A-Za-z]+)/);
          const nameM = relArgs.match(/^\s*"([^"]+)"/) ?? relArgs.match(/name\s*:\s*"([^"]+)"/);
          if (fieldsMatch && refsMatch) {
            pendingRelations.push({
              fieldName,
              targetModel: rawType,
              relName: nameM?.[1] ?? null,
              mapName: mapM?.[1] ?? null,
              fields: parseListIdent(fieldsMatch[1]),
              references: parseListIdent(refsMatch[1]),
              onDelete: mapPrismaAction(onDel?.[1]),
              onUpdate: mapPrismaAction(onUpd?.[1]),
              isOptional,
            });
          }
        } else {
          const nameM = relArgs
            ? relArgs.match(/^\s*"([^"]+)"/) ?? relArgs.match(/name\s*:\s*"([^"]+)"/)
            : null;
          backRelations.push({
            fieldName,
            targetModel: rawType,
            relName: nameM?.[1] ?? null,
            isList,
            isOptional,
          });
        }
        continue;
      }

      // Scalar or enum field
      const colMap = parseAttrArgs(attrs, "map");
      const colName = colMap ? colMap.trim().replace(/^"|"$/g, "") : fieldName;
      fieldNameToColumn.set(fieldName, colName);

      const dbMatch = attrs.match(/@db\.([A-Za-z0-9_]+(?:\([^)]*\))?)/);
      const mappedType = mapPrismaType(rawType, dbMatch?.[1] ?? null, database, enumMap);

      const primary = /@id\b/.test(attrs);
      const unique = /@unique\b/.test(attrs);
      const notNull = !isOptional;

      const defaultArgs = parseAttrArgs(attrs, "default");
      let increment = false;
      let defaultVal = "";
      if (defaultArgs !== null) {
        const trimmedDef = defaultArgs.trim();
        if (/^autoincrement\s*\(\s*\)$/.test(trimmedDef)) {
          increment = true;
        } else {
          const dbg = trimmedDef.match(/^dbgenerated\s*\(\s*"([\s\S]*)"\s*\)$/);
          if (dbg) {
            defaultVal = dbg[1].replace(/\\"/g, '"');
          } else if (/^".*"$/.test(trimmedDef)) {
            defaultVal = trimmedDef.slice(1, -1);
          } else {
            defaultVal = trimmedDef;
          }
        }
      }

      const row = {
        name: colName,
        type: mappedType.type,
        primary,
        unique,
        notNull,
        increment,
        default: defaultVal,
        check: "",
      };
      if (mappedType.size !== undefined) row.size = mappedType.size;
      if (mappedType.unsigned) row.unsigned = true;
      if (mappedType.values) row.values = mappedType.values;
      if (isList && database === "postgresql") row.isArray = true;
      rows.push(row);
    }

    // Apply model-level @@id and single-column @@unique
    const mappedPks = new Set(compositePks.map((f) => fieldNameToColumn.get(f) ?? f));
    const mappedSingleUniques = new Set([...singleUniqueCols].map((f) => fieldNameToColumn.get(f) ?? f));
    for (const row of rows) {
      if (mappedPks.has(row.name)) row.primary = true;
      if (mappedSingleUniques.has(row.name)) row.unique = true;
    }

    const mappedIndices = indices.map((idx) => ({
      ...idx,
      fields: idx.fields.map((f) => fieldNameToColumn.get(f) ?? f),
    }));
    const mappedUcs = uniqueConstraints.map((uc) => ({
      ...uc,
      fields: uc.fields.map((f) => fieldNameToColumn.get(f) ?? f),
    }));

    tables.push({
      name: rm.tableName,
      rows,
      indices: mappedIndices,
      uniqueConstraints: mappedUcs,
      ...(rm.tableName !== rm.modelName ? { note: `Prisma model: \`${rm.modelName}\`` } : {}),
    });

    relationMeta.push({
      modelName: rm.modelName,
      tableName: rm.tableName,
      fieldNameToColumn,
      rows,
      pendingRelations,
      backRelations,
      uniqueConstraints: mappedUcs,
    });
  }

  const metaByModel = new Map(relationMeta.map((rm) => [rm.modelName, rm]));
  const classRelations = [];

  for (const rm of relationMeta) {
    for (const rel of rm.pendingRelations) {
      const target = metaByModel.get(rel.targetModel);
      if (!target) continue;
      const fromCols = rel.fields.map((f) => rm.fieldNameToColumn.get(f) ?? f);
      const toCols = rel.references.map((f) => target.fieldNameToColumn.get(f) ?? f);
      const pairs = fromCols.map((from, i) => ({ from, to: toCols[i] ?? toCols[0] }));

      const pkCols = rm.rows.filter((r) => r.primary).map((r) => r.name);
      const matchesEntirePk =
        pkCols.length === fromCols.length &&
        fromCols.every((c) => pkCols.includes(c));
      const isOneToOne =
        matchesEntirePk ||
        (fromCols.length === 1 &&
          Boolean(rm.rows.find((r) => r.name === fromCols[0])?.unique)) ||
        rm.uniqueConstraints.some(
          (uc) => uc.fields.length === fromCols.length && uc.fields.every((f, i) => f === fromCols[i]),
        );

      associations.push({
        from: { table: rm.tableName, row: pairs[0].from },
        to: { table: target.tableName, row: pairs[0].to },
        pairs,
        name: rel.mapName ?? `fk_${rm.tableName}_${pairs[0].from}_${target.tableName}`,
        cardinality: isOneToOne ? "one_to_one" : "many_to_one",
        onDelete: rel.onDelete,
        onUpdate: rel.onUpdate,
      });

      if (inferClassRelations && rm.tableName !== target.tableName) {
        const isJunction = /(?:^|_)rel_/.test(rm.tableName) && rm.pendingRelations.length >= 2;
        const fkRow = rm.rows.find((r) => r.name === fromCols[0]);
        if (!isJunction && fkRow?.notNull && !rel.relName) {
          const matchingBack = target.backRelations.find(
            (b) => b.targetModel === rm.modelName && b.relName === rel.relName,
          );
          if (matchingBack) {
            classRelations.push({
              kind: "composition",
              whole: target.tableName,
              part: rm.tableName,
              wholeMultiplicity: "1",
              partMultiplicity: isOneToOne ? "0..1" : "0..*",
            });
          }
        }
      }
    }
  }

  const enums =
    database === "postgresql"
      ? [...enumMap.entries()].map(([enumName, values]) => ({ name: enumName, values }))
      : [];

  return {
    database,
    spec: {
      name: name || "Prisma schema",
      database,
      enums,
      tables,
      associations,
      classRelations,
      notes: [],
      areas: [],
    },
    warnings,
  };
}

const { positional, flags } = parseArgs(process.argv.slice(2));
const prismaPath = positional[0];
if (!prismaPath) {
  fail(
    [
      "Usage: bun from-prisma.mjs <schema.prisma> [--name \"Title\"] [--out diagram.json]",
      "       [--spec-out spec.json] [--spec-only] [--infer-class-relations] [--repo DIR] [--force]",
    ].join("\n"),
  );
}

let source;
try {
  source = fs.readFileSync(path.resolve(prismaPath), "utf8");
} catch (error) {
  fail(`Could not read ${prismaPath}: ${error.message}`);
}

const defaultName = path.basename(path.dirname(path.resolve(prismaPath))) === "prisma"
  ? path.basename(path.dirname(path.dirname(path.resolve(prismaPath))))
  : path.basename(prismaPath, path.extname(prismaPath));
const name = String(flags.name ?? "").trim() || defaultName;

const { spec, warnings, database } = parsePrismaSchema(source, {
  name,
  inferClassRelations: Boolean(flags["infer-class-relations"]),
});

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
    console.log(
      `Wrote spec ${path.resolve(String(flags["spec-out"]))} (${spec.tables.length} tables, ${spec.associations.length} associations, ${spec.classRelations.length} class relations)`,
    );
  }
  process.exit(0);
}

const repoRoot = findRepoRoot(flags.repo);
if (!repoRoot) {
  fail("Could not find the drawdb-local checkout. Pass --repo or set DRAWDB_REPO.");
}

const now = flags.now ? new Date(String(flags.now)) : new Date();
if (Number.isNaN(now.getTime())) fail(`--now is not a valid date: ${flags.now}`);

const outPath = path.resolve(
  String(flags.out ?? path.join(String(flags["out-dir"] ?? "."), fileNameFor(name))),
);
if (fs.existsSync(outPath) && !flags.force) {
  fail(`Refusing to overwrite ${outPath}. Pass --force if that is intended.`);
}

const model = normalizeSpec(spec);
for (const warning of [...warnings, ...model.warnings]) console.error(`warning: ${warning}`);
if (model.problems.length) {
  fail(
    [
      "The parsed Prisma schema has problems. Nothing was written.",
      ...model.problems.map((p) => `  - ${p}`),
    ].join("\n"),
  );
}

const rt = await loadRuntime(repoRoot);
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
  source: path.resolve(prismaPath),
  database,
  name,
  tables: model.tables.length,
  associations: model.associations.length,
  classRelations: model.classRelations.length,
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
      `  source              ${report.source} (${report.database})`,
      `  tables              ${report.tables}`,
      `  associations        ${report.associations}`,
      `  class relations     ${report.classRelations}`,
      `  layout              ${report.config.mode}, ${report.config.cols} col, ${report.config.order} order`,
      `  size                ${Math.round(report.size.width)} x ${Math.round(report.size.height)}`,
      `  lines through cards ${report.cardCrossings}`,
      `  line crossings      ${report.lineCrossings}`,
      `  line overlaps       ${report.lineOverlaps}`,
      ...(report.specFile ? [`  spec                ${report.specFile}`] : []),
    ].join("\n"),
  );
}
