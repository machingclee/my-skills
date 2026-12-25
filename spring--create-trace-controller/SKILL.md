---
name: spring--create-trace-controller
description: >-
  Add a TraceController to a Spring Boot project that exposes GET /traces
  redirecting to an observability traces UI (e.g. AWS CloudWatch Transaction
  Search, Jaeger, Tempo, Zipkin, Datadog) and embeds a direct clickable link
  in both the Swagger UI @Tag description and @Operation description so users
  can open the trace UI in a new tab. Always asks the user for the trace UI
  endpoint URL if not provided. Use when adding a /traces redirect endpoint,
  scaffolding TraceController, or linking a trace UI from Swagger UI in a
  Spring Boot app.
---

# Spring Boot TraceController Scaffold

Adds a `TraceController` exposing `GET /traces` that redirects to an external
traces UI and includes a direct clickable `<a target="_blank" rel="noopener noreferrer">`
link in both the OpenAPI `@Tag` (section header) and `@Operation` descriptions
in Swagger UI.

## Mandatory Trigger

Invoke this skill when the user asks to:

- Create/add a `TraceController` or `/traces` redirect endpoint in a Spring Boot project.
- Link an AWS CloudWatch Transaction Search, Jaeger, Tempo, or other trace UI directly from Swagger UI.

## Inputs (ask the user before generating)

**Always ask the user to provide `tracesUiUrl` if they have not already given it.** Do not invent or guess a CloudWatch / Jaeger / Tempo URL.

| Input | Meaning | Example / default |
|---|---|---|
| `tracesUiUrl` | **Required.** Full URL of the UI that displays traces | `https://<region>.console.aws.amazon.com/cloudwatch/home?...` |
| `basePackage` | Project base package (infer from `src/main/java/`) | `com.example.service` |
| `routePath` | HTTP GET path for the redirect | `/traces` |
| `linkLabel` | Text shown for the clickable link in Swagger UI | `Open Traces in a new tab` |
| `description` | Optional short context sentence for `@Tag` / `@Operation` | `Redirects to the traces UI.` |

## What It Produces

```
src/main/java/{{basePackage}}/controller/
  TraceController.java   ← templates/TraceController.java
```

## How To Use

1. **Collect `tracesUiUrl`.** If the user did not supply the trace UI endpoint URL in their prompt, stop and ask for it before creating the file.
2. **Infer `basePackage`** from existing controllers in the project (e.g. under `src/main/java/**/controller/`).
3. **Copy `templates/TraceController.java`** into `src/main/java/{{basePackage}}/controller/TraceController.java`, replacing:
   - `{{basePackage}}`
   - `{{tracesUiUrl}}`
   - `{{routePath}}` (default `/traces`)
   - `{{linkLabel}}` (default `Open Traces in a new tab`)
   - `{{description}}` (default `Redirects to the traces UI.`)
4. **Verify compilation** (e.g. `mvn -q -DskipTests compile` or `./gradlew compileJava`).
5. **Check auth interceptors (optional note):** If the project gates documentation or admin routes with `BasicAuthInterceptor` or Spring Security, mention whether `{{routePath}}` is currently public or protected, and ask if the user wants it changed.

## Notes

- Keep `TRACES_UI_URL` as a `static final String` constant (not `private` if referenced inside class-level `@Tag(...)` annotation, because Java requires compile-time constant expressions in annotations and referencing a `private` field from the class annotation works in some compilers but package-private `static final String` is cleanly portable).
- Escape any `"` inside `tracesUiUrl` if present so the Java string literal stays valid.
- Always include `target="_blank" rel="noopener noreferrer"` on the anchor tag so clicking from Swagger UI opens the traces UI in a new tab.
