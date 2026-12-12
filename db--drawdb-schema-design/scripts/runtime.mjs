// Locates the drawdb-local checkout and loads the editor's own geometry,
// routing, validation, SQL import/export, and migration diff functions, so
// every script agrees with the desktop app.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const DEFAULT_LOCAL_REPOS = [
  "/Users/chingcheonglee/Repos/Javascript/drawdb-local",
];

function isRepo(root) {
  return (
    fs.existsSync(path.join(root, "src/utils/relationshipRouting.js")) &&
    fs.existsSync(path.join(root, "src/utils/routeChannels.js")) &&
    fs.existsSync(path.join(root, "src/utils/validateSchema.js"))
  );
}

/**
 * Resolution order: --repo, DRAWDB_REPO, the current directory and its
 * ancestors, then known local checkouts.
 */
export function findRepoRoot(explicit) {
  const candidates = [];
  if (explicit) candidates.push(explicit);
  if (process.env.DRAWDB_REPO) candidates.push(process.env.DRAWDB_REPO);
  let dir = process.cwd();
  for (;;) {
    candidates.push(dir);
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  for (const known of DEFAULT_LOCAL_REPOS) candidates.push(known);
  for (const candidate of candidates) {
    const root = path.resolve(candidate);
    if (isRepo(root)) return root;
  }
  return null;
}

export const SQL_DIALECTS = {
  mysql: "mysql",
  postgres: "postgresql",
  postgresql: "postgresql",
  pg: "postgresql",
  sqlite: "sqlite",
  sqlite3: "sqlite",
  mariadb: "mariadb",
  maria: "mariadb",
  mssql: "transactsql",
  sqlserver: "transactsql",
  "sql server": "transactsql",
  tsql: "transactsql",
  transactsql: "transactsql",
  oracle: "oraclesql",
  oraclesql: "oraclesql",
};

export function normalizeDialect(value, { allowAuto = true } = {}) {
  const key = String(value ?? "").trim().toLowerCase();
  if (allowAuto && key === "auto") return "auto";
  return SQL_DIALECTS[key] ?? null;
}

function dialectHints(sql) {
  const text = String(sql);
  const hints = {
    mysql: 0,
    postgresql: 0,
    sqlite: 0,
    mariadb: 0,
    transactsql: 0,
    oraclesql: 0,
  };
  const count = (pattern) => (text.match(pattern) ?? []).length;
  hints.mysql += count(/`/g) * 20 + count(/\bAUTO_INCREMENT\b/gi) * 30 + count(/\bENGINE\s*=/gi) * 20;
  hints.mariadb += count(/`/g) * 12 + count(/\bAUTO_INCREMENT\b/gi) * 18;
  hints.sqlite += count(/\bAUTOINCREMENT\b/gi) * 40 + count(/\bWITHOUT\s+ROWID\b/gi) * 20;
  hints.postgresql +=
    count(/\b(?:BIG)?SERIAL\b/gi) * 30 +
    count(/\bTIMESTAMPTZ\b/gi) * 30 +
    count(/\bJSONB\b/gi) * 20 +
    count(/::/g) * 10 +
    count(/\bRETURNING\b/gi) * 15;
  hints.transactsql +=
    count(/\bIDENTITY\s*\(/gi) * 30 +
    count(/^\s*GO\s*$/gim) * 30 +
    count(/\[dbo\]/gi) * 20 +
    count(/\bNVARCHAR\b/gi) * 10;
  hints.oraclesql +=
    count(/\bVARCHAR2\b/gi) * 30 +
    count(/\bNUMBER\s*\(/gi) * 20 +
    count(/\bFROM\s+dual\b/gi) * 20 +
    count(/\bCONNECT\s+BY\b/gi) * 20;
  return hints;
}

export function stripBatchSeparators(sql) {
  return String(sql)
    .replace(/^\s*GO\s*;?\s*$/gim, "")
    .replace(/^\s*\/\s*$/gm, "");
}

function installHeadlessDomShim() {
  if (typeof globalThis.window === "undefined") {
    globalThis.window = {
      getComputedStyle: () => ({ fontFamily: "sans-serif" }),
    };
  }
  if (typeof globalThis.getComputedStyle === "undefined") {
    globalThis.getComputedStyle = globalThis.window.getComputedStyle;
  }
  if (typeof globalThis.document === "undefined") {
    globalThis.document = {
      body: {},
      createElement: () => ({
        getContext: () => ({
          font: "400 14px sans-serif",
          measureText(text) {
            const match = String(this.font ?? "").match(/(\d+(?:\.\d+)?)px/);
            const px = match ? Number(match[1]) : 14;
            let width = 0;
            for (const ch of String(text ?? "")) {
              width += ch.charCodeAt(0) > 0x2e7f ? px : px * 0.58;
            }
            return { width };
          },
        }),
      }),
    };
  }
}

export async function loadRuntime(repoRoot) {
  const load = (file) => import(pathToFileURL(path.join(repoRoot, file)).href);
  const require = createRequire(path.join(repoRoot, "package.json"));
  const { Parser } = require("node-sql-parser");
  const { Parser: OracleParser } = require("oracle-sql-parser");
  const [
    routing,
    utils,
    channels,
    validateSchema,
    sqlImport,
    sqlExport,
    geometry,
    calcPath,
    diffMod,
    diffToSqlMod,
  ] = await Promise.all([
    load("src/utils/relationshipRouting.js"),
    load("src/utils/utils.js"),
    load("src/utils/routeChannels.js"),
    load("src/utils/validateSchema.js"),
    load("src/utils/importSQL/index.js"),
    load("src/utils/exportSQL/index.js"),
    load("src/utils/relationshipGeometry.js"),
    load("src/utils/calcPath.js"),
    load("src/utils/diff.js"),
    load("src/utils/migrations/diffToSQL.js"),
  ]);
  // Install headless DOM text-measurement shim AFTER module evaluation so
  // browser-only initializers (like i18next-browser-languagedetector) stay in
  // non-browser mode, while getTableHeight/measureFont can measure wrapped rows.
  installHeadlessDomShim();

  function parseSql(sql, dialect = "auto", diagramDatabase = "auto") {
    const normalized = normalizeDialect(dialect);
    if (!normalized) {
      throw new Error(
        `Unknown SQL dialect "${dialect}". Use mysql, postgresql, sqlite, mariadb, transactsql, oraclesql, or auto.`,
      );
    }
    const candidates =
      normalized === "auto"
        ? ["postgresql", "mysql", "sqlite", "mariadb", "transactsql", "oraclesql"]
        : [normalized];
    const errors = [];
    const successes = [];
    const source = stripBatchSeparators(sql);
    const hints = normalized === "auto" ? dialectHints(source) : {};
    for (const candidate of candidates) {
      try {
        let ast;
        if (candidate === "oraclesql") {
          ast = new OracleParser().parse(source);
        } else {
          ast = new Parser().astify(source, { database: candidate });
        }
        const targetDatabase = diagramDatabase === "auto" ? candidate : diagramDatabase;
        const diagram = sqlImport.importSQL(ast, candidate, targetDatabase, []);
        if (!diagram?.tables?.length) {
          throw new Error("no CREATE TABLE statement was found");
        }
        successes.push({
          diagram,
          dialect: candidate,
          ast,
          score:
            (hints[candidate] ?? 0) * 100000 +
            diagram.tables.length * 1000 +
            (diagram.relationships?.length ?? 0) * 10 +
            diagram.tables.reduce((total, table) => total + (table.fields?.length ?? 0), 0),
        });
        if (normalized !== "auto") break;
      } catch (error) {
        const location = error?.location?.start
          ? ` at line ${error.location.start.line}, column ${error.location.start.column}`
          : "";
        errors.push(`${candidate}${location}: ${error.message}`);
      }
    }
    if (successes.length) {
      successes.sort((a, b) => b.score - a.score);
      return successes[0];
    }
    throw new Error(
      [
        "Could not parse the SQL with any dialect.",
        ...errors.map((error) => `  ${error}`),
        "Pass --database <dialect> to force the syntax.",
      ].join("\n"),
    );
  }

  function parseSqlAst(sql, dialect = "mysql") {
    const normalized = normalizeDialect(dialect, { allowAuto: false }) ?? "mysql";
    const source = stripBatchSeparators(sql);
    if (normalized === "oraclesql") {
      return new OracleParser().parse(source);
    }
    return new Parser().astify(source, { database: normalized });
  }

  return {
    repoRoot,
    routeAllRelationships: routing.routeAllRelationships,
    getTableHeight: utils.getTableHeight,
    getTableWidth: utils.getTableWidth,
    getRelatedFieldKeysByTable: utils.getRelatedFieldKeysByTable,
    segmentsOfPoints: channels.segmentsOfPoints,
    segmentCrossesRect: channels.segmentCrossesRect,
    parsePathSubpaths: channels.parsePathSubpaths,
    buildRelationshipGeometry: geometry.buildRelationshipGeometry,
    calcCompositePath: calcPath.calcCompositePath,
    jsonDiagramIsValid: validateSchema.jsonDiagramIsValid,
    exportSQL: sqlExport.exportSQL,
    deepDiff: diffMod.deepDiff,
    generateMigrationSQL: diffToSqlMod.generateMigrationSQL,
    parseSql,
    parseSqlAst,
  };
}
