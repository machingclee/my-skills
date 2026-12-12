# Spec and DrawDB Local diagram JSON

The workflow uses two JSON files:

1. **Spec** (`*.spec.json`) — compact model without coordinates, sizes, or IDs.
2. **Diagram** (`<target-folder>/DrawDB/<slug>.json`) — DrawDB Local's portable
   JSON, written only after routing verifies zero card crossings.

## 1. Spec format

```json
{
  "name": "Shop schema",
  "database": "mysql",
  "sqlHeader": "",
  "enums": [],
  "types": [],
  "areas": ["Sales", "Catalog"],
  "tables": [
    {
      "name": "orders",
      "area": "Sales",
      "note": "Customer purchase order.",
      "rows": [
        { "name": "id", "type": "INTEGER", "primary": true, "notNull": true, "increment": true },
        { "name": "customer_id", "type": "INTEGER", "notNull": true },
        { "name": "status", "type": "ENUM", "values": ["DRAFT", "PAID"], "notNull": true },
        { "name": "total", "type": "DECIMAL", "size": "19,4", "notNull": true, "default": "0" }
      ],
      "indices": [{ "name": "idx_orders_customer", "unique": false, "fields": ["customer_id"] }],
      "uniqueConstraints": []
    }
  ],
  "associations": [
    {
      "from": "orders.customer_id",
      "to": "customers.id",
      "cardinality": "many_to_one",
      "onDelete": "No action",
      "onUpdate": "No action"
    }
  ],
  "classRelations": [
    {
      "kind": "composition",
      "whole": "orders",
      "part": "order_items",
      "wholeMultiplicity": "1",
      "partMultiplicity": "0..*"
    }
  ],
  "notes": [
    {
      "table": "orders",
      "title": "orders",
      "content": "One order owns its line items."
    }
  ]
}
```

### Top-level fields

| Field | Required | Meaning |
| --- | --- | --- |
| `name` | no | Diagram title; drives default filename (`slug.json`). |
| `database` | no | `generic`, `mysql`, `postgresql`, `sqlite`, `mariadb`, `transactsql`, `oraclesql`. |
| `areas` | no | Array of area names or `{ "name": "..." }` objects. |
| `tables` | **yes** | At least one table. |
| `associations` | no | Foreign-key row-to-row references (supports composite `pairs`). |
| `classRelations` | no | UML `composition`, `aggregation`, or `inheritance`. |
| `notes` | no | Free, area-scoped, or table-anchored (`"table": "<name>"`) sticky notes. |
| `enums` | no | Named enum definitions `{ "name": "...", "values": [...] }` (PostgreSQL). |
| `types` | no | Named composite type definitions (PostgreSQL). |
| `sqlHeader` | no | Optional SQL header prepended on SQL export. |

### Table & row fields

A row may be a bare string (`"email"`) or an object:

| Field | Type | Notes |
| --- | --- | --- |
| `name` | string | Required, unique within table. Exact physical column name. |
| `type` | string | SQL type token (`INTEGER`, `VARCHAR`, `BIGINT`, `DECIMAL`, `ENUM`, `UUID`, etc.). |
| `size` | string/number | Optional size or precision/scale (`255`, `"19,4"`, `3`). |
| `values` | string[] | Allowed values for MySQL `ENUM`/`SET`. |
| `unsigned` | boolean | Optional MySQL `UNSIGNED` flag. |
| `isArray` | boolean | Optional PostgreSQL array flag. |
| `primary` | boolean | Primary key member (first row defaults to `true` if omitted on every row). |
| `unique` | boolean | Single-column unique constraint. |
| `notNull` | boolean | `NOT NULL` flag. |
| `increment` | boolean | `AUTO_INCREMENT` / `IDENTITY` / `AUTOINCREMENT`. |
| `default` | string/number/boolean | Column default expression or literal. |
| `check` | string | Optional `CHECK` expression. |
| `note` | string | Optional markdown note on the column (does not change card height). |

Table-level metadata:

- `note`: optional markdown description shown via the card's note icon (does not
  change card height).
- `indices`: `[{ "name": "...", "unique": false, "fields": ["col"] }]`
- `uniqueConstraints`: `[{ "name": "...", "fields": ["col_a", "col_b"] }]`
- `comment`: **always left empty** (`""`). Non-empty comments alter DOM card
  height and invalidate offline router verification.

### Direction & multiplicity rules

DrawDB Local draws arrowheads, diamonds, and triangles on `endTableId`:

| Kind | Spec fields | Emitted `start` | Emitted `end` | Marker drawn at |
| --- | --- | --- | --- | --- |
| FK association | `from` -> `to` | referencing table/row | referenced table/row | `to` (arrowhead) |
| Composition | `part` -> `whole` | `part` | `whole` | `whole` (filled diamond) |
| Aggregation | `part` -> `whole` | `part` | `whole` | `whole` (hollow diamond) |
| Inheritance | `subclass` -> `superclass` | `subclass` | `superclass` | `superclass` (hollow triangle) |

- `wholeMultiplicity` (`endLabel`) sits near the whole/superclass.
- `partMultiplicity` (`startLabel`) sits near the part/subclass.
- Valid multiplicities: `""`, `"0..1"`, `"1"`, `"0..*"`, `"1..*"`.
- Self-references are valid for both FK associations (different rows) and class
  relations (drawn as a loop re-entering through the top edge).

### Foreign-key cardinality

The editor stores two values on a foreign-key relationship. The line always
runs from the referencing table to the referenced table.

| Value | Picture | When import sets it |
| --- | --- | --- |
| `many_to_one` | Crow's foot on the referencing table. This is the default when a spec omits `cardinality`. | The referencing columns are not uniquely constrained. |
| `none` | Plain arrow. | The referencing column is `unique`, the foreign key is the whole primary key, or those columns are a unique constraint or unique index. |

`one_to_one` is accepted and stored as `none`. `one_to_many` is accepted and
stored as `many_to_one`. SQL and Prisma export do not read this field: `UNIQUE`
and `@unique` come from the column and from unique constraints. Setting
`cardinality` does not add or remove uniqueness.

Class relations still store `cardinality: "one_to_one"`. That placeholder is
not an FK value, and it is not folded.

## 2. DrawDB Local portable JSON shape

```json
{
  "formatVersion": 1,
  "app": "drawdb-local",
  "diagramId": "uuid-v4",
  "database": "mysql",
  "name": "esales",
  "gistId": "",
  "loadedFromGistId": "",
  "lastModified": "2026-12-04T10:12:09.504Z",
  "tables": [
    {
      "id": "t1",
      "name": "car_model",
      "x": 40,
      "y": 40,
      "width": 300,
      "fields": [
        {
          "id": "t1.f1",
          "name": "id",
          "type": "INTEGER",
          "default": "",
          "check": "",
          "primary": true,
          "unique": false,
          "notNull": true,
          "increment": true,
          "comment": ""
        }
      ],
      "comment": "",
      "note": "A vehicle model in the catalogue.",
      "indices": [],
      "uniqueConstraints": [],
      "color": "#175e7a",
      "areaId": "area1"
    }
  ],
  "relationships": [
    {
      "id": "r1",
      "name": "fk_orders_customer_id_customers",
      "startTableId": "t1",
      "startFieldId": "t1.f2",
      "endTableId": "t2",
      "endFieldId": "t2.f1",
      "fields": [{ "startFieldId": "t1.f2", "endFieldId": "t2.f1" }],
      "cardinality": "many_to_one",
      "updateConstraint": "No action",
      "deleteConstraint": "No action",
      "color": "#808080"
    },
    {
      "id": "c1",
      "name": "composition_order_items_orders",
      "kind": "composition",
      "startTableId": "t3",
      "endTableId": "t1",
      "cardinality": "one_to_one",
      "fields": [],
      "startFieldId": "",
      "endFieldId": "",
      "startLabel": "0..*",
      "endLabel": "1",
      "updateConstraint": "No action",
      "deleteConstraint": "No action",
      "color": "#d1b765"
    }
  ],
  "notes": [],
  "subjectAreas": [
    {
      "id": "area1",
      "name": "Car catalog",
      "x": 8,
      "y": -12,
      "width": 904,
      "height": 721,
      "color": "#f2fcf7"
    }
  ],
  "views": [],
  "sqlHeader": "",
  "pan": { "x": 0, "y": 0 },
  "zoom": 1,
  "enums": [],
  "types": []
}
```

### Filename normalization

DrawDB Local derives the JSON filename from `name`: lowercase ASCII
letters/numbers, spaces and punctuation collapsed to `-`, `.json` suffix
(falling back to `diagram.json` if empty). Examples:

- `esales` → `DrawDB/esales.json`
- `Orders Schema` → `DrawDB/orders-schema.json`
