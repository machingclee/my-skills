package {{basePackage}}.common.dto.request;

import lombok.Data;

@Data
public class Update{{Entity}}DTO {
    private Integer id;
    private String name;
    private String description;
    private Boolean isPublished;
}
