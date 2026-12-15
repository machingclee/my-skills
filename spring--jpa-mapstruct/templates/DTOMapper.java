package {{basePackage}}.common.jpa;

import {{basePackage}}.common.dto.request.Update{{Entity}}DTO;
import {{basePackage}}.common.jpa.entity.{{ChildEntity}};
import {{basePackage}}.common.jpa.entity.{{Entity}};
import org.mapstruct.AfterMapping;
import org.mapstruct.Mapper;
import org.mapstruct.Mapping;
import org.mapstruct.MappingTarget;
import org.mapstruct.Named;
import org.mapstruct.NullValuePropertyMappingStrategy;
import org.mapstruct.ReportingPolicy;

import java.util.LinkedHashSet;
import java.util.Set;
import java.util.stream.Collectors;

@Mapper(componentModel = "spring", unmappedTargetPolicy = ReportingPolicy.ERROR)
public interface DTOMapper {

    // ── entity → DTO ────────────────────────────────────

    {{Entity}}.DTO toDTO({{Entity}} entity);

    {{Entity}}.FrontendListDTO toFrontendListDTO({{Entity}} entity);

    {{Entity}}.FrontendSingleDTO toFrontendSingleDTO({{Entity}} entity);

    /** Flatten parent back-reference to scalar ID to avoid bidirectional cycles. */
    @Mapping(target = "{{entity}}Id", source = "{{entity}}.id")
    {{ChildEntity}}.DTO toDTO({{ChildEntity}} child);

    /** Cycle-safe nested projection (drops child collections). */
    @Named("toNested{{Entity}}")
    @Mapping(target = "children", ignore = true)
    {{Entity}}.DTO toNested{{Entity}}({{Entity}} entity);

    /** Example order-preserving collection helper. */
    default Set<{{ChildEntity}}.DTO> to{{ChildEntity}}DTOSet(Set<{{ChildEntity}}> children) {
        if (children == null) return new LinkedHashSet<>();
        return children.stream()
                .map(this::toDTO)
                .collect(Collectors.toCollection(LinkedHashSet::new));
    }

    /** Optional post-mapping hook for derived or defaulted fields. */
    @AfterMapping
    default void applyDefaults({{Entity}} source, @MappingTarget {{Entity}}.DTO dto) {
        if (dto.getDescription() == null) {
            dto.setDescription("");
        }
    }

    // ── request DTO → entity (in-place update) ──────────

    @Mapping(target = "id", ignore = true)
    @Mapping(target = "userId", ignore = true)
    @Mapping(target = "createdAt", ignore = true)
    @Mapping(target = "children", ignore = true)
    @Mapping(target = "isPublished", nullValuePropertyMappingStrategy = NullValuePropertyMappingStrategy.IGNORE)
    void update{{Entity}}(Update{{Entity}}DTO dto, @MappingTarget {{Entity}} entity);
}
