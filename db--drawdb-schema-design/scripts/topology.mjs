#!/usr/bin/env bun
// Usage:
//   bun topology.mjs <reference.json> <candidate.json> [--tolerance 24] [--json]
//
// Compares two versions of the same diagram and reports where the *topology*
// changed: which table sits left/right/above/below which, the order of the
// areas, and which side of a table a note was placed on. Coordinates are
// allowed to drift; a reshuffle is not.

import fs from "node:fs";

function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let index = 0; index < argv.length; index += 1) {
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

const { positional, flags } = parseArgs(process.argv.slice(2));
if (positional.length < 2) {
  console.error("Usage: bun topology.mjs <reference.json> <candidate.json> [--tolerance 24] [--json]");
  process.exit(2);
}

const tolerance = Number(flags.tolerance ?? 24);
const read = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const reference = read(positional[0]);
const candidate = read(positional[1]);

const tableHeight = (table) => table.height ?? 44 + 44 * (table.fields?.length ?? 0);
const centre = (table) => ({
  x: table.x + (table.width ?? 300) / 2,
  y: table.y + tableHeight(table) / 2,
});

function tablesByName(diagram) {
  const map = new Map();
  for (const table of diagram.tables ?? []) map.set(table.name, table);
  return map;
}

const refTables = tablesByName(reference);
const candTables = tablesByName(candidate);
const shared = [...refTables.keys()].filter((name) => candTables.has(name));

const changed = [];
const TOL = tolerance;
for (let i = 0; i < shared.length; i += 1) {
  for (let j = i + 1; j < shared.length; j += 1) {
    const a = shared[i];
    const b = shared[j];
    const ra = centre(refTables.get(a));
    const rb = centre(refTables.get(b));
    const ca = centre(candTables.get(a));
    const cb = centre(candTables.get(b));
    const sign = (value) => (value > TOL ? 1 : value < -TOL ? -1 : 0);
    const refX = sign(ra.x - rb.x);
    const candX = sign(ca.x - cb.x);
    const refY = sign(ra.y - rb.y);
    const candY = sign(ca.y - cb.y);
    if (refX && candX && refX !== candX) {
      changed.push({
        kind: "left-right",
        pair: [a, b],
        before: refX < 0 ? `${a} left of ${b}` : `${a} right of ${b}`,
        after: candX < 0 ? `${a} left of ${b}` : `${a} right of ${b}`,
      });
    }
    if (refY && candY && refY !== candY) {
      changed.push({
        kind: "above-below",
        pair: [a, b],
        before: refY < 0 ? `${a} above ${b}` : `${a} below ${b}`,
        after: candY < 0 ? `${a} above ${b}` : `${a} below ${b}`,
      });
    }
  }
}

function areaCentres(diagram) {
  const map = new Map();
  for (const area of diagram.subjectAreas ?? []) {
    map.set(area.name, { x: area.x + area.width / 2, y: area.y + area.height / 2 });
  }
  return map;
}

const refAreas = areaCentres(reference);
const candAreas = areaCentres(candidate);
const areaChanged = [];
for (const [name, ref] of refAreas) {
  const cand = candAreas.get(name);
  if (!cand) continue;
  for (const [otherName, otherRef] of refAreas) {
    if (otherName === name) continue;
    const otherCand = candAreas.get(otherName);
    if (!otherCand) continue;
    const sign = (value) => (value > TOL ? 1 : value < -TOL ? -1 : 0);
    if (sign(ref.x - otherRef.x) && sign(cand.x - otherCand.x) && sign(ref.x - otherRef.x) !== sign(cand.x - otherCand.x)) {
      areaChanged.push(`${name} / ${otherName}: left-right order changed`);
    }
    if (sign(ref.y - otherRef.y) && sign(cand.y - otherCand.y) && sign(ref.y - otherRef.y) !== sign(cand.y - otherCand.y)) {
      areaChanged.push(`${name} / ${otherName}: above-below order changed`);
    }
  }
}

function noteSides(diagram) {
  const tables = new Map();
  for (const table of diagram.tables ?? []) tables.set(table.name, table);
  const result = new Map();
  for (const note of diagram.notes ?? []) {
    const table = tables.get(note.title);
    if (!table) continue;
    const cx = note.x + note.width / 2;
    const cy = note.y + (note.height ?? 120) / 2;
    const tx = table.x + (table.width ?? 300) / 2;
    const ty = table.y + tableHeight(table) / 2;
    const dx = cx - tx;
    const dy = cy - ty;
    const side = Math.abs(dx) >= Math.abs(dy) ? (dx < 0 ? "left" : "right") : dy < 0 ? "above" : "below";
    result.set(note.title, side);
  }
  return result;
}

const refNotes = noteSides(reference);
const candNotes = noteSides(candidate);
const noteChanged = [];
for (const [title, side] of refNotes) {
  const next = candNotes.get(title);
  if (next && next !== side) noteChanged.push({ note: title, before: side, after: next });
}

const report = {
  reference: positional[0],
  candidate: positional[1],
  tablesCompared: shared.length,
  pairChanges: changed,
  areaChanges: areaChanged,
  noteSideChanges: noteChanged,
  ok: changed.length === 0 && areaChanged.length === 0 && noteChanged.length === 0,
};

if (flags.json) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log(`Compared ${shared.length} tables (${positional[0]} -> ${positional[1]})`);
  console.log(`  left/right or above/below changes  ${changed.length}`);
  for (const entry of changed.slice(0, 12)) console.log(`    ${entry.kind}: ${entry.before}  ->  ${entry.after}`);
  console.log(`  area order changes                 ${areaChanged.length}`);
  for (const entry of areaChanged.slice(0, 8)) console.log(`    ${entry}`);
  console.log(`  note side changes                  ${noteChanged.length}`);
  for (const entry of noteChanged.slice(0, 8)) console.log(`    ${entry.note}: ${entry.before} -> ${entry.after}`);
  console.log(report.ok ? "topology preserved" : "topology changed");
}

process.exit(report.ok ? 0 : 1);
