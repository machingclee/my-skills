// Schema-spec normalization, layout, and route validation for drawDB Local.
//
// The layout is verified with the editor's own router: every candidate is
// routed with src/utils/relationshipRouting.js and every segment is tested with
// segmentCrossesRect(). A diagram is only written when that check reports zero
// card crossings, so the no-line-through-a-table promise is enforced, not
// assumed.

export const TABLE_WIDTH = 300;
export const NOTE_WIDTH = 240;
export const ANCHORED_NOTE_WIDTH = 220;
export const AREA_PADDING_X = 32;
export const AREA_HEADER = 52;
export const AREA_PADDING_BOTTOM = 32;
export const BLOCK_GAP = 180;

const MULTIPLICITIES = ["", "0..1", "1", "0..*", "1..*"];
// The editor offers two foreign-key values. `one_to_one` and `one_to_many` are
// older spellings: a plain arrow is `none`, and the crow's foot is `many_to_one`
// because the edge always runs from the referencing table to the referenced one.
const FK_CARDINALITY_FOLDS = {
  none: "none",
  one_to_one: "none",
  one_to_many: "many_to_one",
  many_to_one: "many_to_one",
};
const CONSTRAINTS = ["No action", "Restrict", "Cascade", "Set null", "Set default"];
const CLASS_KINDS = ["composition", "aggregation", "inheritance"];

/** Folds a foreign-key cardinality into `none` or `many_to_one`. */
export function normalizeFkCardinality(value, fallback = "many_to_one") {
  if (value == null || value === "") return fallback;
  return FK_CARDINALITY_FOLDS[String(value)] ?? null;
}

function sameColumnSet(fields, names) {
  if (!Array.isArray(fields) || fields.length !== names.length) return false;
  const wanted = new Set(names);
  if (wanted.size !== names.length) return false;
  return fields.every((field) => wanted.has(field));
}

/**
 * Diagram cardinality for a foreign key. A uniquely constrained referencing key
 * is a plain arrow (`none`); every other foreign key gets the crow's foot
 * (`many_to_one`). Class relations do not use this.
 */
export function fkCardinalityFor(table, columnNames) {
  const names = (columnNames ?? []).map((name) => String(name)).filter(Boolean);
  if (!names.length) return "many_to_one";
  const columns = table?.rows ?? table?.fields ?? [];
  if (names.length === 1) {
    const column = columns.find((row) => row?.name === names[0]);
    if (column?.unique) return "none";
  }
  const primary = columns.filter((row) => row?.primary).map((row) => row.name);
  if (sameColumnSet(primary, names)) return "none";
  const uniqueConstraints = table?.uniqueConstraints ?? [];
  if (uniqueConstraints.some((constraint) => sameColumnSet(constraint?.fields, names))) {
    return "none";
  }
  const indices = table?.indices ?? [];
  if (indices.some((index) => index?.unique && sameColumnSet(index.fields, names))) {
    return "none";
  }
  return "many_to_one";
}

export function slug(value, fallback = "item") {
  const text = String(value ?? "")
    .normalize("NFKD")
    .replace(/[^\w]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toLowerCase();
  return text || fallback;
}

export function fileNameFor(name) {
  const text = String(name ?? "")
    .normalize("NFKD")
    .replace(/[^\x00-\x7F]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `${text || "diagram"}.json`;
}

function parseRef(value, label, problems, { rowOptional = false } = {}) {
  if (!value) {
    problems.push(`${label} is missing`);
    return null;
  }
  if (typeof value === "string") {
    const match = value.match(/^(.+)\.([^.]+)$/);
    if (!match) {
      problems.push(`${label} "${value}" must be "table.row"`);
      return null;
    }
    return { table: match[1], row: match[2] };
  }
  if (typeof value === "object") {
    const row = String(value.row ?? "").trim();
    if (!row && !rowOptional) {
      problems.push(`${label}.row is missing`);
    }
    return {
      table: String(value.table ?? "").trim(),
      row,
    };
  }
  problems.push(`${label} must be an object or "table.row"`);
  return null;
}

/**
 * Turns the small human-facing spec into a validated model.
 * The spec intentionally has no coordinates: layout is computed later.
 */
export function normalizeSpec(raw, { dropDuplicateFk = false } = {}) {
  const problems = [];
  const warnings = [];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("The spec must be a JSON object.");
  }

  const name = String(raw.name ?? "Schema design").trim() || "Schema design";
  const database = String(raw.database ?? "generic").trim() || "generic";
  const sqlHeader = typeof raw.sqlHeader === "string" ? raw.sqlHeader : "";
  const enums = Array.isArray(raw.enums)
    ? raw.enums
        .filter((e) => e && typeof e === "object" && e.name)
        .map((e) => ({
          name: String(e.name),
          values: Array.isArray(e.values) ? e.values.map(String) : [],
        }))
    : [];
  const types = Array.isArray(raw.types)
    ? raw.types
        .filter((t) => t && typeof t === "object" && t.name)
        .map((t, idx) => ({
          id: String(t.id ?? `type${idx + 1}`),
          name: String(t.name),
          fields: Array.isArray(t.fields) ? t.fields : [],
          comment: typeof t.comment === "string" ? t.comment : "",
        }))
    : [];

  const rawAreas = Array.isArray(raw.areas) ? raw.areas : [];
  const areaNames = new Set();
  const areas = rawAreas.map((entry, index) => {
    const area =
      typeof entry === "string"
        ? { name: entry }
        : entry && typeof entry === "object"
          ? entry
          : {};
    const areaName = String(area.name ?? "").trim();
    if (!areaName) problems.push(`areas[${index}] has no name`);
    if (areaNames.has(areaName)) problems.push(`area "${areaName}" is declared twice`);
    areaNames.add(areaName);
    return { id: `area${index + 1}`, name: areaName, specIndex: index };
  });
  const areaByName = new Map(areas.map((area) => [area.name, area]));

  const rawTables = Array.isArray(raw.tables) ? raw.tables : [];
  if (!rawTables.length) problems.push('The spec has no "tables".');
  const tableNames = new Set();
  const tables = rawTables.map((entry, index) => {
    const table = entry && typeof entry === "object" ? entry : {};
    const tableName = String(table.name ?? "").trim();
    if (!tableName) problems.push(`tables[${index}] has no name`);
    if (tableNames.has(tableName)) problems.push(`table "${tableName}" is declared twice`);
    tableNames.add(tableName);
    const area = table.area == null ? null : String(table.area).trim();
    if (area && !areaByName.has(area)) {
      problems.push(`table "${tableName}" uses area "${area}" which is not declared`);
    }
    const rawRows = Array.isArray(table.rows) ? table.rows : [];
    if (!rawRows.length) problems.push(`table "${tableName}" has no rows`);
    const rowNames = new Set();
    const rows = rawRows.map((rowEntry, rowIndex) => {
      const row =
        typeof rowEntry === "string"
          ? { name: rowEntry }
          : rowEntry && typeof rowEntry === "object"
            ? rowEntry
            : {};
      const rowName = String(row.name ?? "").trim();
      if (!rowName) problems.push(`table "${tableName}" row ${rowIndex + 1} has no name`);
      if (rowNames.has(rowName)) problems.push(`table "${tableName}" has duplicate row "${rowName}"`);
      rowNames.add(rowName);
      const defaultValue = row.default;
      const size =
        row.size !== undefined && row.size !== null && row.size !== ""
          ? row.size
          : undefined;
      const values = Array.isArray(row.values) && row.values.length
        ? row.values.map(String)
        : undefined;
      return {
        name: rowName,
        type: row.type == null ? null : String(row.type).trim(),
        primary: row.primary == null ? null : Boolean(row.primary),
        unique: row.unique == null ? false : Boolean(row.unique),
        notNull: row.notNull == null ? false : Boolean(row.notNull),
        increment: row.increment == null ? false : Boolean(row.increment),
        unsigned: row.unsigned == null ? undefined : Boolean(row.unsigned),
        isArray: row.isArray == null ? undefined : Boolean(row.isArray),
        size,
        values,
        default: ["string", "number", "boolean"].includes(typeof defaultValue)
          ? defaultValue
          : "",
        check: row.check == null ? "" : String(row.check),
        comment: row.comment == null ? "" : String(row.comment),
        note: typeof row.note === "string" ? row.note : undefined,
      };
    });
    if (table.comment) {
      warnings.push(
        `table "${tableName}" has a comment; table comments change card height and are not written. Use a note instead.`,
      );
    }
    if (rows.some((row) => row.comment)) {
      warnings.push(
        `table "${tableName}" has row comments; row comments change row height and are not written. Use a note instead.`,
      );
    }
    if (tableName.length > 26) warnings.push(`table name "${tableName}" is long for a 300px card; consider shortening it.`);

    const indices = Array.isArray(table.indices)
      ? table.indices
          .filter((idx) => idx && typeof idx === "object" && idx.name && Array.isArray(idx.fields))
          .map((idx) => ({
            name: String(idx.name),
            unique: Boolean(idx.unique),
            fields: idx.fields.map(String),
          }))
      : [];

    const uniqueConstraints = Array.isArray(table.uniqueConstraints)
      ? table.uniqueConstraints
          .filter((uc) => uc && typeof uc === "object" && uc.name && Array.isArray(uc.fields))
          .map((uc) => ({
            name: String(uc.name),
            fields: uc.fields.map(String),
          }))
      : [];

    return {
      id: `t${index + 1}`,
      name: tableName,
      area,
      rows,
      note: typeof table.note === "string" ? table.note : "",
      indices,
      uniqueConstraints,
      specIndex: index,
    };
  });
  const tableByName = new Map(tables.map((table) => [table.name, table]));

  const rawAssociations = Array.isArray(raw.associations) ? raw.associations : [];
  const seenPairs = new Set();
  const associations = rawAssociations.map((entry, index) => {
    const association = entry && typeof entry === "object" ? entry : {};
    const rawPairs = Array.isArray(association.pairs) ? association.pairs : null;
    const from = parseRef(association.from, `associations[${index}].from`, problems, {
      rowOptional: Boolean(rawPairs?.length),
    });
    const to = parseRef(association.to, `associations[${index}].to`, problems, {
      rowOptional: Boolean(rawPairs?.length),
    });
    const fromTable = from ? tableByName.get(from.table) : null;
    const toTable = to ? tableByName.get(to.table) : null;
    if (from && !fromTable) problems.push(`associations[${index}] from table "${from.table}" does not exist`);
    if (to && !toTable) problems.push(`associations[${index}] to table "${to.table}" does not exist`);

    const resolveRow = (table, name) =>
      table?.rows.find((row) => row.name === String(name ?? "")) ?? null;
    let pairs;
    if (rawPairs?.length) {
      pairs = rawPairs.map((pair, pairIndex) => {
        const fromName = pair?.from ?? pair?.fromRow ?? pair?.start;
        const toName = pair?.to ?? pair?.toRow ?? pair?.end;
        const fromRow = resolveRow(fromTable, fromName);
        const toRow = resolveRow(toTable, toName);
        if (!fromRow) {
          problems.push(`associations[${index}].pairs[${pairIndex}] row "${fromName ?? ""}" does not exist in "${fromTable?.name ?? from?.table ?? ""}"`);
        }
        if (!toRow) {
          problems.push(`associations[${index}].pairs[${pairIndex}] row "${toName ?? ""}" does not exist in "${toTable?.name ?? to?.table ?? ""}"`);
        }
        return { fromRow, toRow };
      });
    } else {
      const fromRow = resolveRow(fromTable, from?.row);
      const toRow = resolveRow(toTable, to?.row);
      if (from && fromTable && !fromRow) problems.push(`associations[${index}] row "${from.row}" does not exist in "${from.table}"`);
      if (to && toTable && !toRow) problems.push(`associations[${index}] row "${to.row}" does not exist in "${to.table}"`);
      pairs = [{ fromRow, toRow }];
    }

    for (const pair of pairs) {
      if (!pair.fromRow || !pair.toRow) continue;
      if (fromTable && toTable && fromTable.id === toTable.id && pair.fromRow.name === pair.toRow.name) {
        problems.push(`associations[${index}] joins "${fromTable.name}.${pair.fromRow.name}" to itself`);
      }
      const pairKey = `${fromTable?.id}:${pair.fromRow.name}->${toTable?.id}:${pair.toRow.name}`;
      if (seenPairs.has(pairKey)) warnings.push(`associations[${index}] repeats an existing row pair`);
      seenPairs.add(pairKey);
    }

    const fromRow = pairs[0]?.fromRow;
    const toRow = pairs[0]?.toRow;
    const rawCardinality =
      association.cardinality == null || association.cardinality === ""
        ? null
        : String(association.cardinality);
    const cardinality = normalizeFkCardinality(rawCardinality, "many_to_one");
    if (!cardinality) {
      problems.push(
        `associations[${index}].cardinality "${rawCardinality}" must be none or many_to_one`,
      );
    } else if (rawCardinality && rawCardinality !== cardinality) {
      warnings.push(
        `associations[${index}].cardinality "${rawCardinality}" is stored as "${cardinality}"`,
      );
    }
    for (const key of ["onDelete", "onUpdate"]) {
      const value = String(association[key] ?? "No action");
      if (!CONSTRAINTS.includes(value)) {
        problems.push(`associations[${index}].${key} "${value}" is not a valid constraint`);
      }
    }
    return {
      id: `r${index + 1}`,
      name: String(
        association.name ??
          `fk_${fromTable?.name ?? "table"}_${fromRow?.name ?? "row"}_${toTable?.name ?? "table"}`,
      ),
      fromTable,
      fromRow,
      toTable,
      toRow,
      pairs,
      cardinality,
      onDelete: String(association.onDelete ?? "No action"),
      onUpdate: String(association.onUpdate ?? "No action"),
      specIndex: index,
    };
  });

  const rawClassRelations = Array.isArray(raw.classRelations) ? raw.classRelations : [];
  const classRelations = rawClassRelations.map((entry, index) => {
    const relation = entry && typeof entry === "object" ? entry : {};
    const kind = String(relation.kind ?? "");
    if (!CLASS_KINDS.includes(kind)) {
      problems.push(`classRelations[${index}].kind must be composition, aggregation or inheritance`);
    }
    const partName = relation.part ?? relation.subclass ?? relation.from;
    const wholeName = relation.whole ?? relation.superclass ?? relation.to;
    const part = partName == null ? null : tableByName.get(String(partName));
    const whole = wholeName == null ? null : tableByName.get(String(wholeName));
    if (!part) problems.push(`classRelations[${index}] part/subclass "${partName ?? ""}" does not exist`);
    if (!whole) problems.push(`classRelations[${index}] whole/superclass "${wholeName ?? ""}" does not exist`);
    const partMultiplicity = relation.partMultiplicity == null ? "" : String(relation.partMultiplicity);
    const wholeMultiplicity = relation.wholeMultiplicity == null ? "" : String(relation.wholeMultiplicity);
    if (!MULTIPLICITIES.includes(partMultiplicity)) {
      problems.push(`classRelations[${index}].partMultiplicity "${partMultiplicity}" must be 0..1, 1, 0..* or 1..*`);
    }
    if (!MULTIPLICITIES.includes(wholeMultiplicity)) {
      problems.push(`classRelations[${index}].wholeMultiplicity "${wholeMultiplicity}" must be 0..1, 1, 0..* or 1..*`);
    }
    return {
      id: `c${index + 1}`,
      name: String(relation.name ?? `${kind}_${part?.name ?? "part"}_${whole?.name ?? "whole"}`),
      kind,
      part,
      whole,
      partMultiplicity,
      wholeMultiplicity,
      specIndex: index,
    };
  });

  // By default we KEEP both foreign-key associations and class relations so
  // the resulting diagram JSON stays lossless for SQL / Prisma export (matching
  // esales.json and echarge.json). Pass { dropDuplicateFk: true } to hide single
  // FKs that are covered by a class relation.
  let finalAssociations = associations;
  if (dropDuplicateFk && classRelations.length && associations.length) {
    const byPair = new Map();
    for (const association of associations) {
      const key = [association.fromTable?.name, association.toTable?.name].sort().join("\u0000");
      if (!byPair.has(key)) byPair.set(key, []);
      byPair.get(key).push(association);
    }
    const covered = new Set(
      classRelations.map((relation) => [relation.whole?.name, relation.part?.name].sort().join("\u0000")),
    );
    const dropped = [];
    finalAssociations = associations.filter((association) => {
      const key = [association.fromTable?.name, association.toTable?.name].sort().join("\u0000");
      if (!covered.has(key)) return true;
      if ((byPair.get(key) ?? []).length > 1) return true;
      dropped.push(association);
      return false;
    });
    if (dropped.length) {
      warnings.push(
        `${dropped.length} association(s) duplicate a class relation between the same tables and were left out`,
      );
    }
  }

  const rawNotes = Array.isArray(raw.notes) ? raw.notes : [];
  const notes = rawNotes.map((entry, index) => {
    const note = entry && typeof entry === "object" ? entry : {};
    const tableName = note.table == null ? null : String(note.table).trim();
    const anchoredTable = tableName ? tableByName.get(tableName) : null;
    if (tableName && !anchoredTable) {
      problems.push(`notes[${index}] is anchored to "${tableName}" which is not a table`);
    }
    let areaName = note.area == null ? null : String(note.area).trim();
    if (areaName && !areaByName.has(areaName)) {
      problems.push(`notes[${index}] uses area "${areaName}" which is not declared`);
    }
    if (!areaName && anchoredTable) areaName = anchoredTable.area;
    const defaultWidth = anchoredTable ? ANCHORED_NOTE_WIDTH : NOTE_WIDTH;
    const width = Number(note.width ?? defaultWidth);
    return {
      id: index + 1,
      title: String(note.title ?? "Note"),
      content: String(note.content ?? ""),
      area: areaName,
      tableId: anchoredTable ? anchoredTable.id : null,
      width: Number.isFinite(width) ? Math.min(360, Math.max(160, width)) : defaultWidth,
      specIndex: index,
    };
  });

  if (!finalAssociations.length && !classRelations.length) {
    warnings.push("No associations or class relations were given; the diagram will only contain cards.");
  }
  if (tables.length > 40) {
    warnings.push(`${tables.length} tables produce a large diagram; consider splitting it into areas or several files.`);
  }

  return {
    name,
    database,
    sqlHeader,
    enums,
    types,
    tables,
    associations: finalAssociations,
    classRelations,
    areas,
    notes,
    problems,
    warnings,
  };
}

/** Builds the portable app objects (without useful coordinates yet). */
export function buildDiagram(model) {
  const fieldIds = new Map();
  const tables = model.tables.map((table) => {
    const areaId = table.area
      ? model.areas.find((area) => area.name === table.area)?.id
      : undefined;
    const fields = table.rows.map((row, index) => {
      const isId = /^id$/i.test(row.name) || /_id$/i.test(row.name);
      const field = {
        id: `${table.id}.f${index + 1}`,
        name: row.name,
        type: row.type ?? (isId ? "INT" : "TEXT"),
        default: row.default ?? "",
        check: row.check ?? "",
        primary: row.primary ?? index === 0,
        unique: row.unique ?? false,
        notNull: row.notNull ?? false,
        increment: row.increment ?? false,
        comment: "",
      };
      if (row.unsigned !== undefined) field.unsigned = row.unsigned;
      if (row.isArray !== undefined) field.isArray = row.isArray;
      if (row.size !== undefined) field.size = row.size;
      if (row.values !== undefined) field.values = row.values;
      if (row.note) field.note = row.note;
      fieldIds.set(`${table.id}:${row.name}`, field.id);
      return field;
    });
    return {
      id: table.id,
      name: table.name,
      x: 0,
      y: 0,
      width: TABLE_WIDTH,
      fields,
      comment: "",
      note: typeof table.note === "string" ? table.note : "",
      indices: table.indices ?? [],
      uniqueConstraints: table.uniqueConstraints ?? [],
      color: "#175e7a",
      ...(areaId ? { areaId } : {}),
    };
  });

  const relationships = [
    ...model.associations.map((association) => {
      const fields = association.pairs.map((pair) => ({
        startFieldId: fieldIds.get(`${association.fromTable.id}:${pair.fromRow.name}`),
        endFieldId: fieldIds.get(`${association.toTable.id}:${pair.toRow.name}`),
      }));
      return {
        id: association.id,
        name: association.name,
        startTableId: association.fromTable.id,
        startFieldId: fields[0].startFieldId,
        endTableId: association.toTable.id,
        endFieldId: fields[0].endFieldId,
        fields,
        cardinality: association.cardinality,
        updateConstraint: association.onUpdate,
        deleteConstraint: association.onDelete,
        color: "#808080",
      };
    }),
    ...model.classRelations.map((relation) => ({
      id: relation.id,
      name: relation.name,
      kind: relation.kind,
      // The renderer puts the diamond/triangle at endTableId, so the whole or
      // superclass is the end and the part or subclass is the start.
      startTableId: relation.part.id,
      endTableId: relation.whole.id,
      cardinality: "one_to_one",
      fields: [],
      startFieldId: "",
      endFieldId: "",
      startLabel: relation.partMultiplicity,
      endLabel: relation.wholeMultiplicity,
      updateConstraint: "No action",
      deleteConstraint: "No action",
      color: "#d1b765",
    })),
  ];

  return { tables, relationships };
}

export function lineStats(routes, rt) {
  const entries = [...routes].map(([id, route]) => ({
    id,
    segments: rt.segmentsOfPoints(route.points),
  }));
  let crossings = 0;
  let overlaps = 0;
  const details = [];
  for (let i = 0; i < entries.length; i++) {
    for (let j = i + 1; j < entries.length; j++) {
      const a = entries[i];
      const b = entries[j];
      for (const first of a.segments) {
        for (const second of b.segments) {
          if (first.vertical === second.vertical) {
            if (
              Math.abs(first.offset - second.offset) < 1 &&
              Math.min(first.high, second.high) - Math.max(first.low, second.low) > 8
            ) {
              overlaps += 1;
              details.push({ a: a.id, b: b.id, kind: "overlap" });
            }
          } else {
            const vertical = first.vertical ? first : second;
            const horizontal = first.vertical ? second : first;
            if (
              vertical.offset > horizontal.low + 1 &&
              vertical.offset < horizontal.high - 1 &&
              horizontal.offset > vertical.low + 1 &&
              horizontal.offset < vertical.high - 1
            ) {
              crossings += 1;
              details.push({ a: a.id, b: b.id, kind: "cross" });
            }
          }
        }
      }
    }
  }
  return { crossings, overlaps, details };
}

/** Routes every relationship and checks every segment against every card. */
export function validateDiagram(tables, relationships, rt) {
  const related = rt.getRelatedFieldKeysByTable(relationships);
  const routes = rt.routeAllRelationships({
    tables,
    relationships,
    relatedFieldKeysByTable: related,
    showComments: true,
  });
  const cards = tables.map((table) => ({
    id: table.id,
    name: table.name,
    x: table.x,
    y: table.y,
    width: rt.getTableWidth(table),
    height: rt.getTableHeight(table, true, related.get(table.id)),
  }));
  const crossings = [];
  const addCrossings = (relationship, segment) => {
    for (const card of cards) {
      if (rt.segmentCrossesRect(segment, card)) {
        crossings.push({
          relationshipId: relationship.id,
          relationshipName: relationship.name,
          table: card.name,
          segment: {
            x1: segment.x1,
            y1: segment.y1,
            x2: segment.x2,
            y2: segment.y2,
          },
        });
      }
    }
  };

  for (const [id, route] of routes) {
    const relationship =
      relationships.find((entry) => entry.id === id) ?? { id, name: String(id) };
    for (const segment of rt.segmentsOfPoints(route.points)) {
      addCrossings(relationship, segment);
    }
  }

  // routeAllRelationships() intentionally returns no route for a composite
  // foreign key: the renderer calls calcCompositePath() itself. Check those
  // forks explicitly, otherwise a composite line could cross a card unnoticed.
  const compositeRelationships = new Set();
  for (const relationship of relationships) {
    if (relationship.kind && relationship.kind !== "fk") continue;
    const pairs = Array.isArray(relationship.fields) && relationship.fields.length
      ? relationship.fields
      : [{ startFieldId: relationship.startFieldId, endFieldId: relationship.endFieldId }];
    if (pairs.length < 2) continue;
    const startTable = tables.find((table) => table.id === relationship.startTableId);
    const endTable = tables.find((table) => table.id === relationship.endTableId);
    if (!startTable || !endTable || startTable.hidden || endTable.hidden) continue;
    const geometry = rt.buildRelationshipGeometry(
      relationship,
      startTable,
      endTable,
      related.get(relationship.startTableId),
      related.get(relationship.endTableId),
    );
    if (!geometry || geometry.isClass) continue;
    const composite = rt.calcCompositePath(
      {
        startTable: geometry.startTable,
        endTable: geometry.endTable,
        startFieldIndices: geometry.startFieldIndices,
        endFieldIndices: geometry.endFieldIndices,
      },
      1,
      true,
    );
    if (!composite) continue;
    compositeRelationships.add(relationship.id);
    for (const subpath of rt.parsePathSubpaths(composite.path)) {
      for (const segment of rt.segmentsOfPoints(subpath)) {
        addCrossings(relationship, segment);
      }
    }
  }

  const missingRoutes = relationships
    .filter(
      (relationship) =>
        !routes.has(relationship.id) && !compositeRelationships.has(relationship.id),
    )
    .map((relationship) => relationship.name);
  return {
    related,
    routes,
    compositeCount: compositeRelationships.size,
    cards,
    crossings,
    missingRoutes,
    lines: lineStats(routes, rt),
  };
}

function adjacencyOf(model) {
  const adjacency = new Map(model.tables.map((table) => [table.id, new Set()]));
  const add = (a, b) => {
    if (!a || !b || a === b) return;
    adjacency.get(a)?.add(b);
    adjacency.get(b)?.add(a);
  };
  for (const association of model.associations) {
    add(association.fromTable?.id, association.toTable?.id);
  }
  for (const relation of model.classRelations) {
    add(relation.part?.id, relation.whole?.id);
  }
  return adjacency;
}

function bfsOrder(model, adjacency) {
  const ids = model.tables.map((table) => table.id);
  const byDegree = [...ids].sort(
    (a, b) =>
      (adjacency.get(b)?.size ?? 0) - (adjacency.get(a)?.size ?? 0) ||
      ids.indexOf(a) - ids.indexOf(b),
  );
  const order = [];
  const seen = new Set();
  for (const start of byDegree) {
    if (seen.has(start)) continue;
    const queue = [start];
    while (queue.length) {
      const id = queue.shift();
      if (seen.has(id)) continue;
      seen.add(id);
      order.push(id);
      for (const next of adjacency.get(id) ?? []) {
        if (!seen.has(next)) queue.push(next);
      }
    }
  }
  return order;
}

function classOrder(model, adjacency) {
  const ids = model.tables.map((table) => table.id);
  const children = new Map(ids.map((id) => [id, []]));
  const hasParent = new Set();
  for (const relation of model.classRelations) {
    if (!relation.part || !relation.whole) continue;
    // A self-reference is drawn as a loop on one card and must not stop that
    // card from being a root.
    if (relation.part.id === relation.whole.id) continue;
    children.get(relation.whole.id)?.push(relation.part.id);
    hasParent.add(relation.part.id);
  }
  const roots = model.tables
    .filter((table) => !hasParent.has(table.id))
    .sort(
      (a, b) =>
        (adjacency.get(b.id)?.size ?? 0) - (adjacency.get(a.id)?.size ?? 0) ||
        a.specIndex - b.specIndex,
    );
  const order = [];
  const seen = new Set();
  const visit = (id) => {
    if (seen.has(id)) return;
    seen.add(id);
    order.push(id);
    const kids = [...(children.get(id) ?? [])].sort(
      (a, b) =>
        (adjacency.get(b)?.size ?? 0) - (adjacency.get(a)?.size ?? 0) ||
        ids.indexOf(a) - ids.indexOf(b),
    );
    kids.forEach(visit);
  };
  roots.forEach((table) => visit(table.id));
  ids.forEach(visit);
  return order;
}

function orderFor(model, kind) {
  const ids = model.tables.map((table) => table.id);
  if (kind === "spec") return ids;
  const adjacency = adjacencyOf(model);
  if (kind === "degree") {
    return [...ids].sort(
      (a, b) =>
        (adjacency.get(b)?.size ?? 0) - (adjacency.get(a)?.size ?? 0) ||
        ids.indexOf(a) - ids.indexOf(b),
    );
  }
  if (kind === "class") return classOrder(model, adjacency);
  return bfsOrder(model, adjacency);
}

function blocksOf(model) {
  const blocks = model.areas
    .map((area) => ({
      area,
      members: model.tables.filter((table) => table.area === area.name),
    }))
    .filter((block) => block.members.length > 0);
  const loose = model.tables.filter((table) => !table.area);
  if (loose.length) blocks.push({ area: null, members: loose });
  return blocks;
}

function tableHeight(table, rt) {
  return rt.getTableHeight(table, true);
}

function placeGrid(members, tableById, rt, { x, y, cols, gapX, gapY, stagger = 0 }) {
  const rows = [];
  for (let index = 0; index < members.length; index += cols) {
    rows.push(members.slice(index, index + cols));
  }
  let cursorY = y;
  let width = 0;
  for (const row of rows) {
    const rowHeight = Math.max(...row.map((member) => tableHeight(tableById.get(member.id), rt)));
    row.forEach((member, column) => {
      const table = tableById.get(member.id);
      table.x = x + column * gapX;
      table.y = cursorY + column * stagger;
    });
    width = Math.max(width, (row.length - 1) * gapX + TABLE_WIDTH);
    cursorY += rowHeight + gapY + (row.length > 1 ? stagger : 0);
  }
  return {
    x,
    y,
    width,
    height: Math.max(0, cursorY - y - gapY + (cols - 1) * stagger),
  };
}

function placeWaterfall(members, tableById, rt, { x, y, cols, gapX, gapY }) {
  let cursorY = y;
  let width = 0;
  members.forEach((member, index) => {
    const table = tableById.get(member.id);
    const column = index % cols;
    table.x = x + column * gapX;
    table.y = cursorY;
    width = Math.max(width, column * gapX + TABLE_WIDTH);
    cursorY += tableHeight(table, rt) + gapY;
  });
  return { x, y, width, height: Math.max(0, cursorY - y - gapY) };
}

function placeBlocks(model, rt, config) {
  const data = buildDiagram(model);
  const tableById = new Map(data.tables.map((table) => [table.id, table]));
  const blocks = blocksOf(model);
  const order = orderFor(model, config.order);
  const orderIndex = new Map(order.map((id, index) => [id, index]));
  const areaFrames = new Map();
  const shelf = config.mode === "shelf";
  let cursorY = 0;
  let cursorX = 0;
  let shelfRowHeight = 0;
  let shelfInRow = 0;
  for (const block of blocks) {
    const members = [...block.members].sort(
      (a, b) => (orderIndex.get(a.id) ?? 0) - (orderIndex.get(b.id) ?? 0),
    );
    const place = config.mode === "waterfall" ? placeWaterfall : placeGrid;
    if (shelf && shelfInRow >= (config.blocksPerRow ?? 2)) {
      cursorY += shelfRowHeight + (config.blockGapY ?? 320);
      cursorX = 0;
      shelfRowHeight = 0;
      shelfInRow = 0;
    }
    const blockX = shelf ? cursorX : 0;
    const box = place(members, tableById, rt, {
      x: blockX,
      y: cursorY,
      cols: config.cols,
      gapX: config.gapX,
      gapY: config.gapY,
      stagger: config.stagger ?? 0,
    });
    if (block.area) {
      const areaNotes = model.notes.filter(
        (note) => note.area === block.area.name && !note.tableId,
      );
      const notesHeight = areaNotes.length
        ? areaNotes.reduce((total, note) => total + noteHeight(note), 0) + (areaNotes.length - 1) * 20 + 24
        : 0;
      const frame = {
        id: block.area.id,
        name: block.area.name,
        x: blockX - AREA_PADDING_X,
        y: cursorY - AREA_HEADER,
        width: box.width + AREA_PADDING_X * 2,
        height:
          box.height +
          AREA_HEADER +
          AREA_PADDING_BOTTOM +
          notesHeight,
      };
      areaFrames.set(block.area.id, frame);
      if (shelf) {
        cursorX += frame.width + (config.blockGapX ?? 480);
        shelfRowHeight = Math.max(shelfRowHeight, frame.height);
        shelfInRow += 1;
      } else {
        cursorY = frame.y + frame.height + BLOCK_GAP;
      }
    } else {
      if (shelf) {
        cursorX += box.width + (config.blockGapX ?? 480);
        shelfRowHeight = Math.max(shelfRowHeight, box.height);
        shelfInRow += 1;
      } else {
        cursorY = cursorY + box.height + BLOCK_GAP;
      }
    }
  }
  return { data, areaFrames };
}

function boundsOf(tables, rt) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const table of tables) {
    minX = Math.min(minX, table.x);
    minY = Math.min(minY, table.y);
    maxX = Math.max(maxX, table.x + rt.getTableWidth(table));
    maxY = Math.max(maxY, table.y + tableHeight(table, rt));
  }
  return { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY };
}

function routeLength(routes) {
  let total = 0;
  for (const route of routes.values()) {
    for (let index = 1; index < route.points.length; index++) {
      total +=
        Math.abs(route.points[index].x - route.points[index - 1].x) +
        Math.abs(route.points[index].y - route.points[index - 1].y);
    }
  }
  return total;
}

function scoreOf(model, data, result, rt) {
  const bounds = boundsOf(data.tables, rt);
  const ratio = bounds.height > 0 ? bounds.width / bounds.height : 1;
  const aspectPenalty = Math.abs(Math.log(Math.max(ratio, 0.01) / 1.6)) * 350;
  const narrowPenalty = bounds.width < 600 && model.tables.length > 4 ? 400 : 0;
  return (
    (bounds.width * bounds.height) / 12000 +
    routeLength(result.routes) / 10 +
    aspectPenalty +
    narrowPenalty +
    result.crossings.length * 1e7 +
    result.lines.crossings * 60 +
    result.lines.overlaps * 15
  );
}

function candidates(hasAnchoredNotes = false) {
  const orders = ["bfs", "class", "degree", "spec"];
  const configs = [];
  const gridGaps = hasAnchoredNotes ? [760, 900] : [540, 680];
  for (const mode of ["grid", "waterfall"]) {
    const columnOptions = mode === "grid" ? [2, 3, 4] : [1, 2, 3];
    for (const cols of columnOptions) {
      for (const gapX of gridGaps) {
        for (const gapY of [90, 150]) {
          for (const order of orders) {
            configs.push({ mode, cols, gapX, gapY, order });
          }
        }
      }
    }
  }
  for (const cols of [2, 3]) {
    for (const order of ["bfs", "class"]) {
      configs.push({ mode: "grid", cols, gapX: 900, gapY: 260, order, exploded: true });
    }
  }
  for (const order of ["class", "bfs"]) {
    configs.push({ mode: "waterfall", cols: 1, gapX: 540, gapY: 180, order, exploded: true });
  }
  for (const cols of [3, 4]) {
    for (const stagger of [140, 220, 300, 380]) {
      for (const gapX of [760, 900]) {
        for (const order of ["bfs", "class"]) {
          configs.push({ mode: "grid", cols, stagger, gapX, gapY: 110, order });
        }
      }
    }
  }
  for (const cols of [3, 4]) {
    for (const stagger of [140, 220, 300, 380]) {
      for (const blocksPerRow of [2, 3]) {
        for (const gapX of [760, 900]) {
          for (const order of ["bfs", "class"]) {
            configs.push({
              mode: "shelf",
              cols,
              stagger,
              gapX,
              gapY: 110,
              order,
              blocksPerRow,
              blockGapX: hasAnchoredNotes ? 760 : 520,
              blockGapY: 340,
            });
          }
        }
      }
    }
  }
  for (const cols of [2, 3]) {
    for (const blocksPerRow of [2, 3]) {
      for (const order of ["bfs", "class", "degree"]) {
        for (const gapX of hasAnchoredNotes ? [760, 900] : [540, 680]) {
          configs.push({
            mode: "shelf",
            cols,
            gapX,
            gapY: 110,
            order,
            blocksPerRow,
            blockGapX: hasAnchoredNotes ? 760 : 520,
            blockGapY: 340,
          });
        }
      }
    }
  }
  return configs;
}

function tryLayouts(model, rt) {
  let best = null;
  const tried = [];
  const hasAnchoredNotes = model.notes.some((note) => note.tableId);
  for (const config of candidates(hasAnchoredNotes)) {
    const placed = placeBlocks(model, rt, config);
    const result = validateDiagram(placed.data.tables, placed.data.relationships, rt);
    const score = scoreOf(model, placed.data, result, rt);
    tried.push({ config, placed, result, score });
    if (result.crossings.length === 0 && (!best || score < best.score)) {
      best = { config, placed, result, score };
    }
  }
  return { best, tried };
}

function overlapsAny(table, tables, rt, margin = 24) {
  const width = rt.getTableWidth(table);
  const height = tableHeight(table, rt);
  return tables.some((other) => {
    if (other === table) return false;
    return !(
      table.x + width + margin <= other.x ||
      other.x + rt.getTableWidth(other) + margin <= table.x ||
      table.y + height + margin <= other.y ||
      other.y + tableHeight(other, rt) + margin <= table.y
    );
  });
}

function repairLayout(model, rt, seed) {
  const data = seed.placed.data;
  const tables = data.tables;
  let result = seed.result;
  let bestScore = seed.score;

  const evaluate = () => {
    const next = validateDiagram(tables, data.relationships, rt);
    return { result: next, score: scoreOf(model, data, next, rt) };
  };

  const better = (candidate) =>
    candidate.result.crossings.length < result.crossings.length ||
    (candidate.result.crossings.length === result.crossings.length &&
      (candidate.result.lines.crossings < result.lines.crossings ||
        (candidate.result.lines.crossings === result.lines.crossings &&
          candidate.score < bestScore)));

  const offsetsY = [-480, -360, -240, -160, -100, -60, 60, 100, 160, 240, 360, 480];
  const offsetsX = [-400, -300, -200, -120, -60, 60, 120, 200, 300, 400];
  let evaluations = 0;

  for (let pass = 0; pass < 4 && result.crossings.length > 0; pass++) {
    let improved = false;
    for (const table of tables) {
      const startX = table.x;
      const startY = table.y;
      for (const dy of offsetsY) {
        table.y = startY + dy;
        if (!overlapsAny(table, tables, rt)) {
          const candidate = evaluate();
          evaluations += 1;
          if (better(candidate)) {
            result = candidate.result;
            bestScore = candidate.score;
            improved = true;
            break;
          }
        }
        table.y = startY;
      }
      if (result.crossings.length === 0) break;
      for (const dx of offsetsX) {
        table.x = startX + dx;
        if (!overlapsAny(table, tables, rt)) {
          const candidate = evaluate();
          evaluations += 1;
          if (better(candidate)) {
            result = candidate.result;
            bestScore = candidate.score;
            improved = true;
            break;
          }
        }
        table.x = startX;
      }
      if (result.crossings.length === 0) break;
    }
    if (!improved) break;
  }

  for (let pass = 0; pass < 2 && result.crossings.length > 0; pass++) {
    const scaleX = 1.5;
    const scaleY = 1.4;
    for (const table of tables) {
      table.x *= scaleX;
      table.y *= scaleY;
    }
    const candidate = evaluate();
    evaluations += 1;
    if (candidate.result.crossings.length <= result.crossings.length) {
      result = candidate.result;
      bestScore = candidate.score;
    } else {
      for (const table of tables) {
        table.x /= scaleX;
        table.y /= scaleY;
      }
    }
  }

  return { data, result, score: bestScore, evaluations };
}

export function layoutModel(model, rt) {
  const { best, tried } = tryLayouts(model, rt);
  const zeroCandidates = tried
    .filter((candidate) => candidate.result.crossings.length === 0)
    .map((candidate) => ({
      config: candidate.config,
      placed: candidate.placed,
      result: candidate.result,
      score: candidate.score,
      repaired: false,
    }));

  if (best) {
    const near = tried
      .filter((candidate) => candidate.result.crossings.length > 0 && candidate.result.crossings.length <= 3)
      .sort((a, b) => a.result.crossings.length - b.result.crossings.length || a.score - b.score)
      .slice(0, 4);
    for (const candidate of near) {
      const repaired = repairLayout(model, rt, candidate);
      if (repaired.result.crossings.length !== 0) continue;
      zeroCandidates.push({
        config: candidate.config,
        placed: { data: repaired.data, areaFrames: candidate.placed.areaFrames },
        result: repaired.result,
        score: scoreOf(model, repaired.data, repaired.result, rt),
        repaired: true,
      });
    }
  }

  if (!zeroCandidates.length) {
    const closest = [...tried].sort((a, b) => a.result.crossings.length - b.result.crossings.length)[0];
    const repaired = repairLayout(model, rt, closest);
    if (repaired.result.crossings.length > 0) {
      const details = repaired.result.crossings
        .slice(0, 12)
        .map(
          (crossing) =>
            `  ${crossing.relationshipName} crosses "${crossing.table}" at (${crossing.segment.x1},${crossing.segment.y1})->(${crossing.segment.x2},${crossing.segment.y2})`,
        )
        .join("\n");
      throw new Error(
        [
          "Could not find a layout with zero relationship-through-table crossings.",
          `Closest repair still has ${repaired.result.crossings.length} crossing(s):`,
          details,
          "Simplify the class-relationship graph (avoid cycles and cards with many class links), or split the design into areas/several diagrams.",
        ].join("\n"),
      );
    }
    return compose(model, rt, { ...repaired, config: closest.config, repaired: true });
  }

  zeroCandidates.sort((a, b) => a.score - b.score);
  let chosen = zeroCandidates[0];

  const biggestArea = Math.max(
    0,
    ...model.areas.map((area) => model.tables.filter((table) => table.area === area.name).length),
  );
  if (biggestArea >= 9) {
    const wide = zeroCandidates
      .filter((candidate) => {
        if (candidate.config.cols < 3) return false;
        const bounds = boundsOf(candidate.placed.data.tables, rt);
        const ratio = bounds.width / Math.max(1, bounds.height);
        return ratio >= 0.35 && ratio <= 1.05;
      })
      .map((candidate) => ({ candidate, bounds: boundsOf(candidate.placed.data.tables, rt) }))
      .sort(
        (a, b) =>
          a.bounds.width * a.bounds.height - b.bounds.width * b.bounds.height ||
          a.bounds.width - b.bounds.width ||
          a.candidate.score - b.candidate.score,
      )[0];
    if (wide && wide.candidate.score <= chosen.score * 1.6) chosen = wide.candidate;
  }

  return compose(model, rt, {
    ...chosen.placed,
    config: chosen.config,
    repaired: chosen.repaired,
  });
}

function noteHeight(note) {
  const charsPerLine = Math.max(16, Math.floor((note.width - 32) / 8));
  let lines = 0;
  for (const paragraph of String(note.content ?? "").split("\n")) {
    lines += Math.max(1, Math.ceil(paragraph.length / charsPerLine));
  }
  const titleLines = Math.max(1, Math.ceil(String(note.title ?? "").length / Math.max(10, charsPerLine)));
  return Math.max(120, 32 + titleLines * 24 + lines * 24);
}

function areaMembers(model, area) {
  return model.tables.filter((table) => table.area === area.name);
}

function compose(model, rt, layout) {
  const data = layout.data;
  const tables = data.tables;
  const tableById = new Map(tables.map((table) => [table.id, table]));
  const areaFrames = [];
  const notes = [];

  const boxOf = (table) => ({
    x: table.x,
    y: table.y,
    width: rt.getTableWidth(table),
    height: tableHeight(table, rt),
  });
  const overlaps = (a, b, margin = 0) =>
    !(
      a.x + a.width + margin <= b.x ||
      b.x + b.width + margin <= a.x ||
      a.y + a.height + margin <= b.y ||
      b.y + b.height + margin <= a.y
    );

  const areaBox = new Map();
  for (const area of model.areas) {
    const members = areaMembers(model, area);
    if (!members.length) continue;
    const boxes = members.map((member) => boxOf(tableById.get(member.id)));
    areaBox.set(area.name, {
      x: Math.min(...boxes.map((box) => box.x)),
      y: Math.min(...boxes.map((box) => box.y)),
      width: Math.max(...boxes.map((box) => box.x + box.width)) - Math.min(...boxes.map((box) => box.x)),
      height: Math.max(...boxes.map((box) => box.y + box.height)) - Math.min(...boxes.map((box) => box.y)),
    });
  }

  const occupied = tables.map((table) => boxOf(table));
  const modelTableById = new Map(model.tables.map((table) => [table.id, table]));
  const anchoredNotes = [];
  const routed = validateDiagram(tables, data.relationships, rt);
  const segments = [];
  for (const route of routed.routes.values()) {
    const points = route.points ?? [];
    for (let index = 1; index < points.length; index += 1) {
      segments.push({
        x1: points[index - 1].x,
        y1: points[index - 1].y,
        x2: points[index].x,
        y2: points[index].y,
      });
    }
  }
  const segmentsThrough = (rect) => {
    let hits = 0;
    for (const seg of segments) {
      const minX = Math.min(seg.x1, seg.x2);
      const maxX = Math.max(seg.x1, seg.x2);
      const minY = Math.min(seg.y1, seg.y2);
      const maxY = Math.max(seg.y1, seg.y2);
      if (maxX > rect.x && minX < rect.x + rect.width && maxY > rect.y && minY < rect.y + rect.height) {
        hits += 1;
      }
    }
    return hits;
  };
  for (const note of model.notes.filter((entry) => entry.tableId)) {
    const table = tableById.get(note.tableId);
    if (!table) continue;
    const tableBox = boxOf(table);
    const height = noteHeight(note);
    const gap = 20;
    const candidatesList = [];
    const tops = [
      tableBox.y,
      tableBox.y + tableBox.height - height,
      tableBox.y + Math.round((tableBox.height - height) / 2),
    ];
    for (const dy of tops) {
      for (const dx of [20, 80, 140, 200, 260]) {
        candidatesList.push({
          x: tableBox.x + tableBox.width + dx,
          y: dy,
          width: note.width,
          height,
        });
        candidatesList.push({
          x: tableBox.x - note.width - dx,
          y: dy,
          width: note.width,
          height,
        });
      }
    }
    candidatesList.push({ x: tableBox.x, y: tableBox.y + tableBox.height + gap, width: note.width, height });
    candidatesList.push({ x: tableBox.x, y: tableBox.y - height - gap, width: note.width, height });
    const tableArea = modelTableById.get(table.id)?.area ?? null;
    const others = [...areaBox.entries()]
      .filter(([name]) => name !== tableArea)
      .map(([, box]) => box);
    const fits = (rect) =>
      occupied.every((other) => !overlaps(rect, other, 16)) &&
      others.every((other) => !overlaps(rect, other, 0));
    const score = (rect) => segmentsThrough(rect) * 1000 + (candidatesList.indexOf(rect) ?? 0);
    const viable = candidatesList.filter(fits).sort((a, b) => score(a) - score(b));
    const rect = viable[0] ?? candidatesList[0];
    occupied.push(rect);
    anchoredNotes.push({ note, rect, area: tableArea });
  }

  for (const area of model.areas) {
    const members = areaMembers(model, area);
    if (!members.length) continue;
    const areaNotes = model.notes.filter(
      (note) => note.area === area.name && !note.tableId,
    );
    const boxes = members.map((member) => boxOf(tableById.get(member.id)));
    for (const entry of anchoredNotes.filter((item) => item.area === area.name)) {
      boxes.push(entry.rect);
    }
    const memberIds = new Set(members.map((member) => member.id));
    for (const [relationshipId, route] of routed.routes) {
      const relationship = data.relationships.find((entry) => entry.id === relationshipId);
      if (!relationship) continue;
      if (!memberIds.has(relationship.startTableId) || !memberIds.has(relationship.endTableId)) continue;
      for (const point of route.points ?? []) {
        boxes.push({ x: point.x, y: point.y, width: 1, height: 1 });
      }
    }
    const minX = Math.min(...boxes.map((box) => box.x));
    const minY = Math.min(...boxes.map((box) => box.y));
    const maxX = Math.max(...boxes.map((box) => box.x + box.width));
    const maxY = Math.max(...boxes.map((box) => box.y + box.height));
    const frame = {
      id: area.id,
      name: area.name,
      x: minX - AREA_PADDING_X,
      y: minY - AREA_HEADER,
      width: Math.max(TABLE_WIDTH, maxX - minX) + AREA_PADDING_X * 2,
      height: maxY - (minY - AREA_HEADER) + AREA_PADDING_BOTTOM,
    };
    for (const entry of anchoredNotes.filter((item) => item.area === area.name)) {
      notes.push({
        id: entry.note.id,
        areaId: area.id,
        x: entry.rect.x,
        y: entry.rect.y,
        title: entry.note.title,
        content: entry.note.content,
        color: "#fcf7ac",
        height: entry.rect.height,
        width: entry.rect.width,
      });
    }
    let noteY = maxY + 24;
    for (const note of areaNotes) {
      const height = noteHeight(note);
      notes.push({
        id: note.id,
        areaId: area.id,
        x: frame.x + AREA_PADDING_X,
        y: noteY,
        title: note.title,
        content: note.content,
        color: "#fcf7ac",
        height,
        width: note.width,
      });
      frame.width = Math.max(frame.width, note.width + AREA_PADDING_X * 2);
      noteY += height + 20;
    }
    if (areaNotes.length) {
      frame.height = Math.max(frame.height, noteY - 20 + AREA_PADDING_BOTTOM - frame.y);
    }
    areaFrames.push(frame);
  }

  for (const entry of anchoredNotes.filter((item) => !item.area)) {
    notes.push({
      id: entry.note.id,
      x: entry.rect.x,
      y: entry.rect.y,
      title: entry.note.title,
      content: entry.note.content,
      color: "#fcf7ac",
      height: entry.rect.height,
      width: entry.rect.width,
    });
  }

  for (const area of model.areas) {
    if (areaMembers(model, area).length) continue;
    const areaNotes = model.notes.filter((note) => note.area === area.name);
    if (!areaNotes.length) continue;
    const maxNoteWidth = Math.max(NOTE_WIDTH, ...areaNotes.map((note) => note.width));
    const frame = {
      id: area.id,
      name: area.name,
      x: 0,
      y: 0,
      width: maxNoteWidth + AREA_PADDING_X * 2,
      height: AREA_HEADER + AREA_PADDING_BOTTOM,
    };
    let noteY = AREA_HEADER;
    for (const note of areaNotes) {
      const height = noteHeight(note);
      notes.push({
        id: note.id,
        areaId: area.id,
        x: frame.x + AREA_PADDING_X,
        y: noteY,
        title: note.title,
        content: note.content,
        color: "#fcf7ac",
        height,
        width: note.width,
      });
      noteY += height + 20;
    }
    frame.height = noteY - 20 + AREA_PADDING_BOTTOM;
    areaFrames.push(frame);
  }

  let emptyCursor = areaFrames
    .filter((frame) => model.areas.some((area) => area.id === frame.id && areaMembers(model, area).length))
    .reduce((bottom, frame) => Math.max(bottom, frame.y + frame.height), 0);
  for (const frame of areaFrames) {
    const area = model.areas.find((entry) => entry.id === frame.id);
    if (!area || areaMembers(model, area).length) continue;
    frame.x = 0;
    frame.y = emptyCursor + BLOCK_GAP;
    emptyCursor = frame.y + frame.height;
    for (const note of notes.filter((entry) => entry.areaId === frame.id)) {
      note.x = frame.x + AREA_PADDING_X;
      note.y = frame.y + note.y;
    }
  }

  areaFrames.sort((a, b) => a.y - b.y);
  const placedFrames = [];
  for (const frame of areaFrames) {
    for (let guard = 0; guard < 64; guard++) {
      const hit = placedFrames.find(
        (other) =>
          frame.x < other.x + other.width &&
          other.x < frame.x + frame.width &&
          frame.y < other.y + other.height + 24 &&
          other.y < frame.y + frame.height + 24,
      );
      if (!hit) break;
      const delta = hit.y + hit.height + 24 - frame.y;
      for (const table of tables) {
        if (table.areaId === frame.id) table.y += delta;
      }
      for (const note of notes) {
        if (note.areaId === frame.id) note.y += delta;
      }
      frame.y += delta;
    }
    placedFrames.push(frame);
  }

  const freeNotes = model.notes.filter((note) => !note.area && !note.tableId);
  const tableRight = tables.length
    ? Math.max(...tables.map((table) => table.x + rt.getTableWidth(table)))
    : 0;
  const areaRight = areaFrames.length
    ? Math.max(...areaFrames.map((frame) => frame.x + frame.width))
    : 0;
  let freeY = 0;
  for (const note of freeNotes) {
    const height = noteHeight(note);
    notes.push({
      id: note.id,
      x: Math.max(tableRight, areaRight) + 120,
      y: freeY,
      title: note.title,
      content: note.content,
      color: "#fcf7ac",
      height,
      width: note.width,
    });
    freeY += height + 20;
  }

  const xs = [
    ...tables.map((table) => table.x),
    ...areaFrames.map((frame) => frame.x),
    ...notes.map((note) => note.x),
  ];
  const ys = [
    ...tables.map((table) => table.y),
    ...areaFrames.map((frame) => frame.y),
    ...notes.map((note) => note.y),
  ];
  const dx = 40 - Math.min(...xs);
  const dy = 40 - Math.min(...ys);
  for (const table of tables) {
    table.x = Math.round(table.x + dx);
    table.y = Math.round(table.y + dy);
  }
  for (const frame of areaFrames) {
    frame.x = Math.round(frame.x + dx);
    frame.y = Math.round(frame.y + dy);
  }
  for (const note of notes) {
    note.x = Math.round(note.x + dx);
    note.y = Math.round(note.y + dy);
  }

  const finalCheck = validateDiagram(tables, data.relationships, rt);
  if (finalCheck.crossings.length > 0) {
    throw new Error(
      `Internal error: final placement has ${finalCheck.crossings.length} crossing(s) after translation.`,
    );
  }

  const subjectAreas = areaFrames.map((frame) => ({
    id: frame.id,
    name: frame.name,
    x: frame.x,
    y: frame.y,
    width: frame.width,
    height: frame.height,
    color: "#f2fcf7",
  }));

  const bounds = boundsOf(tables, rt);
  return {
    tables,
    relationships: data.relationships,
    notes,
    subjectAreas,
    report: {
      layout: layout.repaired ? "repaired" : "searched",
      config: layout.config,
      crossings: 0,
      lineCrossings: finalCheck.lines.crossings,
      lineOverlaps: finalCheck.lines.overlaps,
      size: { width: bounds.width, height: bounds.height },
    },
  };
}

export function diagramJson(model, composed, { now = new Date(), diagramId } = {}) {
  const id = diagramId ?? globalThis.crypto?.randomUUID?.() ?? `diagram-${Date.now()}`;
  return {
    formatVersion: 1,
    app: "drawdb-local",
    diagramId: id,
    database: model.database,
    name: model.name,
    gistId: "",
    loadedFromGistId: "",
    lastModified: now.toISOString(),
    tables: composed.tables,
    relationships: composed.relationships,
    notes: composed.notes,
    subjectAreas: composed.subjectAreas,
    views: [],
    sqlHeader: model.sqlHeader ?? "",
    pan: { x: 0, y: 0 },
    zoom: 1,
    enums: model.enums ?? [],
    types: model.types ?? [],
  };
}

export function assertSchema(diagram, rt) {
  if (rt.jsonDiagramIsValid(diagram)) return;
  throw new Error(
    "Generated JSON does not satisfy the editor's import schema. This usually means a required field was dropped while editing the skill.",
  );
}
