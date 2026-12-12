// Converts imported SQL diagram objects into the compact lossless spec AND
// replays sequences of SQL migration files (CREATE/ALTER/DROP/RENAME/INDEX/ENUM).
import fs from "node:fs";
import path from "node:path";
import { stripBatchSeparators } from "./runtime.mjs";
import { fkCardinalityFor } from "./lib.mjs";

export function nameFromSqlFile(file) {
  const stat = fs.existsSync(file) ? fs.statSync(file) : null;
  const base = stat?.isDirectory()
    ? path.basename(path.resolve(file))
    : path.basename(String(file), path.extname(String(file)));
  const stem = base
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!stem) return "Imported schema";
  return stem.charAt(0).toUpperCase() + stem.slice(1);
}

/**
 * Natural/Flyway/Prisma-aware sort key for a SQL migration file path.
 * - Flyway: V0__baseline.sql, V1__..., V2__..., V10__... (numeric version tuple)
 * - Prisma: .../20260814041119_name/migration.sql (timestamp folder)
 * - Generic: natural numeric segment order (001_init.sql < 002_add.sql < 10_end.sql)
 */
export function sortMigrationFiles(files) {
  const keyOf = (filePath) => {
    const base = path.basename(filePath);
    const parent = path.basename(path.dirname(filePath));
    const flyway = base.match(/^V(\d+(?:[._]\d+)*)__/i);
    if (flyway) {
      return {
        kind: 0,
        nums: flyway[1].split(/[._]/).map((n) => Number(n)),
        tie: base,
      };
    }
    const prisma = base.toLowerCase() === "migration.sql" && /^\d{8,}/.test(parent);
    if (prisma) {
      return {
        kind: 1,
        nums: [Number(parent.match(/^(\d+)/)[1])],
        tie: parent,
      };
    }
    const leading = base.match(/^(\d+)/);
    return {
      kind: 2,
      nums: leading ? [Number(leading[1])] : [],
      tie: filePath,
    };
  };

  return [...files].sort((a, b) => {
    const ka = keyOf(a);
    const kb = keyOf(b);
    if (ka.kind !== kb.kind) return ka.kind - kb.kind;
    const len = Math.max(ka.nums.length, kb.nums.length);
    for (let i = 0; i < len; i++) {
      const va = ka.nums[i] ?? -1;
      const vb = kb.nums[i] ?? -1;
      if (va !== vb) return va - vb;
    }
    return ka.tie.localeCompare(kb.tie, undefined, { numeric: true });
  });
}

/** Collects .sql files from one or more file/directory paths in execution order. */
export function collectSqlFiles(inputs) {
  const found = [];
  const walk = (target) => {
    const resolved = path.resolve(target);
    const stat = fs.statSync(resolved);
    if (stat.isFile()) {
      found.push(resolved);
      return;
    }
    if (!stat.isDirectory()) return;
    const entries = fs.readdirSync(resolved, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      const full = path.join(resolved, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile() && /\.sql$/i.test(entry.name)) {
        found.push(full);
      }
    }
  };
  for (const input of inputs) walk(input);
  return sortMigrationFiles(found);
}

/** Strips SQL comments and splits into top-level statements safely. */
export function splitSqlStatements(rawSql) {
  const sql = stripBatchSeparators(rawSql.replace(/^\uFEFF/, ""));
  const statements = [];
  let current = "";
  let i = 0;
  let inSingle = false;
  let inDouble = false;
  let inBacktick = false;
  let dollarTag = null;

  while (i < sql.length) {
    const ch = sql[i];
    const next = sql[i + 1];

    if (dollarTag) {
      if (sql.startsWith(dollarTag, i)) {
        current += dollarTag;
        i += dollarTag.length;
        dollarTag = null;
        continue;
      }
      current += ch;
      i += 1;
      continue;
    }

    if (!inSingle && !inDouble && !inBacktick) {
      // Line comments: -- ... or # ...
      if ((ch === "-" && next === "-") || ch === "#") {
        while (i < sql.length && sql[i] !== "\n") i += 1;
        continue;
      }
      // Block comments: /* ... */
      if (ch === "/" && next === "*") {
        i += 2;
        while (i < sql.length && !(sql[i] === "*" && sql[i + 1] === "/")) i += 1;
        i += 2;
        continue;
      }
      // PostgreSQL dollar-quoting: $$ or $tag$
      if (ch === "$") {
        const match = sql.slice(i).match(/^\$[A-Za-z0-9_]*\$/);
        if (match) {
          dollarTag = match[0];
          current += dollarTag;
          i += dollarTag.length;
          continue;
        }
      }
    }

    if (ch === "'" && !inDouble && !inBacktick) {
      current += ch;
      if (inSingle && next === "'") {
        current += next;
        i += 2;
        continue;
      }
      if (inSingle && sql[i - 1] === "\\") {
        i += 1;
        continue;
      }
      inSingle = !inSingle;
      i += 1;
      continue;
    }
    if (ch === '"' && !inSingle && !inBacktick) {
      inDouble = !inDouble;
      current += ch;
      i += 1;
      continue;
    }
    if (ch === "`" && !inSingle && !inDouble) {
      inBacktick = !inBacktick;
      current += ch;
      i += 1;
      continue;
    }

    if (ch === ";" && !inSingle && !inDouble && !inBacktick) {
      const trimmed = current.trim();
      if (trimmed) statements.push(trimmed);
      current = "";
      i += 1;
      continue;
    }

    current += ch;
    i += 1;
  }

  const tail = current.trim();
  if (tail) statements.push(tail);
  return statements;
}

function unquoteIdent(raw) {
  const s = String(raw ?? "").trim();
  // Strip optional schema prefix (e.g., `public`.`users` -> users)
  const parts = s.split(".");
  const last = parts[parts.length - 1].trim();
  return last.replace(/^[`"\[]|[`"\]]$/g, "");
}

function splitTopLevelComma(text) {
  const out = [];
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  let inBacktick = false;
  let cur = "";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "'" && !inDouble && !inBacktick) {
      inSingle = !inSingle;
      cur += ch;
    } else if (ch === '"' && !inSingle && !inBacktick) {
      inDouble = !inDouble;
      cur += ch;
    } else if (ch === "`" && !inSingle && !inDouble) {
      inBacktick = !inBacktick;
      cur += ch;
    } else if (!inSingle && !inDouble && !inBacktick) {
      if (ch === "(") depth += 1;
      else if (ch === ")") depth = Math.max(0, depth - 1);
      if (ch === "," && depth === 0) {
        if (cur.trim()) out.push(cur.trim());
        cur = "";
        continue;
      }
      cur += ch;
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

function normalizeSqlType(rawType, dialect) {
  const upper = rawType.trim().toUpperCase().replace(/\s+/g, " ");
  if (dialect === "mysql" || dialect === "mariadb") {
    if (upper === "INT") return "INTEGER";
    if (upper === "BOOL") return "BOOLEAN";
    if (upper === "DOUBLE PRECISION") return "DOUBLE";
  }
  if (dialect === "postgresql") {
    if (upper === "INT" || upper === "INT4") return "INTEGER";
    if (upper === "INT8") return "BIGINT";
    if (upper === "INT2") return "SMALLINT";
    if (upper === "BOOL") return "BOOLEAN";
    if (upper === "CHARACTER VARYING") return "VARCHAR";
    if (upper === "TIMESTAMP WITH TIME ZONE") return "TIMESTAMPTZ";
    if (upper === "TIMESTAMP WITHOUT TIME ZONE") return "TIMESTAMP";
  }
  return upper;
}

function parseColumnDefinition(defText, dialect) {
  const text = defText.trim();
  const identMatch = text.match(/^(`[^`]+`|"[^"]+"|\[[^\]]+\]|[A-Za-z_][A-Za-z0-9_$]*)\s+([\s\S]+)$/);
  if (!identMatch) return null;
  const name = unquoteIdent(identMatch[1]);
  let rest = identMatch[2].trim();

  // Extract type + optional (size) or ENUM(...)
  let typeName = "";
  let size;
  let values;
  const enumMatch = rest.match(/^(ENUM|SET)\s*\(([^)]+)\)/i);
  if (enumMatch) {
    typeName = enumMatch[1].toUpperCase();
    values = splitTopLevelComma(enumMatch[2]).map((v) => v.trim().replace(/^'|'$/g, ""));
    rest = rest.slice(enumMatch[0].length).trim();
  } else {
    const typeMatch = rest.match(
      /^(DOUBLE\s+PRECISION|CHARACTER\s+VARYING|TIMESTAMP\s+(?:WITH|WITHOUT)\s+TIME\s+ZONE|[A-Za-z_][A-Za-z0-9_]*)\s*(?:\(\s*([^)]+)\s*\))?(\[\])?/i,
    );
    if (!typeMatch) return null;
    typeName = normalizeSqlType(typeMatch[1], dialect);
    if (typeMatch[2]) size = typeMatch[2].replace(/\s+/g, "");
    rest = rest.slice(typeMatch[0].length).trim();
  }

  const unsigned = /\bUNSIGNED\b/i.test(rest) ? true : undefined;
  const notNull = /\bNOT\s+NULL\b/i.test(rest);
  const primary = /\bPRIMARY\s+KEY\b/i.test(rest);
  const unique = /\bUNIQUE\b/i.test(rest);
  const increment = /\b(?:AUTO_INCREMENT|AUTOINCREMENT|GENERATED\s+(?:ALWAYS|BY\s+DEFAULT)\s+AS\s+IDENTITY|IDENTITY\s*\()/i.test(rest);

  let defaultVal = "";
  const defMatch = rest.match(
    /\bDEFAULT\s+((?:'(?:''|\\'|[^'])*')|(?:\((?:[^()]+|\([^()]*\))*\))|(?:[A-Za-z_][A-Za-z0-9_]*\([^)]*\))|(?:[^\s,]+))/i,
  );
  if (defMatch) {
    let rawDef = defMatch[1].trim();
    if (/^'.*'$/.test(rawDef)) rawDef = rawDef.slice(1, -1).replace(/''/g, "'");
    defaultVal = rawDef;
  }

  let check = "";
  const checkMatch = rest.match(/\bCHECK\s*\(([^)]+)\)/i);
  if (checkMatch) check = checkMatch[1].trim();

  const row = {
    name,
    type: typeName,
    primary,
    unique,
    notNull: notNull || primary,
    increment,
    default: defaultVal,
    check,
  };
  if (unsigned) row.unsigned = true;
  if (size !== undefined) row.size = size;
  if (values) row.values = values;
  return row;
}

function normalizeFkAction(raw) {
  const s = String(raw ?? "").trim().toLowerCase().replace(/\s+/g, " ");
  if (s === "cascade") return "Cascade";
  if (s === "restrict") return "Restrict";
  if (s === "set null") return "Set null";
  if (s === "set default") return "Set default";
  return "No action";
}

/**
 * Replays an ordered sequence of SQL files (e.g. Flyway V0..Vn or Prisma
 * migrations) into a unified spec object. Handles CREATE TABLE, ALTER TABLE
 * (ADD/MODIFY/CHANGE/ALTER/DROP/RENAME COLUMN, ADD/DROP FK/PK/UNIQUE/INDEX),
 * DROP TABLE, RENAME TABLE, CREATE/DROP INDEX, and CREATE/ALTER TYPE ENUM.
 */
export function replaySqlFiles(files, rt, {
  name,
  dialect = "auto",
  outputDatabase = null,
  comments = true,
}) {
  const warnings = [];
  const allTexts = files.map((file) => ({
    file,
    text: fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""),
  }));
  const combined = allTexts.map((entry) => entry.text).join("\n;\n");

  // Detect dialect once on the combined SQL (or use explicit dialect)
  let resolvedDialect = dialect;
  if (resolvedDialect === "auto") {
    try {
      const probe = rt.parseSql(combined, "auto", outputDatabase ?? "auto");
      resolvedDialect = probe.dialect;
    } catch {
      // Fallback: detect by syntax hints on the combined text
      if (/`/.test(combined) || /\bAUTO_INCREMENT\b/i.test(combined)) resolvedDialect = "mysql";
      else if (/\bSERIAL\b|\bTIMESTAMPTZ\b|\bJSONB\b|::/i.test(combined)) resolvedDialect = "postgresql";
      else if (/\bAUTOINCREMENT\b/i.test(combined)) resolvedDialect = "sqlite";
      else resolvedDialect = "mysql";
    }
  }
  const finalDatabase = outputDatabase ?? resolvedDialect;

  // Working state keyed by table name
  const tables = new Map();
  const associations = [];
  const enums = new Map();
  const commentLines = [];

  const getTable = (tableName) => tables.get(tableName) ?? null;

  const upsertAssociation = (assoc) => {
    const key = `${assoc.from.table}:${assoc.pairs.map((p) => `${p.from}->${p.to}`).join("|")}`;
    const exists = associations.some(
      (a) => `${a.from.table}:${a.pairs.map((p) => `${p.from}->${p.to}`).join("|")}` === key,
    );
    if (exists) {
      warnings.push(`Skipped duplicate foreign key "${assoc.name}".`);
      return;
    }
    associations.push(assoc);
  };

  for (const { file, text } of allTexts) {
    const relLabel = path.basename(file);
    const statements = splitSqlStatements(text);
    for (const stmt of statements) {
      const upper = stmt.trim().toUpperCase();

      // 1. CREATE TABLE
      if (/^CREATE\s+(?:TEMPORARY\s+)?TABLE\b/i.test(stmt)) {
        let parsed = null;
        try {
          parsed = rt.parseSql(stmt, resolvedDialect, finalDatabase);
        } catch (err) {
          warnings.push(`${relLabel}: parser could not parse CREATE TABLE (${err.message}); skipped.`);
          continue;
        }
        const { spec: chunk, warnings: chunkWarnings } = sqlDiagramToSpec(parsed.diagram, {
          name,
          database: finalDatabase,
          comments,
        });
        warnings.push(...chunkWarnings);
        for (const t of chunk.tables) {
          tables.set(t.name, t);
        }
        for (const a of chunk.associations) upsertAssociation(a);
        for (const n of chunk.notes) {
          if (n.content) commentLines.push(...n.content.split("\n"));
        }
        continue;
      }

      // 2. DROP TABLE
      const dropTableMatch = stmt.match(/^DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?(.+)$/i);
      if (dropTableMatch) {
        const names = splitTopLevelComma(dropTableMatch[1]).map((s) =>
          unquoteIdent(s.replace(/\s+(?:CASCADE|RESTRICT)\b/i, "")),
        );
        for (const tName of names) {
          tables.delete(tName);
          for (let i = associations.length - 1; i >= 0; i--) {
            if (associations[i].from.table === tName || associations[i].to.table === tName) {
              associations.splice(i, 1);
            }
          }
        }
        continue;
      }

      // 3. RENAME TABLE old TO new
      if (/^RENAME\s+TABLE\b/i.test(stmt)) {
        const body = stmt.replace(/^RENAME\s+TABLE\s+/i, "");
        for (const pair of splitTopLevelComma(body)) {
          const m = pair.match(/^(.+?)\s+TO\s+(.+)$/i);
          if (!m) continue;
          const oldName = unquoteIdent(m[1]);
          const newName = unquoteIdent(m[2]);
          const table = getTable(oldName);
          if (table) {
            tables.delete(oldName);
            table.name = newName;
            tables.set(newName, table);
            for (const a of associations) {
              if (a.from.table === oldName) a.from.table = newName;
              if (a.to.table === oldName) a.to.table = newName;
            }
          }
        }
        continue;
      }

      // 4. ALTER TABLE
      const alterMatch = stmt.match(/^ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?(`[^`]+`|"[^"]+"|\[[^\]]+\]|[^\s(]+)\s+([\s\S]+)$/i);
      if (alterMatch) {
        const tableName = unquoteIdent(alterMatch[1]);
        const table = getTable(tableName);
        if (!table) {
          warnings.push(`${relLabel}: ALTER TABLE "${tableName}" refers to a table not yet created in these SQL files.`);
          continue;
        }
        const actions = splitTopLevelComma(alterMatch[2]);
        for (const action of actions) {
          // RENAME TO
          const renameTable = action.match(/^RENAME\s+TO\s+(.+)$/i);
          if (renameTable) {
            const newName = unquoteIdent(renameTable[1]);
            tables.delete(tableName);
            table.name = newName;
            tables.set(newName, table);
            for (const a of associations) {
              if (a.from.table === tableName) a.from.table = newName;
              if (a.to.table === tableName) a.to.table = newName;
            }
            continue;
          }

          // RENAME COLUMN old TO new
          const renameCol = action.match(/^RENAME\s+COLUMN\s+([^\s]+)\s+TO\s+([^\s]+)$/i);
          if (renameCol) {
            const oldCol = unquoteIdent(renameCol[1]);
            const newCol = unquoteIdent(renameCol[2]);
            const row = table.rows.find((r) => r.name === oldCol);
            if (row) row.name = newCol;
            for (const a of associations) {
              if (a.from.table === table.name) {
                if (a.from.row === oldCol) a.from.row = newCol;
                a.pairs.forEach((p) => { if (p.from === oldCol) p.from = newCol; });
              }
              if (a.to.table === table.name) {
                if (a.to.row === oldCol) a.to.row = newCol;
                a.pairs.forEach((p) => { if (p.to === oldCol) p.to = newCol; });
              }
            }
            continue;
          }

          // ADD [CONSTRAINT name] FOREIGN KEY (...) REFERENCES ...
          const fkMatch = action.match(
            /^ADD\s+(?:CONSTRAINT\s+([^\s]+)\s+)?FOREIGN\s+KEY\s*(?:[^\s(]+\s*)?\(([^)]+)\)\s+REFERENCES\s+([^\s(]+)\s*\(([^)]+)\)([\s\S]*)$/i,
          );
          if (fkMatch) {
            const fkName = fkMatch[1] ? unquoteIdent(fkMatch[1]) : undefined;
            const fromCols = splitTopLevelComma(fkMatch[2]).map(unquoteIdent);
            const refTable = unquoteIdent(fkMatch[3]);
            const toCols = splitTopLevelComma(fkMatch[4]).map(unquoteIdent);
            const tail = fkMatch[5] ?? "";
            const onDel = tail.match(/\bON\s+DELETE\s+(NO\s+ACTION|RESTRICT|CASCADE|SET\s+NULL|SET\s+DEFAULT)/i);
            const onUpd = tail.match(/\bON\s+UPDATE\s+(NO\s+ACTION|RESTRICT|CASCADE|SET\s+NULL|SET\s+DEFAULT)/i);
            const pairs = fromCols.map((from, idx) => ({ from, to: toCols[idx] ?? toCols[0] }));
            upsertAssociation({
              from: { table: table.name, row: pairs[0].from },
              to: { table: refTable, row: pairs[0].to },
              pairs,
              name: fkName ?? `fk_${table.name}_${pairs[0].from}_${refTable}`,
              cardinality: fkCardinalityFor(table, fromCols),
              onDelete: normalizeFkAction(onDel?.[1]),
              onUpdate: normalizeFkAction(onUpd?.[1]),
            });
            continue;
          }

          // DROP FOREIGN KEY / DROP CONSTRAINT
          const dropFk = action.match(/^DROP\s+(?:FOREIGN\s+KEY|CONSTRAINT)\s+(?:IF\s+EXISTS\s+)?([^\s;]+)/i);
          if (dropFk) {
            const cName = unquoteIdent(dropFk[1]);
            for (let i = associations.length - 1; i >= 0; i--) {
              if (associations[i].from.table === table.name && associations[i].name === cName) {
                associations.splice(i, 1);
              }
            }
            table.uniqueConstraints = (table.uniqueConstraints ?? []).filter((uc) => uc.name !== cName);
            continue;
          }

          // ADD [CONSTRAINT name] PRIMARY KEY (cols)
          const addPk = action.match(/^ADD\s+(?:CONSTRAINT\s+[^\s]+\s+)?PRIMARY\s+KEY\s*\(([^)]+)\)/i);
          if (addPk) {
            const pkCols = new Set(splitTopLevelComma(addPk[1]).map(unquoteIdent));
            for (const row of table.rows) row.primary = pkCols.has(row.name);
            continue;
          }
          if (/^DROP\s+PRIMARY\s+KEY\b/i.test(action)) {
            for (const row of table.rows) row.primary = false;
            continue;
          }

          // ADD [CONSTRAINT name] UNIQUE [INDEX|KEY] [name] (cols)
          const addUnique = action.match(
            /^ADD\s+(?:CONSTRAINT\s+([^\s]+)\s+)?UNIQUE(?:\s+(?:INDEX|KEY))?(?:\s+([^\s(]+))?\s*\(([^)]+)\)/i,
          );
          if (addUnique) {
            const cols = splitTopLevelComma(addUnique[3]).map(unquoteIdent);
            const uName = unquoteIdent(addUnique[1] ?? addUnique[2] ?? `${table.name}_${cols.join("_")}_unique`);
            if (cols.length === 1) {
              const row = table.rows.find((r) => r.name === cols[0]);
              if (row) row.unique = true;
            } else {
              table.uniqueConstraints = table.uniqueConstraints ?? [];
              table.uniqueConstraints.push({ name: uName, fields: cols });
            }
            continue;
          }

          // ADD INDEX|KEY [name] (cols)
          const addIdx = action.match(/^ADD\s+(?:INDEX|KEY)(?:\s+([^\s(]+))?\s*\(([^)]+)\)/i);
          if (addIdx) {
            const cols = splitTopLevelComma(addIdx[2]).map(unquoteIdent);
            const iName = unquoteIdent(addIdx[1] ?? `idx_${table.name}_${cols.join("_")}`);
            table.indices = table.indices ?? [];
            table.indices.push({ name: iName, unique: false, fields: cols });
            continue;
          }

          // DROP INDEX|KEY
          const dropIdx = action.match(/^DROP\s+(?:INDEX|KEY)\s+([^\s;]+)/i);
          if (dropIdx) {
            const iName = unquoteIdent(dropIdx[1]);
            table.indices = (table.indices ?? []).filter((idx) => idx.name !== iName);
            continue;
          }

          // ADD [COLUMN] [IF NOT EXISTS] <colDef>
          const addCol = action.match(/^ADD\s+(?:COLUMN\s+)?(?:IF\s+NOT\s+EXISTS\s+)?([\s\S]+)$/i);
          if (addCol && !/^(?:CONSTRAINT|PRIMARY|UNIQUE|INDEX|KEY|FOREIGN|CHECK)\b/i.test(addCol[1].trim())) {
            const cleanDef = addCol[1].replace(/\s+(?:FIRST|AFTER\s+[^\s]+)\s*$/i, "");
            const col = parseColumnDefinition(cleanDef, resolvedDialect);
            if (col) {
              const idx = table.rows.findIndex((r) => r.name === col.name);
              if (idx >= 0) table.rows[idx] = col;
              else table.rows.push(col);
            } else {
              warnings.push(`${relLabel}: could not parse ADD COLUMN "${action}" on "${table.name}".`);
            }
            continue;
          }

          // MODIFY [COLUMN] <colDef>
          const modCol = action.match(/^MODIFY\s+(?:COLUMN\s+)?([\s\S]+)$/i);
          if (modCol) {
            const cleanDef = modCol[1].replace(/\s+(?:FIRST|AFTER\s+[^\s]+)\s*$/i, "");
            const col = parseColumnDefinition(cleanDef, resolvedDialect);
            if (col) {
              const idx = table.rows.findIndex((r) => r.name === col.name);
              if (idx >= 0) {
                // Preserve primary flag if not repeated in MODIFY
                const prev = table.rows[idx];
                table.rows[idx] = { ...col, primary: col.primary || prev.primary };
              } else {
                table.rows.push(col);
              }
            } else {
              warnings.push(`${relLabel}: could not parse MODIFY COLUMN "${action}" on "${table.name}".`);
            }
            continue;
          }

          // CHANGE [COLUMN] oldCol <newColDef>
          const changeCol = action.match(/^CHANGE\s+(?:COLUMN\s+)?(`[^`]+`|"[^"]+"|[^\s]+)\s+([\s\S]+)$/i);
          if (changeCol) {
            const oldCol = unquoteIdent(changeCol[1]);
            const cleanDef = changeCol[2].replace(/\s+(?:FIRST|AFTER\s+[^\s]+)\s*$/i, "");
            const col = parseColumnDefinition(cleanDef, resolvedDialect);
            if (col) {
              const idx = table.rows.findIndex((r) => r.name === oldCol);
              if (idx >= 0) {
                const prev = table.rows[idx];
                table.rows[idx] = { ...col, primary: col.primary || prev.primary };
              } else {
                table.rows.push(col);
              }
              if (oldCol !== col.name) {
                for (const a of associations) {
                  if (a.from.table === table.name) {
                    if (a.from.row === oldCol) a.from.row = col.name;
                    a.pairs.forEach((p) => { if (p.from === oldCol) p.from = col.name; });
                  }
                  if (a.to.table === table.name) {
                    if (a.to.row === oldCol) a.to.row = col.name;
                    a.pairs.forEach((p) => { if (p.to === oldCol) p.to = col.name; });
                  }
                }
              }
            }
            continue;
          }

          // ALTER [COLUMN] col TYPE / SET NOT NULL / DROP NOT NULL / SET DEFAULT / DROP DEFAULT
          const pgAlterCol = action.match(/^ALTER\s+(?:COLUMN\s+)?(`[^`]+`|"[^"]+"|[^\s]+)\s+([\s\S]+)$/i);
          if (pgAlterCol) {
            const colName = unquoteIdent(pgAlterCol[1]);
            const sub = pgAlterCol[2].trim();
            const row = table.rows.find((r) => r.name === colName);
            if (row) {
              const typeCh = sub.match(/^(?:SET\s+DATA\s+)?TYPE\s+([A-Za-z0-9_ ]+?)(?:\(\s*([^)]+)\s*\))?(?:\s+USING\b|$)/i);
              if (typeCh) {
                row.type = normalizeSqlType(typeCh[1], resolvedDialect);
                if (typeCh[2]) row.size = typeCh[2].replace(/\s+/g, "");
                else delete row.size;
              } else if (/^SET\s+NOT\s+NULL/i.test(sub)) {
                row.notNull = true;
              } else if (/^DROP\s+NOT\s+NULL/i.test(sub)) {
                row.notNull = false;
              } else if (/^SET\s+DEFAULT\s+/i.test(sub)) {
                row.default = sub.replace(/^SET\s+DEFAULT\s+/i, "").trim().replace(/^'|'$/g, "");
              } else if (/^DROP\s+DEFAULT/i.test(sub)) {
                row.default = "";
              }
            }
            continue;
          }

          // DROP [COLUMN] [IF EXISTS] col
          const dropCol = action.match(/^DROP\s+(?:COLUMN\s+)?(?:IF\s+EXISTS\s+)?(`[^`]+`|"[^"]+"|[^\s]+)/i);
          if (dropCol) {
            const colName = unquoteIdent(dropCol[1]);
            table.rows = table.rows.filter((r) => r.name !== colName);
            for (let i = associations.length - 1; i >= 0; i--) {
              const a = associations[i];
              if (
                (a.from.table === table.name && a.pairs.some((p) => p.from === colName)) ||
                (a.to.table === table.name && a.pairs.some((p) => p.to === colName))
              ) {
                associations.splice(i, 1);
              }
            }
            continue;
          }

          warnings.push(`${relLabel}: unhandled ALTER TABLE action "${action.slice(0, 80)}" on "${table.name}".`);
        }
        continue;
      }

      // 5. CREATE [UNIQUE] INDEX
      const idxMatch = stmt.match(
        /^CREATE\s+(UNIQUE\s+)?INDEX\s+(?:CONCURRENTLY\s+)?(?:IF\s+NOT\s+EXISTS\s+)?([^\s]+)\s+ON\s+([^\s(]+)\s*(?:USING\s+\w+\s*)?\(([^)]+)\)/i,
      );
      if (idxMatch) {
        const isUnique = Boolean(idxMatch[1]);
        const idxName = unquoteIdent(idxMatch[2]);
        const tName = unquoteIdent(idxMatch[3]);
        const cols = splitTopLevelComma(idxMatch[4]).map((c) => unquoteIdent(c.split(/\s+/)[0]));
        const table = getTable(tName);
        if (table) {
          if (isUnique && cols.length === 1) {
            const row = table.rows.find((r) => r.name === cols[0]);
            if (row) row.unique = true;
          }
          table.indices = table.indices ?? [];
          table.indices.push({ name: idxName, unique: isUnique, fields: cols });
        }
        continue;
      }

      // 6. DROP INDEX
      const dropIdxStmt = stmt.match(/^DROP\s+INDEX\s+(?:CONCURRENTLY\s+)?(?:IF\s+EXISTS\s+)?([^\s]+)(?:\s+ON\s+([^\s]+))?/i);
      if (dropIdxStmt) {
        const idxName = unquoteIdent(dropIdxStmt[1]);
        const tName = dropIdxStmt[2] ? unquoteIdent(dropIdxStmt[2]) : null;
        for (const table of tables.values()) {
          if (tName && table.name !== tName) continue;
          table.indices = (table.indices ?? []).filter((idx) => idx.name !== idxName);
        }
        continue;
      }

      // 7. CREATE TYPE ... AS ENUM (...)
      const enumStmt = stmt.match(/^CREATE\s+TYPE\s+([^\s]+)\s+AS\s+ENUM\s*\(([^)]+)\)/i);
      if (enumStmt) {
        const eName = unquoteIdent(enumStmt[1]);
        const vals = splitTopLevelComma(enumStmt[2]).map((v) => v.trim().replace(/^'|'$/g, ""));
        enums.set(eName, { name: eName, values: vals });
        continue;
      }

      // 8. ALTER TYPE ... ADD VALUE '...'
      const alterEnum = stmt.match(/^ALTER\s+TYPE\s+([^\s]+)\s+ADD\s+VALUE\s+(?:IF\s+NOT\s+EXISTS\s+)?'([^']+)'/i);
      if (alterEnum) {
        const eName = unquoteIdent(alterEnum[1]);
        const existing = enums.get(eName) ?? { name: eName, values: [] };
        if (!existing.values.includes(alterEnum[2])) existing.values.push(alterEnum[2]);
        enums.set(eName, existing);
        continue;
      }

      // 9. Ignored non-table statements (views, triggers, functions, DML, SET, etc.)
      if (/^(?:CREATE\s+(?:OR\s+REPLACE\s+)?(?:MATERIALIZED\s+)?VIEW|CREATE\s+(?:OR\s+REPLACE\s+)?(?:FUNCTION|PROCEDURE|TRIGGER|EXTENSION|SCHEMA)|INSERT|UPDATE|DELETE|SET|USE|BEGIN|COMMIT|START\s+TRANSACTION)/i.test(upper)) {
        continue;
      }
      warnings.push(`${relLabel}: skipped unsupported statement "${stmt.slice(0, 72).replace(/\s+/g, " ")}".`);
    }
  }

  for (const association of associations) {
    const table = tables.get(association.from.table);
    association.cardinality = fkCardinalityFor(
      table,
      association.pairs.map((pair) => pair.from),
    );
  }

  const notes = [];
  if (comments && commentLines.length) {
    const limit = 120;
    const clipped = commentLines.slice(0, limit);
    if (commentLines.length > limit) clipped.push(`… ${commentLines.length - limit} more comment line(s) omitted.`);
    notes.push({ title: "SQL comments", content: clipped.join("\n"), width: 280 });
  }

  return {
    dialect: resolvedDialect,
    database: finalDatabase,
    spec: {
      name,
      database: finalDatabase,
      enums: [...enums.values()],
      tables: [...tables.values()],
      associations,
      classRelations: [],
      notes,
      areas: [],
    },
    warnings,
  };
}

/**
 * Converts the editor's importSQL() diagram object into the lossless spec.
 */
export function sqlDiagramToSpec(diagram, { name, database, comments = true }) {
  const warnings = [];
  const tableById = new Map((diagram.tables ?? []).map((table) => [table.id, table]));
  const fieldById = new Map();
  for (const table of diagram.tables ?? []) {
    for (const field of table.fields ?? []) {
      fieldById.set(field.id, { table, field });
    }
  }

  const tables = (diagram.tables ?? []).map((table) => ({
    name: table.name,
    rows: (table.fields ?? []).map((field) => {
      const row = {
        name: field.name,
        type: field.type,
        primary: Boolean(field.primary),
        unique: Boolean(field.unique),
        notNull: Boolean(field.notNull),
        increment: Boolean(field.increment),
        default: ["string", "number", "boolean"].includes(typeof field.default)
          ? field.default
          : "",
        check: field.check ?? "",
      };
      if (field.unsigned !== undefined) row.unsigned = Boolean(field.unsigned);
      if (field.isArray !== undefined) row.isArray = Boolean(field.isArray);
      if (field.size !== undefined && field.size !== "") row.size = field.size;
      if (Array.isArray(field.values) && field.values.length) row.values = field.values;
      return row;
    }),
    indices: table.indices ?? [],
    uniqueConstraints: table.uniqueConstraints ?? [],
  }));

  const associations = [];
  const seenPairs = new Set();
  for (const relationship of diagram.relationships ?? []) {
    if (relationship.kind && relationship.kind !== "fk") continue;
    const fromTable = tableById.get(relationship.startTableId);
    const toTable = tableById.get(relationship.endTableId);
    if (!fromTable || !toTable) {
      warnings.push(`Skipped relationship "${relationship.name}" because a table was not found.`);
      continue;
    }
    const rawPairs =
      Array.isArray(relationship.fields) && relationship.fields.length
        ? relationship.fields
        : [
            {
              startFieldId: relationship.startFieldId,
              endFieldId: relationship.endFieldId,
            },
          ];
    const pairs = rawPairs
      .map((pair) => ({
        from: fieldById.get(pair.startFieldId)?.field.name,
        to: fieldById.get(pair.endFieldId)?.field.name,
      }))
      .filter((pair) => pair.from && pair.to);
    if (!pairs.length) {
      warnings.push(`Skipped relationship "${relationship.name}" because its columns did not resolve.`);
      continue;
    }
    const key = `${fromTable.id}:${pairs.map((pair) => `${pair.from}->${pair.to}`).join("|")}`;
    if (seenPairs.has(key)) {
      warnings.push(`Skipped duplicate foreign key "${relationship.name}".`);
      continue;
    }
    seenPairs.add(key);
    associations.push({
      from: { table: fromTable.name, row: pairs[0].from },
      to: { table: toTable.name, row: pairs[0].to },
      pairs,
      name: relationship.name,
      cardinality: fkCardinalityFor(fromTable, pairs.map((pair) => pair.from)),
      onDelete: relationship.deleteConstraint ?? "No action",
      onUpdate: relationship.updateConstraint ?? "No action",
    });
  }

  const notes = [];
  if (comments) {
    const lines = [];
    for (const table of diagram.tables ?? []) {
      if (table.comment) lines.push(`${table.name}: ${table.comment}`);
      for (const field of table.fields ?? []) {
        if (field.comment) lines.push(`${table.name}.${field.name}: ${field.comment}`);
      }
    }
    if (lines.length) {
      const limit = 120;
      const clipped = lines.slice(0, limit);
      if (lines.length > limit) clipped.push(`… ${lines.length - limit} more comment line(s) omitted.`);
      notes.push({
        title: "SQL comments",
        content: clipped.join("\n"),
        width: 280,
      });
    }
  }

  return {
    spec: {
      name,
      database,
      enums: diagram.enums ?? [],
      types: diagram.types ?? [],
      tables,
      associations,
      classRelations: [],
      notes,
      areas: [],
    },
    warnings,
  };
}
