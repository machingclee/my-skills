# Layout search, validation, and topology

## Exact zero-card-crossing guarantee

The scripts load DrawDB Local's own modules from the `drawdb-local` checkout:

- `src/utils/relationshipRouting.js` → `routeAllRelationships`
- `src/utils/routeChannels.js` → `segmentsOfPoints`, `segmentCrossesRect`,
  `parsePathSubpaths`
- `src/utils/utils.js` → `getTableHeight`, `getTableWidth`,
  `getRelatedFieldKeysByTable`
- `src/utils/relationshipGeometry.js` → `buildRelationshipGeometry`
- `src/utils/calcPath.js` → `calcCompositePath` (composite FK forks)
- `src/utils/validateSchema.js` → `jsonDiagramIsValid`

Every candidate layout is routed with `routeAllRelationships` and every segment
(including composite FK forks computed by `calcCompositePath`) is tested
against every table card rectangle with `segmentCrossesRect`. A file is written
only when `cardCrossings === 0` and `jsonDiagramIsValid` passes.

## How `generate.mjs` searches layouts

1. Normalizes the spec and preserves SQL/Prisma metadata (`size`, `unsigned`,
   `values`, `indices`, `uniqueConstraints`, `enums`, `types`, `table.note`).
2. Evaluates deterministic layout candidates:
   - **grid** (2–4 columns)
   - **waterfall** (1–3 columns)
   - **shelf** (multi-area blocks arranged side by side in rows of 2–3)
   - **staggered grid / shelf** (vertical column offsets so cross-column lines
     travel through open gaps)
   - four orderings (`bfs`, `class`, `degree`, `spec`) plus wider exploded
     passes for dense graphs
3. Prefers 3+ column blocks for large areas (9+ tables) when compact and
   crossing-free.
4. Repairs near-misses (1–3 crossings) or the closest candidate by nudging
   single cards and scaling coordinates; re-verifies every move. Exits non-zero
   without writing if zero crossings cannot be reached.
5. Places anchored notes beside their target cards in the quietest gutter, wraps
   area frames around member tables, anchored notes, and intra-area routed
   segments, shifts coordinates positive, re-routes, and validates JSON schema.

## Preserving settled topology

`generate.mjs` computes a fresh layout from scratch. Once a diagram has been
reviewed or edited by the user in DrawDB Local:

- Treat its **topology** as settled (relative left/right and above/below order
  of tables, area order, and note sides).
- For incremental schema edits, update the existing JSON in place, then check:
  1. `bun scripts/validate.mjs <diagram.json>` → `lines through cards 0`
  2. `bun scripts/topology.mjs <previous.json> <updated.json>` → `topology preserved`
- Only run a full re-layout (`generate.mjs --force`) when the user asks for one
  or when an in-place edit cannot stay crossing-free.

## Finding the `drawdb-local` checkout

`scripts/runtime.mjs` resolves the checkout in order:

1. `--repo /path/to/drawdb-local`
2. `DRAWDB_REPO=/path/to/drawdb-local`
3. Current working directory and its ancestors
4. Default local checkout `/Users/chingcheonglee/Repos/Javascript/drawdb-local`

Run all scripts with **Bun** (`bun ...`), because `drawdb-local`'s `src/`
modules use extensionless ESM imports.
