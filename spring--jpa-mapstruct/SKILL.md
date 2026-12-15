---
name: spring--jpa-mapstruct
description: >-
  Model JPA entity projections as static nested DTO classes (Entity.DTO,
  Entity.FrontendListDTO, Entity.FrontendSingleDTO, role-specific *DTO) and map
  them with a centralized Spring MapStruct DTOMapper
  (@Mapper componentModel="spring", unmappedTargetPolicy=ReportingPolicy.ERROR).
  Covers Maven Lombok + MapStruct annotationProcessorPaths wiring, static nested
  DTO vs common.dto.{request,response} placement, flattened parent IDs, lazy-load-free
  projections, @Named cycle-breaking for bidirectional relations, @AfterMapping
  hooks, caller-enriched ignored fields, and @MappingTarget in-place updates
  (with NullValuePropertyMappingStrategy.IGNORE and before/after snapshots).
  Use when adding MapStruct to a Spring Boot JPA project, defining static class
  DTO {} inside JPA entities, wiring DTOMapper, breaking MapStruct mapping
  cycles, or implementing request DTO → entity in-place updates.
---

# Spring Boot JPA + MapStruct (`static class DTO`)

Standardizes how JPA entities expose DTO projections and how MapStruct maps
entities ↔ DTOs in Spring Boot applications:

1. **Static nested `DTO` classes on `@Entity`** (`Entity.DTO`,
   `Entity.FrontendListDTO`, `Entity.FrontendSingleDTO`, etc.) for 1:1 entity
   shapes, command/query return types, and event payloads.
2. **Free-standing `common.dto.request.*` / `common.dto.response.*`** for HTTP
   write bodies and multi-aggregate composed responses.
3. **One centralized Spring `DTOMapper`** annotated with
   `@Mapper(componentModel = "spring", unmappedTargetPolicy = ReportingPolicy.ERROR)`
   covering both `entity → DTO` and `request DTO → @MappingTarget entity`
   in-place updates.

## Mandatory Trigger

Invoke this skill **before writing entity DTOs or MapStruct mappers** when the
user asks to:

- Add MapStruct to a Spring Boot + JPA + Lombok project.
- Create `public static class DTO` (or `FrontendListDTO` / `FrontendSingleDTO`)
  inside a JPA entity.
- Create or extend `DTOMapper` (`toDTO`, `toFrontendListDTO`, `update*`).
- Fix MapStruct unmapped-target errors, bidirectional relation cycles, or
  unwanted JPA lazy loads during DTO mapping.
- Implement in-place entity updates from an `Update*DTO` using `@MappingTarget`.

## Inputs (collect or infer before generating)

| Input | Meaning | Example / default |
|---|---|---|
| `basePackage` | project base package | `com.example.service` |
| `Entity` / `entity` | JPA entity name | `CarModel` / `carModel` |
| `projections` | which nested DTOs the entity needs | `DTO` (always); add `FrontendListDTO`, `FrontendSingleDTO`, or `<Role>DTO` only when screens need distinct shapes |
| `updateDto` | whether an in-place `Update{{Entity}}DTO` update method is needed | `true` / `false` |
| `mapstructVersion` | MapStruct version | `1.5.5.Final` (or `1.6.x`) |

## What It Produces

```
pom.xml                                             ← merge templates/pom.snippet.xml
src/main/java/{{basePackage}}/
  common/jpa/
    DTOMapper.java                                  ← templates/DTOMapper.java (merge if exists)
    entity/
      {{Entity}}.java                               ← add // region DTOs from templates/EntityWithDTOs.java
  common/dto/
    request/
      Update{{Entity}}DTO.java                      ← templates/UpdateRequestDTO.java (when updating)
```

**Merge, do not overwrite.** If `DTOMapper.java` already exists, append new
mapping methods to the appropriate section (`entity → DTO` or
`request DTO → entity`).

---

## 1. Maven Setup (Lombok + MapStruct)

Merge `templates/pom.snippet.xml` into `pom.xml`.

```xml
<dependency>
    <groupId>org.mapstruct</groupId>
    <artifactId>mapstruct</artifactId>
    <version>1.5.5.Final</version>
</dependency>
```

Configure `maven-compiler-plugin` with `<annotationProcessorPaths>` so
**Lombok runs before `mapstruct-processor`**:

```xml
<plugin>
    <groupId>org.apache.maven.plugins</groupId>
    <artifactId>maven-compiler-plugin</artifactId>
    <configuration>
        <annotationProcessorPaths>
            <path>
                <groupId>org.projectlombok</groupId>
                <artifactId>lombok</artifactId>
                <version>${lombok.version}</version>
            </path>
            <path>
                <groupId>org.mapstruct</groupId>
                <artifactId>mapstruct-processor</artifactId>
                <version>1.5.5.Final</version>
            </path>
            <!-- Add lombok-mapstruct-binding if target DTOs use @Builder or if IDE/Maven fails to see Lombok accessors -->
            <path>
                <groupId>org.projectlombok</groupId>
                <artifactId>lombok-mapstruct-binding</artifactId>
                <version>0.2.0</version>
            </path>
        </annotationProcessorPaths>
    </configuration>
</plugin>
```

> **Note:** Whenever you add/rename fields on an entity or nested `DTO`, run
> `mvn compile` (or `mvn clean compile` if incremental compilation leaves a
> stale `DTOMapperImpl` in `target/generated-sources/annotations`).

---

## 2. Static Nested `DTO` Conventions

### Placement rule: Nested `Entity.DTO` vs `common.dto.*`

| Shape | Where it lives | Example |
|---|---|---|
| Canonical 1-entity shape (command/query return, domain event payload, snapshots, nested child) | `public static class DTO` inside the `@Entity` | `CarModel.DTO` |
| List / table / card screen projection of 1 entity | `public static class FrontendListDTO` inside the `@Entity` | `CarModel.FrontendListDTO` |
| Detail screen projection of 1 entity | `public static class FrontendSingleDTO` inside the `@Entity` | `CarModel.FrontendSingleDTO` |
| Role-specific projection of 1 entity | `public static class CustomerDTO` (or `<Role>DTO`) inside the `@Entity` | `BookingTimeslotOption.CustomerDTO` |
| HTTP write/update request body | `common.dto.request.*` | `UpdateCarModelDTO` |
| Multi-aggregate / composed API response | `common.dto.response.*` (may embed `Entity.DTO` / `Entity.FrontendListDTO`) | `PublicSellingOfferDTO` |

**Never** put HTTP `@RequestBody` DTOs inside an `@Entity` class.

### Entity & nested DTO structure

Place all nested DTOs at the bottom of the `@Entity` inside `// region DTOs`:

```java
@Getter
@Setter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
@Entity
@DynamicInsert
@DynamicUpdate
@Table(name = "car_model")
@EqualsAndHashCode(onlyExplicitlyIncluded = true)
public class CarModel {

    // region all columns
    @Setter(AccessLevel.NONE)
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    @EqualsAndHashCode.Include
    private Integer id;

    private String carBrand;
    private String carModelName;
    // endregion

    // region relations
    @ManyToMany(...)
    private Set<CarModelAnnotation> annotations = new LinkedHashSet<>();

    @OneToOne(fetch = FetchType.LAZY)
    private CarModelAvatar selectedAvatar;
    // endregion

    // region DTOs
    @Data
    public static class DTO {
        private Integer id;
        private String carBrand;
        private String carModelName;
        private Set<CarModelAnnotation.DTO> annotations;
        private CarModelAvatar.DTO avatar; // renamed via @Mapping
    }

    @Data
    public static class FrontendListDTO {
        private Integer id;
        private String carBrand;
        private String carModelName;
        private Boolean availableForBooking; // derived via expression
        private Set<CarModelAnnotation.DTO> annotations;
        private CarModelAvatar.DTO selectedAvatar;
    }

    @Data
    public static class FrontendSingleDTO {
        private Integer id;
        private String carBrand;
        private String carModelName;
        private Set<CarModelAnnotation.DTO> annotations;
        private Set<CarModelAvatar.DTO> carAvatars;
        private CarModelAvatar.DTO selectedAvatar;
    }
    // endregion
}
```

### Rules for `static class DTO`

- **Entity uses `@Getter` + `@Setter` + `@EqualsAndHashCode(onlyExplicitlyIncluded = true)`** — never `@Data` on JPA entities.
- **Nested DTO uses `@Data`** (generates getters, setters, `equals`, `hashCode`, `toString`, and a public no-arg constructor that MapStruct instantiates).
- Add `@NoArgsConstructor @AllArgsConstructor @Builder` to a nested DTO **only** when callers need to construct it manually (e.g. audit/event DTOs).
- **Flatten parent back-references to scalar IDs** (`private Integer parentId;`) instead of embedding `Parent.DTO` to avoid cycles and unnecessary joins.
- **Child collections** use `List<Child.DTO>` or `Set<Child.DTO>`. MapStruct automatically converts `Set<Child>` ↔ `List<Child.DTO>` / `Set<Child.DTO>` using `toDTO(Child)`.
- **Derived entity getters** (e.g., `public Set<Selected> getSelectedOptions()`) are automatically discovered by MapStruct when the DTO has a matching field name.

---

## 3. Centralized `DTOMapper` Patterns

Create **one** mapper interface at `{{basePackage}}.common.jpa.DTOMapper` (or one per bounded context only if the project grows very large):

```java
@Mapper(componentModel = "spring", unmappedTargetPolicy = ReportingPolicy.ERROR)
public interface DTOMapper {
    // ── entity → DTO ────────────────────────────────────
    // ── request DTO → entity (in-place update) ──────────
}
```

- **`componentModel = "spring"`**: Inject `private final DTOMapper dtoMapper;` via constructor injection (`@RequiredArgsConstructor`). Never call `Mappers.getMapper(DTOMapper.class)`.
- **`unmappedTargetPolicy = ReportingPolicy.ERROR`**: Every target field must be mapped automatically, mapped with `@Mapping`, or explicitly ignored with `@Mapping(target = "...", ignore = true)`. Silent field drops fail compilation.

### Pattern A — Standard 1:1 & Field Rename / Path Flattening

```java
// Same-name fields + nested child DTOs map automatically
CarModelAnnotation.DTO toDTO(CarModelAnnotation annotation);

// Rename field
@Mapping(target = "avatar", source = "selectedAvatar")
CarModel.DTO toDTO(CarModel carModel);

// Flatten parent / deep relation IDs
@Mapping(target = "scheduledCarId", source = "scheduledCar.id")
@Mapping(target = "carModelId", source = "scheduledCar.bookingSchedule.carModel.id")
BookingTimeslotOption.DTO toDTO(BookingTimeslotOption option);
```

> Flattening nested paths (`source = "customerDetail.registeredUserDetail"`) is
> also how you preserve an existing flat DTO contract after refactoring an
> entity's table/relation hierarchy.

### Pattern B — Multiple Projections & Lazy-Load-Free Variants

Define separate methods returning different nested DTOs — or even the same DTO
with heavy/lazy associations explicitly ignored for lightweight queries (dashboards, event logs):

```java
@Mapping(target = "availableForBooking",
         expression = "java(carModel.getBookingSchedule() != null ? carModel.getBookingSchedule().getAvailableForBooking() : null)")
CarModel.FrontendListDTO toFrontendListDTO(CarModel carModel);

/**
 * Lightweight card for dashboards / event logs.
 * Ignores lazy associations so mapping never triggers extra SQL queries.
 */
@Mapping(target = "availableForBooking", ignore = true)
@Mapping(target = "annotations", ignore = true)
CarModel.FrontendListDTO toEventLogCarModelDTO(CarModel carModel);
```

### Pattern C — Breaking Bidirectional Cycles (`@Named` + Nested `ignore = true`)

When `Parent` holds `Set<Child>` and `Child.DTO` also exposes `Parent.DTO`:

1. Define a `@Named` cycle-safe mapper for the parent that ignores its child collections.
2. Reference it with `qualifiedByName` from the child mapper.
3. For 1:1 `Parent ↔ Child` cycles, ignore the back-pointer on the child path.

```java
@Named("toNestedScheduledCar")
@Mapping(target = "scheduleLinks", ignore = true)
@Mapping(target = "availableTimeslotOptions", ignore = true)
@Mapping(target = "selectedTimeslotOptions", ignore = true)
BookingScheduledCar.DTO toNestedScheduledCar(BookingScheduledCar scheduledCar);

@Mapping(target = "bookingScheduledCar", source = "scheduledCar", qualifiedByName = "toNestedScheduledCar")
@Mapping(target = "registeredUserDetail", source = "bookingRegisteredUserLink")
@Mapping(target = "registeredUserDetail.bookingScheduleLink", ignore = true)
BookingScheduleLink.DTO toDTO(BookingScheduleLink link);

// IMPORTANT: Nested path mappings do NOT inherit annotations from toDTO(BookingScheduleLink).
// Restate parent-link mappings explicitly when mapping child → parent.
@Mapping(target = "bookingScheduleLink.registeredUserDetail", ignore = true)
@Mapping(target = "bookingScheduleLink.bookingScheduledCar", source = "bookingScheduleLink.scheduledCar", qualifiedByName = "toNestedScheduledCar")
BookingScheduleRegisteredUserLink.DTO toDTO(BookingScheduleRegisteredUserLink child);
```

### Pattern D — Caller-Enriched Fields (`ignore = true` + Handler Sets Value)

When a DTO field depends on request context (e.g., current user's read status or
a batch query result), ignore it in `DTOMapper` and populate it in the handler:

```java
// DTOMapper.java
@Mapping(target = "isRead", ignore = true)
Notification.DTO toDTO(Notification notification);
```

```java
// QueryHandler / Service
var dto = dtoMapper.toDTO(notification);
dto.setIsRead(readNotificationIds.contains(notification.getId()));
```

### Pattern E — `@AfterMapping` for Derived / Conditional / Sorted Fields

Use `default void` `@AfterMapping` methods when mapping needs null-safe
defaulting, filtering/sorting nested collections, or assembling composed
response DTOs:

```java
@Mapping(target = "carModel", ignore = true)
@Mapping(target = "advertisements", ignore = true)
PublicSellingOfferDTO toPublicOfferDTO(SellingOffer offer);

@AfterMapping
default void attachPublicOfferDetails(SellingOffer offer, @MappingTarget PublicSellingOfferDTO dto) {
    var carModel = offer.getSellingSalesItem() != null
            && offer.getSellingSalesItem().getSellingCar() != null
            ? offer.getSellingSalesItem().getSellingCar().getCarModel()
            : null;
    if (carModel != null) {
        dto.setCarModel(toFrontendListDTO(carModel));
    }
}
```

> **Watch out for `@AfterMapping` scope:** MapStruct invokes an `@AfterMapping`
> method on **every** mapping method whose source and target types are
> assignable. If you have both `toFrontendListDTO(CarModel)` and a lazy-free
> `toEventLogCarModelDTO(CarModel)` returning `CarModel.FrontendListDTO`, any
> `@AfterMapping(CarModel, @MappingTarget CarModel.FrontendListDTO)` runs for
> **both**. Only access eagerly loaded / safe fields in shared `@AfterMapping`
> hooks, or give the lean projection its own DTO type.

### Pattern F — Order-Preserving Collection Helpers

When a `Set` must preserve insertion order:

```java
default Set<CarModelAnnotation.DTO> toAnnotationDTOSet(Set<CarModelAnnotation> items) {
    if (items == null) return new LinkedHashSet<>();
    return items.stream()
            .map(this::toDTO)
            .collect(Collectors.toCollection(LinkedHashSet::new));
}
```

### Pattern G — In-Place Entity Update (`request DTO → @MappingTarget Entity`)

Keep write mutations explicit and safe:

```java
@Mapping(target = "id", ignore = true)
@Mapping(target = "userId", ignore = true)
@Mapping(target = "version", ignore = true)
@Mapping(target = "parent", ignore = true)
@Mapping(target = "children", ignore = true)
@Mapping(target = "availableForBooking", nullValuePropertyMappingStrategy = NullValuePropertyMappingStrategy.IGNORE)
void updateScheduledCar(UpdateScheduledCarDTO dto, @MappingTarget BookingScheduledCar scheduledCar);
```

- Because `unmappedTargetPolicy = ReportingPolicy.ERROR` is active, **every**
  JPA relation, audit column (`userId`, `version`), primary key (`id`), and
  server-computed field must be explicitly `ignore = true`.
- Add `nullValuePropertyMappingStrategy = NullValuePropertyMappingStrategy.IGNORE`
  on optional patch fields so a `null` in the request DTO does not clobber the
  persisted value.
- **Handler usage (before/after snapshot pattern):**

```java
var entity = repository.findById(updateDTO.getId())
        .orElseThrow(() -> new EntityNotFoundException("Not found: " + updateDTO.getId()));
var previousDTO = dtoMapper.toDTO(entity);

dtoMapper.updateEntity(updateDTO, entity);
// Handle relation IDs manually if present in updateDTO (e.g. findAllById → setRelations)

var saved = repository.save(entity);
var currentDTO = dtoMapper.toDTO(saved);

eventQueue.add(EntityUpdatedEvent.builder()
        .previous(previousDTO)
        .current(currentDTO)
        .build());
return currentDTO;
```

---

## Anti-Patterns

| Don't | Do instead |
|---|---|
| Put `@Data` on a JPA `@Entity` | `@Getter` + `@Setter` + `@EqualsAndHashCode(onlyExplicitlyIncluded = true)` on the entity; `@Data` only on nested `static class DTO` |
| Omit `unmappedTargetPolicy = ReportingPolicy.ERROR` | Always set `ReportingPolicy.ERROR` so forgotten fields fail compilation |
| Call `Mappers.getMapper(DTOMapper.class)` | Set `componentModel = "spring"` and constructor-inject `DTOMapper` |
| Hand-write `entity.toDTO()` / manual setter loops in handlers | Delegate to `dtoMapper.toDTO(entity)` |
| Nest HTTP `@RequestBody` DTOs inside `@Entity` | Put request bodies in `common.dto.request.*` |
| Map bidirectional parent ↔ child without breaking the cycle | Flatten parent to `parentId`, or use `@Named` + `qualifiedByName` + nested `ignore = true` |
| Assume nested path mappings inherit `toDTO(Parent)` annotations | Restate parent-level `@Mapping` / `ignore = true` on nested paths (`parent.child`) |
| Trigger lazy collections in dashboard/event-log mappings | Add a dedicated method with `@Mapping(target = "lazyField", ignore = true)` |
| Put `mapstruct-processor` before `lombok` in `pom.xml` | Always list `lombok` before `mapstruct-processor` in `annotationProcessorPaths` |

## Verify

1. Run `mvn clean compile` and confirm zero MapStruct unmapped-target errors.
2. Inspect `target/generated-sources/annotations/{{basePackagePath}}/common/jpa/DTOMapperImpl.java`:
   - Confirm `@Component` is generated on `DTOMapperImpl`.
   - Confirm every expected field is mapped (no `null` gaps from missing Lombok getters/setters).
   - Confirm cycle-breaking methods do not call back into the cyclic collection.
   - Confirm `@MappingTarget` update methods do not touch `id`, `version`, or JPA relations.
3. Run a test that maps a persisted entity (and an in-place update) and asserts all expected DTO fields are populated.
