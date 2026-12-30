---
name: spring--apply-opentelemetry
description: >-
  Add platform-neutral OpenTelemetry tracing to a Spring Boot 4 project (local dev,
  EC2, and AWS Lambda) using the fallbackable OTLP configuration — no AWS Lambda
  OTel agent layer. Uses two ON/OFF switches (`CUSTOM_OTLP_EXPORT_ENABLED` and
  `AWS_OTLP_EXPORT_ENABLED`), a `FallbackSpanExporter` (custom OTLP/HTTP such as
  Jaeger/Tempo/OTel Collector as primary, falling back to SigV4-signed AWS X-Ray
  OTLP `https://xray.<region>.amazonaws.com/v1/traces` on error or timeout), a
  Lambda pre-freeze `forceFlush()` hook, SnapStart-safe HikariCP defaults,
  `@Observed` annotations, `@HttpExchange` + `@ImportHttpServices` propagation,
  `ContextExecutorService` virtual-thread propagation, local Jaeger docker-compose,
  and an AWS CDK `OtelTracingStack`. Use when the user says "add opentelemetry to a
  spring project", "add observation", "trace this method", "wire @Observed",
  "set up OTel on Spring Boot / Lambda / EC2", or mentions FallbackSpanExporter /
  AwsSigV4OtlpSpanExporter / CUSTOM_OTLP_EXPORT_ENABLED / AWS_OTLP_EXPORT_ENABLED.
---

# Spring Boot 4 OpenTelemetry Skill (Fallbackable OTLP — Local, EC2 & Lambda)

Platform-neutral OpenTelemetry tracing for Spring Boot 4 using Spring Boot's own `OpenTelemetrySdk` and a custom `FallbackSpanExporter`. Works identically across **local dev, EC2, and AWS Lambda** with **no AWS OpenTelemetry Lambda layer**.

Two operating modes — pick the mode that matches the user's request:

- **Mode A ("add opentelemetry to a spring project")**: wire Maven dependencies, YAML config, Java fallback exporter classes, local Jaeger `docker-compose.yml`, `@HttpExchange` client propagation, EC2/Lambda runtime setup (`forceFlush()` on Lambda), and CDK IAM/LogGroup stack.
- **Mode B ("add observation" / "trace this method")**: inspect the class/method the user is working on, add `@Observed` (or manual `Observation` when dynamic / same-class), enforce the Spring AOP proxy rule, and ensure `spring-boot-starter-aspectj` + `management.observations.annotations.enabled: true` are active.

## Files in This Skill

- `templates/AwsSigV4OtlpSpanExporter.java` — OTLP/HTTP protobuf exporter signed with AWS SDK v2 `Aws4Signer`
- `templates/FallbackSpanExporter.java` — primary OTLP/HTTP with 2s timeout → fallback to AWS SigV4 OTLP
- `templates/OtelFallbackConfig.java` — platform-neutral `@Configuration` implementing the two-switch matrix
- `templates/otel-tracing-stack.ts` — AWS CDK stack attaching `xray:*` and `logs:*` (`aws/spans:*`) IAM policy
- `templates/docker-compose.yml` — local Jaeger v2 (`16686` UI, `4318` OTLP/HTTP)
- `references/cloudwatch-query.md` — CloudWatch Transaction Search Logs Insights QL query & operator IAM policies

## Two-Switch Model

| `CUSTOM_OTLP_EXPORT_ENABLED` | `AWS_OTLP_EXPORT_ENABLED` | Result |
| --- | --- | --- |
| `false` | `false` | Export off (no `SpanExporter` bean registered, no `Connection refused`) |
| `true` | `false` | Primary OTLP/HTTP only (`CUSTOM_OTEL_TRACES_ENDPOINT`, default `http://localhost:4318/v1/traces`) |
| `false` | `true` | AWS `SigV4` OTLP only (`https://xray.<region>.amazonaws.com/v1/traces`) |
| `true` | `true` | Primary OTLP/HTTP first (2s timeout) → fallback to AWS `SigV4` OTLP on error or timeout |

Key design rules:
- Fallback belongs in `SpanExporter`, not `@Observed` (`@Observed` only records spans in memory; `BatchSpanProcessor` exports asynchronously).
- Keep `management.tracing.export.enabled: true` and `management.tracing.export.otlp.enabled: false` so `OtelFallbackConfig` is the sole owner of span export (no duplicate auto-created `localhost:4318` exporter).
- Keep `management.otlp.metrics.export.enabled` disabled by default (`${CUSTOM_OTEL_METRICS_EXPORT_ENABLED:false}`), since Jaeger and X-Ray `/v1/traces` are traces-only. Flip it to `true` only when pushing JVM/app metrics to an OTel Collector backed by a metrics store (e.g. Prometheus).

---

## Mode A: Add OpenTelemetry to a Spring Boot 4 Project

### 1. Maven Dependencies (`pom.xml`)

Add the official Spring Boot 4 OpenTelemetry starter, explicit OTLP exporter artifacts, and AspectJ (for `@Observed`). Do **not** add the community `opentelemetry-spring-boot-starter` alongside it (causes duplicate spans).

`spring-boot-starter-opentelemetry` brings in `opentelemetry-exporter-otlp` and `opentelemetry-exporter-otlp-common` at `runtime` scope only — declare both explicitly (versions managed by Spring Boot parent). No `spring-boot-starter-actuator` or `micrometer-registry-prometheus` is required.

```xml
<dependency>
    <groupId>org.springframework.boot</groupId>
    <artifactId>spring-boot-starter-opentelemetry</artifactId>
</dependency>
<dependency>
    <groupId>io.opentelemetry</groupId>
    <artifactId>opentelemetry-exporter-otlp</artifactId>
</dependency>
<dependency>
    <groupId>io.opentelemetry</groupId>
    <artifactId>opentelemetry-exporter-otlp-common</artifactId>
</dependency>
<dependency>
    <groupId>org.springframework.boot</groupId>
    <artifactId>spring-boot-starter-aspectj</artifactId>
</dependency>
```

Ensure `software.amazon.awssdk:sdk-core` (v2) is present for `Aws4Signer`, `DefaultCredentialsProvider`, and `Region`.

If the service calls another backend over HTTP, also add:

```xml
<dependency>
    <groupId>org.springframework.boot</groupId>
    <artifactId>spring-boot-starter-restclient</artifactId>
</dependency>
```

> Note: `spring-boot-starter-opentelemetry` already pulls in `micrometer-tracing-bridge-otel`, `micrometer-registry-otlp`, and `io.micrometer:context-propagation` (`ContextExecutorService`). On thin Lambda JARs (`src/assembly/lambda.xml`), do **not** exclude `opentelemetry-*` or `micrometer-*`.

### 2. Application YAML (`application.yml` / `application-{local,dev,prod}.yml`)

```yaml
spring:
  application:
    name: <service-name>
  threads:
    virtual:
      enabled: true
  main:
    # Eagerly initialize beans during SnapStart snapshot instead of first live request.
    lazy-initialization: false
  datasource:
    hikari:
      # SnapStart-safe (minimum-idle: 0 opens no sockets during snapshot),
      # while keeping warm connections alive for 3 minutes.
      maximum-pool-size: 5
      minimum-idle: 0
      idle-timeout: 180000
      max-lifetime: 300000
      connection-timeout: 10000

management:
  observations:
    annotations:
      # Enables Spring Boot's AOP support for @Observed. Without this, @Observed creates no spans.
      enabled: true
  opentelemetry:
    tracing:
      export:
        otlp:
          # MUST include /v1/traces — bare http://localhost:4318 silently drops spans.
          endpoint: ${CUSTOM_OTEL_TRACES_ENDPOINT:http://localhost:4318/v1/traces}
  otlp:
    metrics:
      export:
        # Disabled by default: both Jaeger and X-Ray /v1/traces are traces-only.
        # Enable only when exporting to an OTel Collector with a metrics backend (e.g. Prometheus).
        enabled: ${CUSTOM_OTEL_METRICS_EXPORT_ENABLED:false}
        # MUST include /v1/metrics when enabled.
        url: ${CUSTOM_OTEL_METRICS_ENDPOINT:http://localhost:4318/v1/metrics}
        step: 30s
  metrics:
    tags:
      application: ${spring.application.name}
  tracing:
    export:
      # Keep pipeline active so Spring picks up OtelFallbackConfig's SpanExporter bean.
      enabled: true
      otlp:
        # Disable auto-created localhost:4318 exporter to avoid duplicates.
        enabled: false
    sampling:
      # Keep 1.0 so head-based sampling never drops error traces; downsample in a central Collector if needed.
      probability: ${OTEL_SAMPLING_PROBABILITY:1.0}

app:
  otel:
    custom-otlp-export-enabled: ${CUSTOM_OTLP_EXPORT_ENABLED:false}
    # Optional: attaches Authorization: Bearer <token> header to custom OTLP/HTTP trace exports
    # (e.g. when fronting a public EC2 OTel Collector with Caddy + Bearer auth for non-VPC Lambdas).
    custom-otlp-auth-token: ${CUSTOM_OTEL_AUTH_TOKEN:}
    aws-export-enabled: ${AWS_OTLP_EXPORT_ENABLED:false}
```

Additional YAML rules:
- Ensure `application-{dev,prod}.yml` do **not** override HikariCP pool settings with `minimum-idle: 1` or `2`.
- **Spring Boot `4.0.x` vs `4.1+`**: standard `OTEL_*` env-var auto-mapping starts in Boot `4.1+`. On Boot `4.0.x`, always bind `management.opentelemetry.tracing.export.otlp.endpoint` explicitly and override `spring.application.name` per profile so `dev` and `prod` are separated in CloudWatch APM / Transaction Search and match `references/cloudwatch-query.md`:
  ```yaml
  # application-dev.yml
  spring:
    application:
      name: <service-name>-dev

  # application-prod.yml
  spring:
    application:
      name: <service-name>-prod
  ```
- **Head-based vs. tail-based sampling**: `management.tracing.sampling.probability` is head-based (lowering it to `0.1` drops 90% of real error traces). Keep `1.0` in app config; for high-traffic services wanting 100% errors + 10% successes, apply `processors.tail_sampling` in a central OpenTelemetry Collector.
- **Optional OTLP JVM metrics**: `spring-boot-starter-opentelemetry` already includes `micrometer-registry-otlp`, and Spring Boot Actuator auto-registers JVM binders (`jvm.memory.*`, `jvm.gc.*`, `jvm.threads.*`, `process.cpu.*`). Leave `CUSTOM_OTEL_METRICS_EXPORT_ENABLED` as `false` unless a metrics backend (such as Prometheus) sits behind the Collector. On AWS Lambda, periodic `30s` push timers may not fire before container freeze, so prefer OTLP push metrics on long-running EC2/ECS/container apps.
- **Disabling automatic HTTP server spans** (when needed):
  ```yaml
  management:
    observations:
      enable:
        http.server.requests: false
  ```

### 3. Copy Java & Infra Templates

1. Copy `templates/AwsSigV4OtlpSpanExporter.java`, `templates/FallbackSpanExporter.java`, and `templates/OtelFallbackConfig.java` into `<basePackage>.common.configurations.otel` and replace `<basePackage>`.
2. Copy `templates/docker-compose.yml` to repo root for local Jaeger (`docker compose up -d`; UI at `http://localhost:16686`, OTLP/HTTP at `http://localhost:4318/v1/traces`).
3. Copy `templates/otel-tracing-stack.ts` into the CDK project (attaches inline `xray:*` + `logs:*` including `aws/spans:*` to the Lambda execution role and/or EC2 instance role; no `lambda:GetLayerVersion` needed).

### 4. EC2 vs. AWS Lambda Runtime Wiring

| Aspect | EC2 / Non-Lambda | AWS Lambda |
| --- | --- | --- |
| `OtelFallbackConfig` | Same bean and switches | Same bean and switches |
| IAM credentials | EC2 instance profile (IMDSv2) | Lambda execution role |
| Flush timing | Background `BatchSpanProcessor` | Call `forceFlush()` in `LambdaHandler.handleRequest` `finally` block |
| Agent layer | None | None (keep `tracing: Active` for Lambda X-Ray envelope; do not attach any OTel agent layer) |

Lambda `serverless-{dev,prod}.yml` env vars:

```yaml
environment:
  SPRING_PROFILES_ACTIVE: ${env:SPRING_PROFILES_ACTIVE, "dev"}
  IS_LAMBDA: "true"
  AWS_OTLP_EXPORT_ENABLED: "true"
  CUSTOM_OTLP_EXPORT_ENABLED: "false"
  CUSTOM_OTEL_TRACES_ENDPOINT: ""
  CUSTOM_OTEL_AUTH_TOKEN: "" # optional: Bearer token when Collector sits behind HTTPS auth proxy
```

Lambda pre-freeze flush in `LambdaHandler.java`:

```java
@Override
public AwsProxyResponse handleRequest(HttpApiV2ProxyRequest input, Context context) {
    try {
        return handler.proxy(input, context);
    } finally {
        flushOpenTelemetry();
    }
}

private static void flushOpenTelemetry() {
    try {
        WebApplicationContext ctx = WebApplicationContextUtils.getWebApplicationContext(handler.getServletContext());
        if (ctx != null && ctx.containsBean("openTelemetry")) {
            OpenTelemetry otel = ctx.getBean(OpenTelemetry.class);
            if (otel instanceof OpenTelemetrySdk sdk) {
                sdk.getSdkTracerProvider().forceFlush().join(2, TimeUnit.SECONDS);
            }
        }
    } catch (Exception e) {
        log.warn("Failed to flush OpenTelemetry spans before Lambda freeze: {}", e.getMessage());
    }
}
```

### 5. Cross-Service Calls With `@HttpExchange` + `@ImportHttpServices`

Always use `@ImportHttpServices` (or Spring's auto-configured `RestClient.Builder`) so `W3CTraceContextPropagator` injects `traceparent` automatically. Never use `RestClient.create(...)`.

```java
import java.util.Map;
import org.springframework.web.service.annotation.GetExchange;
import org.springframework.web.service.annotation.HttpExchange;

@HttpExchange
public interface DownstreamClient {

    @GetExchange("/api/resource")
    Map<String, Object> fetchResource();
}
```

```java
import org.springframework.context.annotation.Configuration;
import org.springframework.web.service.registry.ImportHttpServices;

@Configuration(proxyBeanMethods = false)
@ImportHttpServices(group = "downstream", types = DownstreamClient.class)
class HttpClientConfig {
}
```

```yaml
spring:
  http:
    serviceclient:
      downstream:
        base-url: ${DOWNSTREAM_BASE_URL:http://localhost:8081}
```

### 6. Virtual-Thread Parallel Fan-Out (`ContextExecutorService.wrap`)

`CompletableFuture.supplyAsync(supplier)` without an executor uses `ForkJoinPool.commonPool()` (platform threads) and drops `ThreadLocal` trace context. Always wrap a virtual-thread executor once with Micrometer's `ContextExecutorService.wrap(...)`:

```java
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import io.micrometer.context.ContextExecutorService;

try (ExecutorService executor = ContextExecutorService.wrap(
        Executors.newVirtualThreadPerTaskExecutor())) {
    CompletableFuture<A> fA = CompletableFuture.supplyAsync(this::taskA, executor);
    CompletableFuture<B> fB = CompletableFuture.supplyAsync(this::taskB, executor);
    return combine(fA.join(), fB.join());
}
```

---

## Mode B: Add Observation to the Current Function (`"add observation"`)

### 1. Pre-flight Checks
1. Verify `spring-boot-starter-opentelemetry`, `opentelemetry-exporter-otlp`, `opentelemetry-exporter-otlp-common`, and `spring-boot-starter-aspectj` are in `pom.xml`.
2. Verify `management.observations.annotations.enabled: true` is in `application.yml`.
3. **Check the Spring AOP proxy boundary**:
   - `@Observed` only fires when called through a Spring proxy (Controller → Service, Service → Worker, CommandInvoker → CommandHandler).
   - If the target method is called via `this.method()` inside the same class, either move it to a separate `@Service` / worker bean and use `@Observed`, **or** use manual `Observation.createNotStarted(name, this.registry).observe(...)`.

### 2. Naming Convention (`name` vs `contextualName`)
- **`name`** (metric): coarse, low-cardinality `<domain>.<bounded-context>` (e.g. `ticket.issue`, `ecommerce.order`, `payment.charge`).
- **`contextualName`** (Jaeger / CloudWatch span bar): specific command, query, or operation (e.g. `CreateTicketCommand`, `PlaceOrderCommand`, `stripe-charge`).
- **`lowCardinalityKeyValues`**: bounded enum/category pairs only.
  - For CQRS handlers queried by `references/cloudwatch-query.md`, annotate **every** `CommandHandler` and `QueryHandler` `handle(...)` method with the exact keys the query expects:
    - Command handlers: `lowCardinalityKeyValues = {"command", "<CommandName>"}`
    - Query handlers: `lowCardinalityKeyValues = {"query", "<QueryName>"}`
- **Dynamic IDs (UUID, orderId, userId)**: NEVER put in `contextualName` or `lowCardinalityKeyValues`. Attach via `registry.getCurrentObservation().highCardinalityKeyValue("ticketId", id)`.
- **Point-in-time events inside `@Observed`**:
  ```java
  Observation current = this.registry.getCurrentObservation();
  if (current != null) {
      current.event(Observation.Event.of("ticket.escalated", "Escalated to L2"));
  }
  ```

### 3. Annotation Template
```java
import io.micrometer.observation.annotation.Observed;

@Observed(
        name = "<domain>.<bounded-context>",
        contextualName = "<OperationOrCommandName>",
        lowCardinalityKeyValues = {"command", "<CommandName>"} // or {"query", "<QueryName>"} / {"operation", "<shortName>"}
)
public ResultType myMethod(...) {
    // ...
}
```

---

## Verification

- No `ApplicationRunner` / `CommandLineRunner` opens a DB socket during SnapStart init (move default row seeds to migrations).
- Every `CommandHandler` and `QueryHandler` has `@Observed` with `command` / `query` in `lowCardinalityKeyValues`, and `application-{dev,prod}.yml` override `spring.application.name` to `<service-name>-{dev,prod}`.
- `mvn -B -DskipTests compile` succeeds.
- **Local**: `docker compose up -d`, run with `CUSTOM_OTLP_EXPORT_ENABLED=true`, check `http://localhost:16686`.
- **Fallback**: run with both `CUSTOM_OTLP_EXPORT_ENABLED=true` and `AWS_OTLP_EXPORT_ENABLED=true` and an unreachable `CUSTOM_OTEL_TRACES_ENDPOINT`; confirm warning after 2s and spans appear in CloudWatch `aws/spans`.
- **CloudWatch Query & IAM**: see `references/cloudwatch-query.md` for the Logs Insights QL breakdown query (always use `latest(...)` for string attributes, click the underlined `traceId` link) and operator IAM policies.
