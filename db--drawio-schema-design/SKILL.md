---
name: db--drawio-schema-design
description: >-
  Draw a database schema as a draw.io file, and convert that diagram back into
  Prisma, using this author's convention. Tables and columns stay snake_case
  physical names. A filled diamond is composition: the child belongs to that
  one parent. A hollow diamond is a many-to-many, or a folder grouping its
  members (`note_folder`, `pdf_tag_folder`, `pdf_document_folder`). Neither diamond touches a
  junction table. A plain arrow is a foreign key. No diamond or arrow
  crosses any table body; route both through the gaps, and check every segment
  against every table (see Clearance). Two connectors never share a
  run: not the same y, and not the same x. An enum is
  "column: VALUE | VALUE". Use when creating or editing a schema ERD, or when
  turning a .drawio data model into schema.prisma or the reverse. The Prisma
  conventions were taken from esales-prisma.
---

# draw.io schema design

The picture standard is https://drive.google.com/file/d/1ARx2oOFIIS8csweop2muQG9AaKw0WO1x/view?usp=drive_link (`user`, `comment`, `rel_comment_comment`, `user_rate_limit`). The Prisma standard compared against it is `/Users/chingcheonglee/Repos/hkev/java-modules/web.sales/esales-prisma/prisma/schema.prisma` (MySQL, generator `prisma-client-js`). Those two files are not the same model. Names, enums, keys, and relations below come from the sales schema. The shapes and arrows come from the Drive file.

Copy spelling as stored. Sales names include `aggrement`, `notifiaction_notification`, `notificaiton_redirect_action`, `manufacfuring_year`, `manufacfuring_country`, `orginal_price`, `unregisterd`, `documenent_url`, enum values `GENERATED_PREOVISIONAL_SALES_AGREEMENT`, `SIGNED_PREOVISIONAL_SALES_AGREEMENT`, and `GLOABL`. The Drive file spells `uer_name`. Keep mixed FK spellings as separate columns: `selling_orderId`, `selling_offerId`, `onclick_action_Id`, and the different column `onclick_action_id`.

## Tooling

Use the `drawio` MCP server (`@drawio/mcp`) for every diagram. Do not paste raw XML into chat, and do not write or edit a `.drawio` file by hand.

- `open_drawio_xml` with the diagram XML opens it in the draw.io editor; the user saves it from there. Its `postLayout` and `routing` options are alternatives, not a pair.
- `get_drawio_reference` with `format: "xml"` only for topics the Skeleton below does not cover (layers, tags, containers, tables).
- For an existing local `.drawio` file, inspect and change its pages with `list_pages` / `get_page` / `set_page` instead of rewriting the file.
- `open_drawio_csv` and `open_drawio_mermaid` are for CSV or Mermaid input; this skill's output is draw.io XML.
- If the MCP server is unavailable, say so. Do not fall back to a hand-written file or a raw XML dump.

## Names

A model name is the table name, snake_case. A scalar field name is the column name, snake_case. This schema has no field `@map`.

`@@map` exists only where the model name is not the table name:

| Model | Drawn header / table |
|---|---|
| `aggrement` | `selling_provisional_sales_agreement` |
| `status_agreement_generated` | `selling_status_provisional_sales_agreement_generated` |
| `status_agreement_signed` | `selling_status_provisional_sales_agreement_signed` |
| `status_transaction_confirmed` | `selling_status_transaction_confirmed` |
| `status_transaction_processing` | `selling_status_transaction_processing` |
| `status_transaction_cancelled` | `selling_status_transaction_cancelled` |

Everywhere else the header is the model name (`car_model`, not `CarModel`).

## Tables

Yellow swimlane. Width 140 unless a column name would be clipped.

```
swimlane;fontStyle=0;childLayout=stackLayout;horizontal=1;startSize=30;horizontalStack=0;resizeParent=1;resizeParentMax=0;resizeLast=0;collapsible=1;marginBottom=0;whiteSpace=wrap;html=1;fillColor=#fff2cc;strokeColor=#d6b656;
```

Column row. A row named `id` is 20px tall. Every other row is 30px, including the first row of a table that has no `id` (`user_rate_limit.user_email`). Parent height is 30 plus the row heights. Stack `y` from 30.

```
text;align=left;verticalAlign=middle;spacingLeft=4;spacingRight=4;overflow=hidden;points=[[0,0.5],[1,0.5]];portConstraint=eastwest;rotatable=0;whiteSpace=wrap;html=1;fillColor=default;
```

An enum field is one row, field name, then the variants in declaration order, separated by ` | `: `media_type: IMAGES | VIDEO | AUDIO | PDF | TEXT | YOUTUBE_LINK`. The enum's own name is not drawn. `type annotation_type` is drawn `type: CATEGORY | TAG`. A Boolean stays the bare column name (`is_deleted`, `is_published`).

## Aggregate

The diamond is between two table shapes, not between columns. The source is the `1` side. `diamondThin`, no arrowhead on the child, labels `1` and `0..*` or `0..1`. These two files use only those two child multiplicities.

A filled diamond is composition: the child belongs to that one parent. A many-to-many uses a hollow diamond. A folder that groups members uses that same hollow diamond, `1` to `0..*`, because membership is not composition. `note_folder` diamonds to `note`. `pdf_tag_folder` diamonds to `pdf_tag`. `pdf_document_folder` diamonds to `pdf_document`. The fill is the only difference. `startFill=1` is filled. `startFill=0` is hollow.

Never draw a diamond with a junction table. A junction is the link (`rel_*`, `car_rel_*`, `selling_rel_*`, or any table whose job is the pair of foreign keys). It is never the source or the target of a diamond. Its foreign keys are plain arrows. A many-to-many diamond connects the two entity tables, is hollow, and routes above them. `rel_pdf_document_folder_pdf_document` has two arrows and no diamond. The document still owns `note_folder`, `note`, and `highlight` with a filled diamond.

Composition, the child belongs to the parent:

```
edgeStyle=orthogonalEdgeStyle;rounded=0;orthogonalLoop=1;jettySize=auto;html=1;exitX=0.75;exitY=0;exitDx=0;exitDy=0;entryX=0.25;entryY=0;entryDx=0;entryDy=0;fillColor=#ffe6cc;strokeColor=#d79b00;startArrow=diamondThin;startFill=1;startSize=12;endArrow=none;endFill=0;
```

Many-to-many, hollow:

```
edgeStyle=orthogonalEdgeStyle;rounded=0;orthogonalLoop=1;jettySize=auto;html=1;exitX=0.75;exitY=0;exitDx=0;exitDy=0;entryX=0.25;entryY=0;entryDx=0;entryDy=0;fillColor=#ffe6cc;strokeColor=#d79b00;startArrow=diamondThin;startFill=0;startSize=12;endArrow=none;endFill=0;
```

Route it above both tables. Label style `edgeLabel;html=1;align=center;verticalAlign=middle;resizable=0;points=[];`, with `1` at `x="-0.84"` and the child multiplicity at `x="0.9"`. A self-aggregate uses the same diamond and routes outside the box (`exitX=0.75;exitY=0`, `entryX=1;entryY=0.25`).

## Clearance

No connector touches a table it does not end on. A diamond and a foreign-key arrow both travel in the gaps and the margins: above the tables, beside them, or through a gutter between them. A segment may touch the border of a table only where it enters or leaves that table — its own source or target.

**Crossing is not containment.** A segment is illegal the moment any part of it passes through a table body, however brief that part is and however much of the segment lies outside. The failure to watch for: a long horizontal at one `y` that runs on past a table which *also* sits at that `y`, so the line enters one side of the box and leaves the other. That `y` was never a free lane — it was the table. A lane is free only against **every** table whose band contains it, not against the tables beside it. Never shorten a route by crossing a body; route around it (above, below, or through a gutter) or move the tables.

For every segment and every table, against the table's box `(x, y, w, h)`:

- horizontal segment at `y0` spanning `x1..x2`: illegal when `y < y0 < y + h` and its span overlaps `x..x + w` by more than the point where it enters or leaves that table;
- vertical segment at `x0` spanning `y1..y2`: the same test with the roles swapped.

Run this over the file before saving. The XML does not show a crossing at a glance, and neither does a thumbnail:

```python
import xml.etree.ElementTree as ET

model = ET.parse("schema.drawio").getroot().find(".//mxGraphModel")
cells = {c.get("id"): c for c in model.iter("mxCell") if c.get("id")}

def geom(c):
    g = c.find("mxGeometry")
    return {k: float(g.get(k, 0) or 0) for k in ("x", "y", "width", "height")} if g is not None else None

def box(cid):
    g, p = geom(cells[cid]), cells[cid].get("parent")
    if p in (None, "0", "1"):
        return (g["x"], g["y"], g["width"], g["height"])
    pg = geom(cells[p])
    return (pg["x"] + g["x"], pg["y"] + g["y"], g["width"] or pg["width"], g["height"] or pg["height"])

def point(cid, fx, fy):
    x, y, w, h = box(cid)
    return (x + fx * w, y + fy * h)

tables = {i: box(i) for i in cells
          if cells[i].get("vertex") == "1" and cells[i].get("parent") in ("1", None) and i != "1"}

for e in model.iter("mxCell"):
    if e.get("edge") != "1" or not e.get("source") or not e.get("target"):
        continue
    st = dict(p.split("=", 1) for p in e.get("style", "").split(";") if "=" in p)
    pts = [point(e.get("source"), float(st.get("exitX", .5)), float(st.get("exitY", .5)))]
    arr = e.find("mxGeometry/Array")
    if arr is not None:
        pts += [(float(p.get("x")), float(p.get("y"))) for p in arr.findall("mxPoint")]
    pts.append(point(e.get("target"), float(st.get("entryX", .5)), float(st.get("entryY", .5))))
    for (x1, y1), (x2, y2) in zip(pts, pts[1:]):
        for tid, (bx, by, bw, bh) in tables.items():
            if tid in (e.get("source"), e.get("target")):
                continue
            overlap_x = min(max(x1, x2), bx + bw) - max(min(x1, x2), bx)
            overlap_y = min(max(y1, y2), by + bh) - max(min(y1, y2), by)
            if overlap_x > 1 and overlap_y > 1:
                print("crosses", e.get("id"), "through", tid, ((x1, y1), (x2, y2)))
```

A rendered picture is the second check, not the first: `draw.io --export --format png --output /tmp/x.png schema.drawio` (Electron may need `--no-sandbox`). Look at the picture once the geometry above is silent.

Two lines may cross each other at a point in a gutter. They do not overlap. A horizontal run does not share its y with another horizontal run, and a vertical run does not share its x with another vertical run. Give each connector its own lane. If several arrows enter one column, land them on different points of that row so the last stubs do not sit on one line.

The sales schema has no `onDelete`. The diamond does not become `onDelete: Cascade`, and Cascade does not become a diamond.

Draw a diamond when the child belongs to the parent:

- Parent field is `Child[]` and the child's FK references the parent's `id`: `1` to `0..*`. Sales example: `car_model` owns `car_model_avatar` through `car_model_id`.
- Parent field is `Child?`, the child's FK is required, and it references the parent's `id`: `1` to `0..1`. Uniqueness is either `@unique` on the FK (`ad_media_id` on each ad-media payload and on `car_model_ad_media_image_container`) or `@@unique([fk])` with no field-level `@unique` (`aggrement.selling_order_id`, every `status_*.selling_order_status_id`). Keep whichever form the model already has.

One parent can own several `0..1` extensions at once. Draw one diamond per child. `car_model_ad_media` has optional text, video, audio, pdf, youtube link, and image container. `selling_order_status` has five optional `status_*` tables. The same parent still has its own required FK arrow back to its owner (`car_model_advertisement_id`, `selling_orderId`).

`booking_scheduled_car_assignee` to `booking_assigned_sales`, `booking_assigned_customer`, `booking_car_assignee_registered`, and `booking_car_assignee_unregistered` is `1` to `0..*`. Those FKs are not unique. A relation name that says "extended" does not make the diamond `0..1`.

A self-diamond and a self-link are different pictures.

- Drive `comment` diamonds to itself, `1` to `0..*`, and has no parent-comment column. `rel_comment_comment` carries `parent_comment_id` and `child_comment_id`, plus its own `id`. The link table has arrows and no diamond.
- Sales has no self-diamond. `selling_car` reaches itself through `selling_rel_carsalesoffer_carspecialoffer`, with `@relation("OriginalItem")` and `@relation("SpecialOfferItem")`. Draw two arrows from that join. Draw no diamond on `selling_car`.

Do not diamond a pointer that goes the other way (`car_model.avatar_id` → `car_model_avatar.id`, named `"selected-avatar"`). A join model's foreign keys are arrows only (`car_rel_carmodel_annotation`, either `selling_rel_*` model, Drive `user_rate_limit`, Drive `rel_comment_comment`). Do not draw the diamond from a parent onto that join table either.

## Foreign key

One plain arrow per `@relation` that has `fields` and `references`, from the `fields` column to the `references` column. A back-relation with no `fields` is not an arrow (`avatar_for_car_model car_model? @relation("selected-avatar")`). No diamond, no crow's foot, no label on the arrow. The default arrowhead points at the referenced column.

```
edgeStyle=orthogonalEdgeStyle;rounded=0;orthogonalLoop=1;jettySize=auto;html=1;exitX=0;exitY=0.5;exitDx=0;exitDy=0;entryX=1;entryY=0.5;entryDx=0;entryDy=0;
```

Exit from the side that faces the target. The arrow's target cell is the `references` column. The same clearance rule as Aggregate applies: the arrow does not cross any table, and it does not share a horizontal y or a vertical x with another connector. Every sales `@relation` uses `references: [id]`. The Drive file also targets a non-id column: `user_rate_limit.user_email` → `user.user_email`, while `comment.user_email` → `user.id`. The source column name need not match the target model or the target column (`selling_sales_offer_id` → `selling_car.id`, `timeslot_option_id` → `booking_timeslot_option.id`, `container_id`, `ad_media_id`, `sales_item_id`).

A scalar is an arrow only when it is the `fields` list of a `@relation`. These are columns, and they get no arrow: `user_id`, `created_by_user_id`, `echarge_user_id`, `select_by_user_identifier`, `read_by_user_id`, `used_selected_timeslot_id`, `offer_id` on `selling_rel_offer_handlingfee`, and Drive `article_uuid`. `offer_id` stays a plain `Int` inside `@@unique([offer_id, handlingfee_id])`. The relation column next to it is `selling_offerId Int?`.

In the Drive file, `parent_comment_id` is a column-to-column arrow and the `child_comment_id` edge leaves the `rel_comment_comment` shape and enters `comment.id`. Read that as the remaining `*_id` column on that table. Draw a new FK from the column cell.

A sales ownership diamond is paired with the child's FK arrow. The Drive self-diamond on `comment` has its FK arrows on `rel_comment_comment` instead.

## Prisma to draw.io

1. Header from the Names table. Omit generator, datasource, `///` comments, `@@index`, `@@unique`, `@unique`, `@db`, and `@default`.
2. One row per scalar field, schema order, exact name. Skip a field whose type is a model or a list of a model (`sellingItems`, `car_model`, `sellingOffer`, `avatar_for_car_model`).
3. Enum row as under Tables. Boolean and every other scalar stay the bare name. `String?` and `Int?` are still just the name.
4. One arrow per `@relation(fields, references)`, including an optional one (`selling_offerId`). Follow Foreign key for columns that look like ids and are not relations.
5. Diamond only for the cases under Aggregate, one diamond per child, and never with a junction table as either end. Composition is filled (`startFill=1`). A many-to-many diamonds the two entity tables with a hollow diamond (`startFill=0`). A folder grouping is hollow too: `note_folder` to `note`, `pdf_tag_folder` to `pdf_tag`, `pdf_document_folder` to `pdf_document`. `avatar_id` is a second arrow and no second diamond. A self-link through a named join is two arrows and no self-diamond.
6. `@relation("selected-avatar")`, `@relation("all-avatars")`, `@relation("OriginalItem")`, and `@relation("SpecialOfferItem")` are not drawn. Keep them in Prisma.

## Draw.io to Prisma

Keep generator (`prisma-client-js`), datasource (`mysql`), `///` comments, field order, `@db`, `@default`, `?`, `@unique`, `@@unique`, `@@id`, and `@@index` that the diagram does not show. Do not add `@@index([id])` to a model that already has none: `car_model_advertisement`, `booking_car_assignee_registered`, `booking_car_assignee_unregistered`, `booking_schedule_link`, `aggrement`, `selling_order_status`, `notification_admin_notification`, `notification_personal_notification`, `notification_onclick_action`, `notificaiton_redirect_action`. Do not recase names. Do not add `@map` on a field.

### Key shapes

Do not turn a `@@unique` join into `@@id`, or the reverse.

| Diagram | Prisma |
|---|---|
| Header `car_model` | `model car_model` with no `@@map` |
| Header that is already mapped | Keep the existing model name and its `@@map` |
| Row `id` on an ordinary new model | `id Int @id @default(autoincrement())` and `@@index([id])` |
| Existing uuid `id` | Keep `String @id @default(uuid()) @db.VarChar(36)` on `file_upload_log`. That model has `started_at` and `completed_at`, and no `created_at` |
| Has `id`, arrows, no diamond | An entity, or a link that owns its own `id`. Drive `rel_comment_comment`. Sales `booking_rel_selectedtimeslot_assignee`. `notification_read_list` also keeps `@@unique([notification_id, read_by_user_id])` |
| No `id`, two FK arrows, no diamond, `car_rel_*` | `@@id([fk, fk])` plus `@@index` on each FK, as `car_rel_carmodel_annotation` |
| No `id`, two FK arrows, no diamond, `selling_rel_*` | `@@unique([fk, fk])` and no `@@id`, as both `selling_rel_*` models |
| No `id`, one arrow | Satellite. Drive `user_rate_limit`: the arrow column is the key and it references `user.user_email`. Do not add `id`. Do not write `@@id` of two columns. No sales model matches this shape |
| `created_at` | `BigInt @default(dbgenerated("(UNIX_TIMESTAMP(UTC_TIMESTAMP(3)) * 1000)"))` |
| `created_at_hk` | `String @default(dbgenerated("(DATE_FORMAT(UTC_TIMESTAMP() + INTERVAL 8 HOUR, '%Y-%m-%d %H:%i:%s'))"))` |
| `updated_at` | Drive only (`user_rate_limit`). Sales has no `updated_at`. Leave it untyped until specified |
| `role: USER \| ADMIN` | MySQL enum, variants in that order |
| Arrow `car_model_id` → `id` | `@relation(fields: [car_model_id], references: [id])`, no `onDelete` |
| Arrow onto a non-id column | `references` is that column (`user.user_email` in the Drive file) |
| Filled diamond `1` / `0..*` | composition. Back-relation `Child[]`, child FK required |
| Filled diamond `1` / `0..1` | composition. Back-relation `Child?`, child FK required and unique, in the form under Aggregate |
| Hollow diamond `1` / `0..*` | many-to-many, or a folder grouping its members. The two entity tables are the ends. A many-to-many junction keeps the two foreign-key arrows and is not either end of the diamond. `note_folder` and `pdf_tag_folder` keep an optional member FK (`note.note_folder_id`, `pdf_tag.pdf_tag_folder_id`). Do not turn the hollow diamond into a required child FK on one entity |

A new model also gets `@@index` on each FK column. It writes `id` (when it has one), then scalar rows in diagram order, then relation fields, then `@@` attributes. An existing model keeps its own field order. Relation fields come before the FK scalars in `car_rel_carmodel_annotation`, `booking_assigned_sales`, and `booking_assigned_customer`. `selling_rel_carsalesoffer_carspecialoffer` puts the two FK scalars first. `selling_rel_offer_handlingfee` puts `offer_id` and `handlingfee_id` first, the relation fields next, and `selling_offerId` last.

A new enum uses the field name when that name is already specific (`currency`, `media_type`, `system_level`). Keep an existing enum name when the field name differs:

| Field | Enum |
|---|---|
| `car_model_annotation.type` | `annotation_type` |
| `booking_scheduled_car_assignee.type` | `assignee_type` |
| `selling_sales_item.type` | `sale_item_type` |
| `notifiaction_notification.type` | `notification_type` |
| `notification_onclick_action.type` | `onclick_action_type` |
| `selling_order_status.order_status` | `order_status_type` |
| `file_upload_log.status` | `upload_status` |
| `booking_schedule_link.user_type` | `schedule_user_type` |

Do not create an enum named `type` or `status` for those fields.

The relation field and the back-relation are not rows. Preserve their names and their `@relation("...")` names. camelCase and snake_case both occur (`sellingItems`, `carAvatars`, `relVehicleCategories`, `vbookingSchedules`, `sellingOffer`, `vehicle_stock`, `vehicle`, `car_category`, `vbooking_scheduled_vehicle`). Two relations between the same models need the names already in the schema. The inverse may omit `fields` and `references` when the FK lives on the other model.

A new ordinary column has no type on the diagram. Do not guess `String`, `Int`, `Decimal`, `Float`, `DateTime`, `BigInt`, or `?`. The exceptions are `id`, `created_at`, `created_at_hk`, and an enum row. Copy these from the existing field when the column already exists: `@db.Decimal(19, 4)` (handling-fee `price` also has `@default(0)`), `@db.Text`, `@db.MediumText`, `@db.VarChar(n)`, `token` as `@unique @db.VarChar(64)`, `String @default("")`, `user_id` `@default("Unknown")` on `car_model_ad_media`, `Int @default(0)`, `Int @default(1)`, `Boolean @default(false)`, `Boolean @default(true)`, `BigInt?` on `used_at` / `from_date` / `to_date`, `Float` on `duration_in_hour`, `BigInt` on `version`, and `DateTime? @db.DateTime(3)` on `started_at` / `completed_at`. An arrow does not say whether the FK is optional.

## Skeleton

Page is 850 by 1100, grid 10. Edges are children of the root cell, never of a table.

```xml
<mxCell id="parent" parent="1" value="parent" vertex="1"
  style="swimlane;fontStyle=0;childLayout=stackLayout;horizontal=1;startSize=30;horizontalStack=0;resizeParent=1;resizeParentMax=0;resizeLast=0;collapsible=1;marginBottom=0;whiteSpace=wrap;html=1;fillColor=#fff2cc;strokeColor=#d6b656;">
  <mxGeometry x="80" y="220" width="140" height="80" as="geometry"/>
</mxCell>
<mxCell id="parent-id" parent="parent" value="id" vertex="1"
  style="text;align=left;verticalAlign=middle;spacingLeft=4;spacingRight=4;overflow=hidden;points=[[0,0.5],[1,0.5]];portConstraint=eastwest;rotatable=0;whiteSpace=wrap;html=1;fillColor=default;">
  <mxGeometry y="30" width="140" height="20" as="geometry"/>
</mxCell>
<mxCell id="parent-name" parent="parent" value="name" vertex="1"
  style="text;align=left;verticalAlign=middle;spacingLeft=4;spacingRight=4;overflow=hidden;points=[[0,0.5],[1,0.5]];portConstraint=eastwest;rotatable=0;whiteSpace=wrap;html=1;fillColor=default;">
  <mxGeometry y="50" width="140" height="30" as="geometry"/>
</mxCell>
```

Do not switch to `shape=table`, `entityRelationEdgeStyle`, crow's-foot arrows, PascalCase models, or `onDelete: Cascade`.
