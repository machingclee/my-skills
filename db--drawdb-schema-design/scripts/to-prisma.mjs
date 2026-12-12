#!/usr/bin/env bun
// Usage:
//   bun to-prisma.mjs <diagram.json> [--out schema.prisma]
//                     [--provider mysql|postgresql|sqlite|sqlserver]
//                     [--prisma-version 7|6]
//
// Translates a drawDB Local diagram JSON into a clean Prisma schema following
// snake_case model/column conventions. When updating an EXISTING schema.prisma,
// use this output as a structured diff reference rather than overwriting custom
// comments, @@map names, or hand-crafted @db.* attributes.

import fs from "node:fs";
import path from "node:path";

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

function databaseToProvider(db) {
  const d = String(db ?? "").toLowerCase();
  if (d === "mysql" || d === "mariadb") return "mysql";
  if (d === "postgresql" || d === "postgres" || d === "pg") return "postgresql";
  if (d === "sqlite" || d === "sqlite3") return "sqlite";
  if (d === "transactsql" || d === "mssql" || d === "sqlserver") return "sqlserver";
  return "postgresql";
}

function sanitizeIdent(raw) {
  const cleaned = String(raw ?? "").replace(/[^A-Za-z0-9_]/g, "_");
  return /^[0-9]/.test(cleaned) ? `_${cleaned}` : cleaned || "field";
}

function toCamel(snake) {
  return String(snake)
    .toLowerCase()
    .replace(/_+([a-z0-9])/g, (_, ch) => ch.toUpperCase());
}

function mapConstraintAction(value) {
  const v = String(value ?? "").trim().toLowerCase();
  if (v === "cascade") return "Cascade";
  if (v === "restrict") return "Restrict";
  if (v === "set null") return "SetNull";
  if (v === "set default") return "SetDefault";
  return null; // Omit "No action"
}

function sqlTypeToPrisma(field, provider, enumNames, tableName, inlineEnums) {
  const raw = String(field.type ?? "TEXT").trim().toUpperCase();
  const size = field.size !== undefined && field.size !== null && field.size !== "" ? String(field.size) : null;

  // PostgreSQL enum type
  if (enumNames.has(field.type)) {
    return { type: field.type, dbAttr: "" };
  }

  // MySQL inline ENUM
  if (raw === "ENUM" && Array.isArray(field.values) && field.values.length) {
    const genericNames = new Set(["type", "status", "kind", "state", "mode"]);
    const baseName = genericNames.has(field.name)
      ? `${tableName}_${field.name}`
      : field.name;
    let enumName = sanitizeIdent(baseName);
    const sig = field.values.join("|");
    if (inlineEnums.has(enumName) && inlineEnums.get(enumName).join("|") !== sig) {
      enumName = sanitizeIdent(`${tableName}_${field.name}`);
    }
    inlineEnums.set(enumName, field.values);
    return { type: enumName, dbAttr: "" };
  }

  let type = "String";
  let dbAttr = "";

  switch (raw) {
    case "INT":
    case "INTEGER":
    case "MEDIUMINT":
    case "SMALLINT":
    case "TINYINT":
      type = "Int";
      if (provider === "mysql" && field.unsigned) dbAttr = "@db.UnsignedInt";
      else if (raw === "SMALLINT" && provider !== "sqlite") dbAttr = "@db.SmallInt";
      else if (raw === "TINYINT" && provider === "mysql") dbAttr = "@db.TinyInt";
      break;
    case "SERIAL":
      type = "Int";
      break;
    case "BIGINT":
    case "BIGSERIAL":
      type = "BigInt";
      if (provider === "mysql" && field.unsigned) dbAttr = "@db.UnsignedBigInt";
      break;
    case "FLOAT":
    case "REAL":
    case "DOUBLE":
    case "DOUBLE PRECISION":
      type = "Float";
      break;
    case "DECIMAL":
    case "NUMERIC":
      type = "Decimal";
      if (size && provider !== "sqlite") dbAttr = `@db.Decimal(${size})`;
      break;
    case "BOOLEAN":
    case "BOOL":
    case "BIT":
      type = "Boolean";
      break;
    case "UUID":
      type = "String";
      if (provider === "postgresql") dbAttr = "@db.Uuid";
      else if (provider === "mysql") dbAttr = "@db.VarChar(36)";
      break;
    case "VARCHAR":
      type = "String";
      if (size && provider !== "sqlite" && size !== "191") dbAttr = `@db.VarChar(${size})`;
      break;
    case "CHAR":
      type = "String";
      if (size && provider !== "sqlite") dbAttr = `@db.Char(${size})`;
      break;
    case "TEXT":
      type = "String";
      if (provider === "mysql") dbAttr = "@db.Text";
      break;
    case "MEDIUMTEXT":
      type = "String";
      if (provider === "mysql") dbAttr = "@db.MediumText";
      break;
    case "LONGTEXT":
      type = "String";
      if (provider === "mysql") dbAttr = "@db.LongText";
      break;
    case "DATETIME":
    case "TIMESTAMP":
    case "TIMESTAMPTZ":
      type = "DateTime";
      if (raw === "DATETIME" && size && provider === "mysql") dbAttr = `@db.DateTime(${size})`;
      else if (raw === "TIMESTAMPTZ" && provider === "postgresql") dbAttr = "@db.Timestamptz";
      break;
    case "DATE":
      type = "DateTime";
      if (provider !== "sqlite") dbAttr = "@db.Date";
      break;
    case "JSON":
    case "JSONB":
      type = "Json";
      break;
    case "BLOB":
    case "LONGBLOB":
    case "MEDIUMBLOB":
    case "BYTEA":
      type = "Bytes";
      break;
    default:
      type = "String";
  }

  return { type, dbAttr };
}

function formatDefault(field, prismaType, provider, enumValues) {
  if (field.increment) return "@default(autoincrement())";
  const def = field.default;
  if (def === undefined || def === null || def === "") return "";
  const str = String(def).trim();
  if (!str) return "";

  // Common author timestamp/ULID conventions
  if (/^uuid\(\)$/i.test(str)) return "@default(uuid())";
  if (/^(?:now\(\)|current_timestamp(?:\(\))?)$/i.test(str)) return "@default(now())";
  if (/^ulid_as_uuid\(\)$/i.test(str) || /^gen_created_at\(\)$/i.test(str) || /^gen_created_at_hk_timestr\(\)$/i.test(str)) {
    return `@default(dbgenerated("${str}"))`;
  }
  if (/^\(.*\)$/.test(str) || /[()]/.test(str)) {
    return `@default(dbgenerated("${str.replace(/"/g, '\\"')}"))`;
  }

  if (prismaType === "Boolean") {
    if (str.toLowerCase() === "true" || str === "1") return "@default(true)";
    if (str.toLowerCase() === "false" || str === "0") return "@default(false)";
  }
  if (prismaType === "Int" || prismaType === "BigInt" || prismaType === "Float" || prismaType === "Decimal") {
    if (/^-?\d+(?:\.\d+)?$/.test(str)) return `@default(${str})`;
  }
  if (enumValues && enumValues.includes(str)) {
    return `@default(${str})`;
  }
  if (prismaType === "String") {
    const unquoted = str.replace(/^'(.*)'$/, "$1").replace(/^"(.*)"$/, "$1");
    return `@default("${unquoted.replace(/"/g, '\\"')}")`;
  }
  return `@default(dbgenerated("${str.replace(/"/g, '\\"')}"))`;
}

export function diagramToPrisma(diagram, { provider, prismaVersion = 7 } = {}) {
  const effectiveProvider = provider || databaseToProvider(diagram.database);
  const tables = (diagram.tables ?? []).filter((t) => !t.hidden);
  const allRels = diagram.relationships ?? diagram.references ?? [];
  const fkRels = allRels.filter((r) => !r.kind || r.kind === "fk");

  const tableById = new Map(tables.map((t) => [t.id, t]));
  const fieldById = new Map();
  for (const t of tables) {
    for (const f of t.fields ?? []) fieldById.set(f.id, { table: t, field: f });
  }

  const enumMap = new Map();
  for (const e of diagram.enums ?? []) {
    if (e?.name) enumMap.set(e.name, e.values ?? []);
  }
  const inlineEnums = new Map();

  // Resolve FKs between tables and detect pairs with >1 FK (need @relation("name"))
  const resolvedFks = [];
  const pairCount = new Map();
  for (const r of fkRels) {
    const startT = tableById.get(r.startTableId);
    const endT = tableById.get(r.endTableId);
    if (!startT || !endT) continue;
    const rawPairs =
      Array.isArray(r.fields) && r.fields.length
        ? r.fields
        : [{ startFieldId: r.startFieldId, endFieldId: r.endFieldId }];
    const startCols = rawPairs
      .map((p) => fieldById.get(p.startFieldId)?.field.name)
      .filter(Boolean);
    const endCols = rawPairs
      .map((p) => fieldById.get(p.endFieldId)?.field.name)
      .filter(Boolean);
    if (!startCols.length || startCols.length !== endCols.length) continue;

    const pairKey = [startT.name, endT.name].sort().join("::");
    pairCount.set(pairKey, (pairCount.get(pairKey) ?? 0) + 1);

    const startFields = startCols.map((c) => startT.fields.find((f) => f.name === c));
    const isOptional = startFields.some((f) => f && !f.notNull && !f.primary);
    const pkCols = (startT.fields ?? []).filter((f) => f.primary).map((f) => f.name);
    const matchesEntirePk =
      pkCols.length === startCols.length &&
      startCols.every((c) => pkCols.includes(c));
    const matchesUniqueConstraint = (startT.uniqueConstraints ?? []).some(
      (uc) =>
        Array.isArray(uc.fields) &&
        uc.fields.length === startCols.length &&
        uc.fields.every((c) => startCols.includes(c)),
    );
    const isSingleUnique = startCols.length === 1 && Boolean(startFields[0]?.unique);
    const isOneToOne = isSingleUnique || matchesEntirePk || matchesUniqueConstraint;

    resolvedFks.push({
      id: r.id,
      name: r.name,
      startTable: startT.name,
      endTable: endT.name,
      startCols,
      endCols,
      isOptional,
      isOneToOne,
      onDelete: mapConstraintAction(r.deleteConstraint),
      onUpdate: mapConstraintAction(r.updateConstraint),
      pairKey,
      isSelf: startT.name === endT.name,
    });
  }

  // Group outgoing & incoming relations by table name
  const outgoing = new Map(tables.map((t) => [t.name, []]));
  const incoming = new Map(tables.map((t) => [t.name, []]));
  for (const fk of resolvedFks) {
    const needsDisambiguation = fk.isSelf || (pairCount.get(fk.pairKey) ?? 0) > 1;
    const relLabel = needsDisambiguation
      ? `${fk.startTable}_${fk.startCols.join("_")}_to_${fk.endTable}`
      : null;
    fk.relLabel = relLabel;
    outgoing.get(fk.startTable)?.push(fk);
    incoming.get(fk.endTable)?.push(fk);
  }

  const lines = [];
  lines.push("generator client {");
  lines.push('  provider = "prisma-client-js"');
  lines.push("}");
  lines.push("");
  lines.push("datasource db {");
  lines.push(`  provider = "${effectiveProvider}"`);
  if (Number(prismaVersion) < 7) {
    lines.push('  url      = env("DATABASE_URL")');
  }
  lines.push("}");
  lines.push("");

  const modelBlocks = [];

  for (const t of tables) {
    const mLines = [];
    const modelName = sanitizeIdent(t.name);
    if (t.note?.trim()) {
      for (const noteLine of t.note.trim().split("\n")) {
        mLines.push(`/// ${noteLine}`);
      }
    }
    mLines.push(`model ${modelName} {`);

    const fields = t.fields ?? [];
    const pkFields = fields.filter((f) => f.primary);
    const isCompositePk = pkFields.length > 1;
    const usedNames = new Set(fields.map((f) => sanitizeIdent(f.name)));

    for (const f of fields) {
      const colName = sanitizeIdent(f.name);
      const { type, dbAttr } = sqlTypeToPrisma(f, effectiveProvider, enumMap, t.name, inlineEnums);
      const enumVals = enumMap.get(type) ?? inlineEnums.get(type) ?? null;
      const optional = !f.notNull && !f.primary;
      const listMod = f.isArray && effectiveProvider === "postgresql" ? "[]" : "";
      const typeToken = `${type}${listMod}${optional && !listMod ? "?" : ""}`;

      const attrs = [];
      if (f.primary && !isCompositePk) attrs.push("@id");
      if (f.unique && !f.primary) attrs.push("@unique");
      const defAttr = formatDefault(f, type, effectiveProvider, enumVals);
      if (defAttr) attrs.push(defAttr);
      if (dbAttr) attrs.push(dbAttr);
      if (colName !== f.name) attrs.push(`@map("${f.name}")`);

      mLines.push(`  ${colName} ${typeToken}${attrs.length ? ` ${attrs.join(" ")}` : ""}`);
    }

    // Outgoing FK relation fields
    const outFks = outgoing.get(t.name) ?? [];
    const inFks = incoming.get(t.name) ?? [];
    if (outFks.length || inFks.length) mLines.push("");

    for (const fk of outFks) {
      let prop = sanitizeIdent(fk.endTable);
      if (usedNames.has(prop)) {
        prop = sanitizeIdent(`${fk.endTable}_via_${fk.startCols.join("_")}`);
      }
      let suffix = 2;
      while (usedNames.has(prop)) {
        prop = sanitizeIdent(`${fk.endTable}_${suffix++}`);
      }
      usedNames.add(prop);

      const relParts = [];
      if (fk.relLabel) relParts.push(`"${fk.relLabel}"`);
      relParts.push(`fields: [${fk.startCols.map(sanitizeIdent).join(", ")}]`);
      relParts.push(`references: [${fk.endCols.map(sanitizeIdent).join(", ")}]`);
      if (fk.onDelete) relParts.push(`onDelete: ${fk.onDelete}`);
      if (fk.onUpdate) relParts.push(`onUpdate: ${fk.onUpdate}`);

      const targetModel = sanitizeIdent(fk.endTable);
      mLines.push(`  ${prop} ${targetModel}${fk.isOptional ? "?" : ""} @relation(${relParts.join(", ")})`);
    }

    // Incoming inverse relation fields
    for (const fk of inFks) {
      const baseProp = toCamel(fk.startTable);
      let prop = fk.isOneToOne ? baseProp : `${baseProp}s`;
      if (usedNames.has(prop)) {
        prop = sanitizeIdent(`${baseProp}_by_${fk.startCols.join("_")}`);
      }
      let suffix = 2;
      while (usedNames.has(prop)) {
        prop = sanitizeIdent(`${baseProp}_${suffix++}`);
      }
      usedNames.add(prop);

      const sourceModel = sanitizeIdent(fk.startTable);
      const relAttr = fk.relLabel ? ` @relation("${fk.relLabel}")` : "";
      mLines.push(`  ${prop} ${sourceModel}${fk.isOneToOne ? "?" : "[]"}${relAttr}`);
    }

    // Block attributes: @@id, @@unique, @@index, @@map
    const blockAttrs = [];
    if (isCompositePk) {
      blockAttrs.push(`  @@id([${pkFields.map((f) => sanitizeIdent(f.name)).join(", ")}])`);
    }
    for (const uc of t.uniqueConstraints ?? []) {
      if (Array.isArray(uc.fields) && uc.fields.length) {
        blockAttrs.push(`  @@unique([${uc.fields.map(sanitizeIdent).join(", ")}])`);
      }
    }
    for (const idx of t.indices ?? []) {
      if (Array.isArray(idx.fields) && idx.fields.length) {
        const attr = idx.unique ? "@@unique" : "@@index";
        blockAttrs.push(`  ${attr}([${idx.fields.map(sanitizeIdent).join(", ")}])`);
      }
    }
    if (modelName !== t.name) {
      blockAttrs.push(`  @@map("${t.name}")`);
    }
    if (blockAttrs.length) {
      mLines.push("");
      mLines.push(...blockAttrs);
    }

    mLines.push("}");
    modelBlocks.push(mLines.join("\n"));
  }

  // Emit enums before models
  const allEnums = new Map([...enumMap, ...inlineEnums]);
  for (const [enumName, values] of allEnums) {
    lines.push(`enum ${enumName} {`);
    for (const v of values) lines.push(`  ${v}`);
    lines.push("}");
    lines.push("");
  }

  lines.push(modelBlocks.join("\n\n"));
  lines.push("");
  return lines.join("\n");
}

const { positional, flags } = parseArgs(process.argv.slice(2));
const diagramPath = positional[0];
if (!diagramPath) {
  fail(
    "Usage: bun to-prisma.mjs <diagram.json> [--out schema.prisma] [--provider mysql|postgresql|sqlite|sqlserver] [--prisma-version 7|6]",
  );
}

let rawDiagram;
try {
  rawDiagram = JSON.parse(fs.readFileSync(path.resolve(diagramPath), "utf8"));
} catch (error) {
  fail(`Could not read ${diagramPath}: ${error.message}`);
}

const prisma = diagramToPrisma(rawDiagram, {
  provider: flags.provider ? String(flags.provider).toLowerCase() : undefined,
  prismaVersion: flags["prisma-version"] ? Number(flags["prisma-version"]) : 7,
});

if (flags.out) {
  const outPath = path.resolve(String(flags.out));
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, prisma);
  console.log(`Wrote ${outPath} (${(rawDiagram.tables ?? []).length} models)`);
} else {
  process.stdout.write(prisma);
}
