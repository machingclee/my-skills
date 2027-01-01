---
name: otel--spring
description: >-
  Bind the published `com.machingclee:observables` Spring Boot starter (Maven
  Central) into a Spring Boot 4 project (local dev, EC2, or AWS Lambda) to
  enable fallbackable OpenTelemetry tracing for `@Observed` methods with no AWS
  Lambda OTel agent layer. Wires the single Maven dependency, `application.yml`
  and `application-{dev,prod}.yml` config, Serverless Framework env vars
  (removing legacy ADOT Java layers), Lambda pre-freeze `forceFlush()`, and
  `@Observed` annotations. Use when the user asks to add `observables` /
  OpenTelemetry tracing to a Spring Boot app or annotate methods with
  `@Observed`. Pairs with `otel--aws-resources` for the AWS CDK side.
---

# OTel Spring Boot Setup (`com.machingclee:observables`)

Single-dependency OpenTelemetry wiring using `com.machingclee:observables` (Maven Central), which transitively bundles `spring-boot-starter-opentelemetry`, `opentelemetry-exporter-otlp`, `opentelemetry-exporter-otlp-common`, `spring-boot-starter-aspectj`, and AWS SDK v2 (`auth`, `regions`, `sdk-core`).

It auto-configures `ObservablesAutoConfiguration` via `META-INF/spring/org.springframework.boot.autoconfigure.AutoConfiguration.imports` — **no manual `OtelFallbackConfig`, `FallbackSpanExporter`, or `AwsSigV4OtlpSpanExporter` classes are copied into the app**.

For the **AWS CDK side** (X-Ray/CloudWatch IAM + Collector/Jaeger EC2), pair this skill with `otel--aws-resources`.

## Step 1: Add the Single Dependency (`pom.xml`)

```xml
<dependency>
    <groupId>com.machingclee</groupId>
    <artifactId>observables</artifactId>
    <version>0.1.0</version>
</dependency>
```

- Remove any duplicate legacy `OtelFallbackConfig` / `FallbackSpanExporter` / `AwsSigV4OtlpSpanExporter` classes if present.
- Remove any legacy `LambdaOtelBridgeConfig` (or `@Primary OpenTelemetry` bean returning `GlobalOpenTelemetry.get()`): without the ADOT agent layer, it returns a no-op `OpenTelemetry` and silently blocks all spans from reaching `observables`.
- Do **not** add the community `opentelemetry-spring-boot-starter` alongside it (causes duplicate spans).

## Step 2: Configure `application-{dev,prod}.yml`

Override `spring.application.name` per profile (`<service-name>-dev` / `<service-name>-prod`) so traces are separated in Jaeger and CloudWatch.

```yaml
spring:
  application:
    name: <service-name>-dev # or -prod

management:
  observations:
    annotations:
      # Required so Spring Boot enables AOP support for @Observed.
      enabled: true
  opentelemetry:
    tracing:
      export:
        schedule-delay: 500ms
  tracing:
    export:
      # Keep pipeline active so Spring picks up the auto-configured SpanExporter bean.
      enabled: true
      otlp:
        # Disable Spring Boot's default auto-created localhost:4318 exporter to avoid duplicates.
        enabled: false
    sampling:
      # Keep 1.0 so head-based sampling never drops error traces; downsample in your Collector instead.
      probability: ${OTEL_SAMPLING_PROBABILITY:1.0}

# Two-switch export behavior (custom-otlp-export-enabled / aws-export-enabled):
#   false / false -> no SpanExporter bean registered (export off, no Connection refused)
#   true  / false -> primary OTLP/HTTP only (custom-otlp-traces-endpoint)
#   false / true  -> AWS SigV4 OTLP only (https://xray.<aws-region>.amazonaws.com/v1/traces)
#   true  / true  -> primary OTLP/HTTP first, falls back to AWS SigV4 OTLP on error or timeout
observables:
  custom-otlp-export-enabled: ${CUSTOM_OTLP_EXPORT_ENABLED:true}
  custom-otlp-traces-endpoint: ${CUSTOM_OTEL_TRACES_ENDPOINT:http://<ec2-private-ip>:4318/v1/traces} # must include /v1/traces
  custom-otlp-auth-token: ${CUSTOM_OTEL_AUTH_TOKEN:}                                                # optional Bearer token (Caddy only)
  custom-otlp-timeout-seconds: ${CUSTOM_OTEL_TIMEOUT_SECONDS:2}                                     # primary timeout / fallback trigger
  aws-export-enabled: ${AWS_OTLP_EXPORT_ENABLED:true}
  aws-region: ${AWS_REGION:ap-east-1}
  aws-otlp-traces-endpoint: ${AWS_OTEL_TRACES_ENDPOINT:}                                            # blank -> default X-Ray endpoint
  aws-timeout-seconds: ${AWS_OTEL_TIMEOUT_SECONDS:5}
```

## Step 3: Serverless Env Vars (AWS Lambda)

Under `functions.api.environment` in `serverless-dev.yml` / `serverless-prod.yml`:

```yaml
CUSTOM_OTLP_EXPORT_ENABLED: "true"
CUSTOM_OTEL_TRACES_ENDPOINT: "http://<ec2-private-ip>:4318/v1/traces"
CUSTOM_OTEL_AUTH_TOKEN: "" # leave blank for private-vpc; set Bearer token only for caddy-https
AWS_OTLP_EXPORT_ENABLED: "true"
```

- **Remove legacy ADOT agent config** if present (otherwise spans will be duplicated):
  - `layers:` entry for `AWSOpenTelemetryDistroJava:*`
  - `AWS_LAMBDA_EXEC_WRAPPER: /opt/otel-instrument`
  - `OTEL_SERVICE_NAME`, `OTEL_TRACES_SAMPLER`
- Keep `tracing: Active` for the Lambda X-Ray envelope.

## Step 4: Lambda Pre-Freeze Flush (`LambdaHandler.java`)

Always flush spans in `handleRequest`'s `finally` block so AWS Lambda doesn't freeze before `BatchSpanProcessor` sends them:

```java
import io.opentelemetry.api.OpenTelemetry;
import io.opentelemetry.sdk.OpenTelemetrySdk;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.web.context.WebApplicationContext;
import org.springframework.web.context.support.WebApplicationContextUtils;
import java.util.concurrent.TimeUnit;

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
        if (ctx == null) {
            return;
        }
        OpenTelemetry otel = ctx.getBeanProvider(OpenTelemetry.class).getIfAvailable();
        if (otel instanceof OpenTelemetrySdk sdk) {
            var result = sdk.getSdkTracerProvider().forceFlush();
            // Allow primary timeout + fast AWS X-Ray fallback without stalling API responses.
            result.join(3, TimeUnit.SECONDS);
            if (!result.isDone() || !result.isSuccess()) {
                log.warn("OpenTelemetry forceFlush did not succeed before Lambda freeze (done={}, success={})",
                        result.isDone(), result.isSuccess());
            }
        }
    } catch (Exception e) {
        log.warn("Failed to flush OpenTelemetry spans before Lambda freeze: {}", e.getMessage());
    }
}
```

## Step 5: Annotate Methods with `@Observed`

```java
import io.micrometer.observation.annotation.Observed;

@Observed(
        name = "<domain>.<bounded-context>",
        contextualName = "<OperationOrCommandName>",
        lowCardinalityKeyValues = {"command", "<CommandName>"} // or {"query", "<QueryName>"}
)
public ResultType handle(...) {
    // ...
}
```

- `@Observed` only fires across a Spring AOP proxy boundary (avoid same-class `this.method()` calls; use a separate bean or manual `Observation` instead).
- Never put high-cardinality IDs (UUID, orderId, userId) in `contextualName` or `lowCardinalityKeyValues`.

## Verification

```bash
mvn -B -DskipTests compile
```
- Confirm `observables` resolves from Maven Central, no duplicate `OtelFallbackConfig` exists, and no `AWSOpenTelemetryDistroJava` layer remains in `serverless-{dev,prod}.yml`.
