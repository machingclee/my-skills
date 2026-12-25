package {{basePackage}}.controller;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.view.RedirectView;

/**
 * Trace controller that redirects to the configured traces UI.
 */
@Tag(
        name = "Traces",
        description = "{{description}} <a href=\"" + TraceController.TRACES_UI_URL + "\" target=\"_blank\" rel=\"noopener noreferrer\">{{linkLabel}}</a>"
)
@RestController
public class TraceController {

    static final String TRACES_UI_URL = "{{tracesUiUrl}}";

    @Operation(
            summary = "Redirect to traces UI",
            description = "{{description}} <a href=\"" + TRACES_UI_URL + "\" target=\"_blank\" rel=\"noopener noreferrer\">{{linkLabel}}</a>"
    )
    @GetMapping("{{routePath}}")
    public RedirectView redirectToTraces() {
        return new RedirectView(TRACES_UI_URL);
    }
}
