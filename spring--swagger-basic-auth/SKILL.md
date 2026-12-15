---
name: spring--swagger-basic-auth
description: >-
  Add Swagger UI + Scalar UI + OpenAPI 3 docs (springdoc-openapi v3) and
  lightweight HTTP Basic Auth route protection (no Spring Security) to a Spring
  Boot project: the springdoc-openapi-starter-webmvc-ui dependency, springdoc
  and app.basic-auth YAML config, BasicAuthInterceptor (401 + WWW-Authenticate
  for browser native login dialog, OPTIONS passthrough), an /api redirect
  controller to /swagger-ui/index.html, and WebMvcConfigurer interceptor wiring
  for Swagger/OpenAPI/Scalar and custom protected paths. Use when adding Swagger
  or Scalar API docs to Spring Boot, protecting Swagger or /docs routes with
  HTTP Basic Auth without Spring Security, or wiring BasicAuthInterceptor in
  WebConfig.
---

# Spring Boot Swagger + HTTP Basic Auth Scaffold

Adds **springdoc-openapi** (Swagger UI, Scalar UI, and `/v3/api-docs`) plus a
**lightweight HTTP Basic Authentication `HandlerInterceptor`** — no Spring
Security dependency required. Unauthenticated requests to protected routes
receive `401 Unauthorized` with `WWW-Authenticate: Basic realm="..."`, which
triggers the browser's native login dialog.

## Mandatory Trigger

Invoke this skill **before writing Swagger or Basic Auth code** when the user
asks to:

- "add Swagger" / "add springdoc" / "add OpenAPI docs" to a Spring Boot app.
- "protect Swagger" / "put Basic Auth in front of Swagger or `/docs`" without
  Spring Security.
- "add `BasicAuthInterceptor`" / "redirect `/api` to Swagger UI".
- Scaffold the `comment-system` Swagger + protected-routes pattern in another
  Spring Boot project.

## Inputs (collect before generating)

Ask or infer from the project (`pom.xml`, `application.yml`, existing
`WebConfig`). Do **not** hardcode real passwords in committed config.

| Input | Meaning | Example / default |
|---|---|---|
| `basePackage` | project base package | `com.example.service` |
| `appName` | Basic Auth realm name (`Basic realm="..."`) | `spring.application.name` or artifactId |
| `springBootMajor` | Spring Boot major version (`4` vs `3`) | `4` → `springdoc` `3.0.3`; `3` → `2.8.x` |
| `protectedPaths` | Ant path patterns gated by `BasicAuthInterceptor` | `/api/**`, `/swagger-ui/**`, `/swagger-ui.html`, `/v3/api-docs/**`, `/scalar/**` (add `/docs/**` if using `domain-util`) |
| `excludedPaths` | optional public paths under a protected prefix | e.g. `/api/auth/**` (none if unused) |
| `includeApiRedirect` | add `GET /api` → `/swagger-ui/index.html` controller | `true` (skip if `/api` is already mapped) |

## What It Produces

Place each template under the project's source root, replacing `{{basePackage}}`
and `{{appName}}`:

```
src/main/java/{{basePackage}}/
  common/auth/interceptor/
    BasicAuthInterceptor.java   ← templates/BasicAuthInterceptor.java
  common/config/
    WebConfig.java              ← merge or copy templates/WebConfig.java
  controller/
    ApiController.java          ← templates/ApiController.java (optional)
src/main/resources/application.yml   ← merge templates/application.snippet.yml
pom.xml                              ← merge templates/pom.snippet.xml
```

**Merge, do not overwrite.** If `WebConfig` (or another `WebMvcConfigurer`)
already exists, inject `BasicAuthInterceptor` and add its registration inside
the existing `addInterceptors(InterceptorRegistry)` method instead of creating
a second config class.

## How To Use

1. **Merge the pom snippet (`templates/pom.snippet.xml`).**
   - Spring Boot **4**: `org.springdoc:springdoc-openapi-starter-webmvc-ui:3.0.3`
     (ships Scalar UI at `/scalar`, Swagger UI at `/swagger-ui/index.html`, and
     OpenAPI 3 JSON at `/v3/api-docs`; also provides
     `io.swagger.v3.oas.annotations` for `@Tag`, `@Operation`, `@Parameter`, and
     `domain-util`'s `/docs` scanner).
   - Spring Boot **3**: use `org.springdoc:springdoc-openapi-starter-webmvc-ui`
     `2.8.x` instead (v3 targets Spring Boot 4 / Framework 7).

2. **Merge the YAML snippet (`templates/application.snippet.yml`).**
   - Adds `app.basic-auth.username` and `app.basic-auth.password` bound to
     `${APP_BASIC_AUTH_USERNAME}` and `${APP_BASIC_AUTH_PASSWORD}`.
   - Adds `springdoc.api-docs.path` (`/v3/api-docs`) and
     `springdoc.swagger-ui.path` (`/swagger-ui.html`, `enabled: true`).
   - For local dev, supply credentials via env vars or a git-ignored
     `application-local.yml`. **Never** commit real passwords in `application.yml`
     or in templates.

3. **Copy `templates/BasicAuthInterceptor.java`.**
   - Replace `{{basePackage}}` and `{{appName}}`.
   - Reads `app.basic-auth.username` / `app.basic-auth.password` via `@Value`,
     pre-encodes `Base64(username:password)` once in the constructor, and uses
     constant-time `MessageDigest.isEqual` on each request.
   - Lets `OPTIONS` requests pass through untouched so browser CORS preflights
     succeed.
   - On missing/invalid `Authorization: Basic ...` header, writes:
     - `WWW-Authenticate: Basic realm="{{appName}}"`
     - HTTP `401`
     - `Content-Type: application/json`
     - `{"success":false,"errorMessage":"authentication required"}` (adjust JSON
       shape only if the project uses a different error envelope).

4. **Wire `BasicAuthInterceptor` in `WebConfig` (`templates/WebConfig.java`).**
   - Register the interceptor with `.addPathPatterns(...)` covering **all**
     documentation routes you want protected:
     ```java
     registry.addInterceptor(basicAuthInterceptor)
             .addPathPatterns(
                     "/api/**",
                     "/swagger-ui/**",
                     "/swagger-ui.html",
                     "/v3/api-docs/**",
                     "/scalar/**"
             );
     ```
   - Add `"/docs/**"` if the project uses `com.machingclee:domain-util`'s
     command-flow visualization UI.
   - **Watch out for public `/api/**` routes:** if public endpoints live under
     `/api/**` (e.g., `/api/auth/google`, `/api/ping`), either add
     `.excludePathPatterns("/api/auth/**")` or narrow `.addPathPatterns(...)`
     to `"/api"`, `"/swagger-ui/**"`, `"/swagger-ui.html"`, `"/v3/api-docs/**"`,
     `"/scalar/**"`.
   - **Why include `/swagger-ui/**` and `/v3/api-docs/**`?** Protecting only
     `/api/**` gates the `/api` redirect but leaves direct requests to
     `/swagger-ui/index.html`, `/v3/api-docs`, and `/scalar` open.

5. **Copy `templates/ApiController.java` (optional).**
   - Provides a clean `GET /api` entry point that redirects to
     `/swagger-ui/index.html`. Skip if `/api` is already used by another
     controller.

6. **Annotate controllers with OpenAPI metadata.**
   - Class level: `@Tag(name = "...", description = "...")`
   - Method level: `@Operation(summary = "...", description = "...")`
   - Query/path params: `@Parameter(description = "...")`

## Notes

- **No Spring Security needed.** Because protection is a Spring MVC
  `HandlerInterceptor`, it adds zero Spring Security filter-chain overhead
  (useful for AWS Lambda / SnapStart cold starts) and does not interfere with
  other custom auth interceptors (e.g. `@RequireGoogleAuth` or `@AccessToken`).
- **Interceptor ordering.** Register domain/JWT auth interceptors and
  `BasicAuthInterceptor` explicitly so their path patterns do not collide.
- **Spring Boot 4 + Lambda SnapStart.** If the app uses
  `aws-serverless-java-container-springboot4` together with `domain-util`,
  exclude `tools.jackson.module:jackson-module-afterburner` on the container
  dependency so OpenAPI / `/docs` serialization does not hit package-private
  classloader errors.
- **Env var overrides on Lambda / containers.** Spring relaxed binding maps
  `APP_BASIC_AUTH_USERNAME` / `APP_BASIC_AUTH_PASSWORD` cleanly when referenced
  as `${APP_BASIC_AUTH_USERNAME}` / `${APP_BASIC_AUTH_PASSWORD}` in YAML.

## Verify

1. Start the app with `APP_BASIC_AUTH_USERNAME` and `APP_BASIC_AUTH_PASSWORD`
   set (e.g. `mvn spring-boot:run`).
2. Unauthenticated request returns `401` with `WWW-Authenticate: Basic`:
   ```bash
   curl -i http://localhost:8080/v3/api-docs
   curl -i http://localhost:8080/swagger-ui/index.html
   curl -i http://localhost:8080/api
   ```
3. Authenticated request succeeds (`200` for `/v3/api-docs` and
   `/swagger-ui/index.html`, `302` redirect for `/api`):
   ```bash
   curl -i -u "$APP_BASIC_AUTH_USERNAME:$APP_BASIC_AUTH_PASSWORD" http://localhost:8080/v3/api-docs
   curl -i -L -u "$APP_BASIC_AUTH_USERNAME:$APP_BASIC_AUTH_PASSWORD" http://localhost:8080/api
   ```
4. Opening `http://localhost:8080/api` in a browser pops up the native Basic
   Auth login dialog and lands on Swagger UI after login.
5. `OPTIONS` preflight to a protected path returns `200`/`204` (not `401`).

## Dependencies

| Artifact | Why |
|---|---|
| `org.springdoc:springdoc-openapi-starter-webmvc-ui` `3.0.3` | OpenAPI 3 spec, Swagger UI, Scalar UI, and `io.swagger.v3.oas.annotations` (Spring Boot 4) |
| `org.springframework.boot:spring-boot-starter-web` | `HandlerInterceptor`, `WebMvcConfigurer`, `RedirectView` |
| Lombok (optional) | `@RequiredArgsConstructor` on `WebConfig` |
