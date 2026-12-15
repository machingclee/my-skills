package {{basePackage}}.common.config;

import {{basePackage}}.common.auth.interceptor.BasicAuthInterceptor;
import lombok.RequiredArgsConstructor;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

@Configuration(proxyBeanMethods = false)
@RequiredArgsConstructor
public class WebConfig implements WebMvcConfigurer {

    private final BasicAuthInterceptor basicAuthInterceptor;

    @Override
    public void addInterceptors(InterceptorRegistry registry) {
        // HTTP Basic Auth for Swagger UI, Scalar UI, OpenAPI spec, and /api redirect.
        // Add "/docs/**" when using domain-util's command-flow docs UI.
        // Add .excludePathPatterns("/api/auth/**") if public endpoints live under /api/**.
        registry.addInterceptor(basicAuthInterceptor)
                .addPathPatterns(
                        "/api/**",
                        "/swagger-ui/**",
                        "/swagger-ui.html",
                        "/v3/api-docs/**",
                        "/scalar/**"
                );
    }
}
