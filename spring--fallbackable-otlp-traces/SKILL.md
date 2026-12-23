---
name: spring--fallbackable-otlp-traces
description: >-
  Configure a platform-neutral OpenTelemetry trace export setup for Spring Boot 4
  (local dev, EC2, and AWS Lambda) without the AWSOpenTelemetryDistroJava agent layer.
  Uses two simple ON/OFF switches (`CUSTOM_OTLP_EXPORT_ENABLED` and `AWS_OTLP_EXPORT_ENABLED`),
  a `FallbackSpanExporter` that always treats the custom OTLP endpoint (Jaeger, Tempo,
  OTel Collector) as primary when enabled and falls back to SigV4-signed AWS X-Ray OTLP
  (`https://xray.<region>.amazonaws.com/v1/traces`) on failure or timeout, plus a Lambda
  pre-freeze `forceFlush()` hook and SnapStart-safe HikariCP defaults. Use when the user
  wants vendor-neutral OTLP export with AWS X-Ray fallback, wants to drop the Lambda OTel
  agent layer, wants unified tracing config across EC2 and Lambda, or mentions
  FallbackSpanExporter / AwsSigV4OtlpSpanExporter / CUSTOM_OTLP_EXPORT_ENABLED.
---

# Spring Boot 4 Fallback OTLP Traces (EC2 & AWS Lambda)

Replace the `AWSOpenTelemetryDistroJava` Lambda layer with Spring Boot 4's own `OpenTelemetrySdk` and a custom `FallbackSpanExporter` that works identically on local dev, EC2, and AWS Lambda.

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
- Keep `management.tracing.export.otlp.enabled: false` so `OtelFallbackConfig` is the sole owner (no duplicate `localhost:4318` exporter).
- Keep `management.otlp.metrics.export.enabled: false` (span durations and exceptions live in traces; Jaeger and X-Ray `/v1/traces` are traces-only).

## 1. Maven Dependencies (`pom.xml`)

`spring-boot-starter-opentelemetry` brings in `opentelemetry-exporter-otlp` and `opentelemetry-exporter-otlp-common` at `runtime` scope only — declare both explicitly (versions managed by Spring Boot parent). No `spring-boot-starter-actuator` or `micrometer-registry-prometheus` needed.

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

## 2. Application Config (`application.yml`)

```yaml
spring:
  application:
    name: <service-name>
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
        # Both Jaeger and X-Ray /v1/traces are traces-only; durations & exceptions live in traces.
        enabled: false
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
    aws-export-enabled: ${AWS_OTLP_EXPORT_ENABLED:false}
```

Ensure `application-{dev,prod}.yml` do **not** override HikariCP pool settings with `minimum-idle: 1` or `2`.

On Spring Boot `4.0.x` (before `4.1+` `OTEL_*` env-var auto-mapping), override `spring.application.name` per profile so `dev` and `prod` are separated in CloudWatch APM / Transaction Search and match `references/cloudwatch-query.md`:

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

## 3. Copy Java & Infra Templates

1. Copy `templates/AwsSigV4OtlpSpanExporter.java`, `templates/FallbackSpanExporter.java`, and `templates/OtelFallbackConfig.java` into `<basePackage>.common.configurations.otel` and replace `<basePackage>`.
2. Copy `templates/docker-compose.yml` to repo root for local Jaeger (`docker compose up -d`).
3. Copy `templates/otel-tracing-stack.ts` into the CDK project (attach inline to the existing Lambda execution role and/or EC2 instance role; no `lambda:GetLayerVersion` needed).

## 4. EC2 vs. AWS Lambda

| Aspect | EC2 | AWS Lambda |
| --- | --- | --- |
| `OtelFallbackConfig` | Same bean and switches | Same bean and switches |
| IAM credentials | EC2 instance profile (IMDSv2) | Lambda execution role |
| Flush timing | Background `BatchSpanProcessor` | Call `forceFlush()` in `LambdaHandler.handleRequest` `finally` block |
| Agent layer | None | Remove `AWSOpenTelemetryDistroJava` layer & `AWS_LAMBDA_EXEC_WRAPPER`; keep `tracing: Active` |

Lambda `serverless-{dev,prod}.yml` env vars:

```yaml
environment:
  SPRING_PROFILES_ACTIVE: ${env:SPRING_PROFILES_ACTIVE, "dev"}
  IS_LAMBDA: "true"
  CUSTOM_OTLP_EXPORT_ENABLED: ${env:CUSTOM_OTLP_EXPORT_ENABLED, "false"}
  AWS_OTLP_EXPORT_ENABLED: ${env:AWS_OTLP_EXPORT_ENABLED, "true"}
  CUSTOM_OTEL_TRACES_ENDPOINT: ${env:CUSTOM_OTEL_TRACES_ENDPOINT, "http://localhost:4318/v1/traces"}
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

## 5. Instrumentation Conventions

- **`@Observed`**: only fires across a Spring AOP proxy (not `this.method()`). Use coarse `name` (`<domain>.<bounded-context>`), specific `contextualName` (`CreateOrderCommand`), bounded `lowCardinalityKeyValues`, and `highCardinalityKeyValue(...)` for dynamic IDs.
  - For CQRS handlers queried by `references/cloudwatch-query.md`, annotate **every** `CommandHandler` and `QueryHandler` `handle(...)` method with the exact keys the query expects:
    - Command handlers: `lowCardinalityKeyValues = {"command", "<CommandName>"}`
    - Query handlers: `lowCardinalityKeyValues = {"query", "<QueryName>"}`
- **`@HttpExchange` + `@ImportHttpServices`**: auto-propagates W3C `traceparent`; never use `RestClient.create(...)`.
- **Virtual-thread fan-out**: wrap executor with `ContextExecutorService.wrap(Executors.newVirtualThreadPerTaskExecutor())` before `CompletableFuture.supplyAsync(..., executor)`.

## 6. Verification

- No `ApplicationRunner` / `CommandLineRunner` opens a DB socket during SnapStart init (move default row seeds to migrations).
- Every `CommandHandler` and `QueryHandler` has `@Observed` with `command` / `query` in `lowCardinalityKeyValues`, and `application-{dev,prod}.yml` override `spring.application.name` to `<service-name>-{dev,prod}`.
- `mvn -B -DskipTests compile` succeeds.
- Local: `docker compose up -d`, run with `CUSTOM_OTLP_EXPORT_ENABLED=true`, check `http://localhost:16686`.
- Fallback: run with both switches `true` and an unreachable `CUSTOM_OTEL_TRACES_ENDPOINT`; confirm warning after 2s and spans appear in CloudWatch `aws/spans` (see `references/cloudwatch-query.md`).
