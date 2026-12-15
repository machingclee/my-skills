package {{basePackage}}.common.jpa.entity;

import jakarta.persistence.*;
import lombok.AccessLevel;
import lombok.Data;
import lombok.EqualsAndHashCode;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;
import org.hibernate.annotations.DynamicInsert;
import org.hibernate.annotations.DynamicUpdate;
import org.hibernate.annotations.Generated;
import org.hibernate.generator.EventType;

import java.util.LinkedHashSet;
import java.util.Set;

@Getter
@Setter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
@Entity
@DynamicInsert
@DynamicUpdate
@Table(name = "{{tableName}}")
@EqualsAndHashCode(onlyExplicitlyIncluded = true)
public class {{Entity}} {

    // region all columns
    @Setter(AccessLevel.NONE)
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    @EqualsAndHashCode.Include
    private Integer id;

    @Column(name = "name")
    private String name;

    @Column(name = "description")
    private String description;

    @Column(name = "is_published")
    private Boolean isPublished;

    @Column(name = "user_id")
    private String userId;

    @Setter(AccessLevel.NONE)
    @Generated(event = EventType.INSERT)
    @Column(name = "created_at")
    private Long createdAt;
    // endregion

    // region relations
    @OneToMany(mappedBy = "{{entity}}", cascade = CascadeType.ALL, orphanRemoval = true)
    private Set<{{ChildEntity}}> children = new LinkedHashSet<>();
    // endregion

    // region DTOs
    /** Canonical domain / command / event payload DTO. */
    @Data
    public static class DTO {
        private Integer id;
        private String name;
        private String description;
        private Boolean isPublished;
        private Long createdAt;
        private Set<{{ChildEntity}}.DTO> children;
    }

    /** Lean projection for list / table / card screens. */
    @Data
    public static class FrontendListDTO {
        private Integer id;
        private String name;
        private Boolean isPublished;
        private Long createdAt;
    }

    /** Rich projection for single-item detail screens. */
    @Data
    public static class FrontendSingleDTO {
        private Integer id;
        private String name;
        private String description;
        private Boolean isPublished;
        private Long createdAt;
        private Set<{{ChildEntity}}.DTO> children;
    }
    // endregion
}
