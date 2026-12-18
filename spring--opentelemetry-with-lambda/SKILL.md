---
name: spring--opentelemetry-with-lambda
description: >-
  Add OpenTelemetry tracing (Spring Boot 4 official starter, Micrometer Observation,
  @Observed annotations, @HttpExchange + @ImportHttpServices propagation,
  ContextExecutorService virtual-thread propagation, local Jaeger docker-compose,
  and AWS Lambda ADOT Collector Layer + CDK OtelTracingStack) to a Spring Boot 4
  project, or wire @Observed / Observation onto the specific method or handler the
  user is currently working on. Use when the user says "add opentelemetry to a spring
  project", "add observation", "trace this method", "wire @Observed", "set up OTel on
  Spring Boot Lambda", or "configure ADOT Lambda Layer for Spring Boot".
---

# Spring Boot 4 OpenTelemetry + AWS Lambda Skill

Two operating modes — pick the mode that matches the user's request:

- **Mode A ("add opentelemetry to a spring project")**: wire dependencies, YAML config, local Jaeger `docker-compose.yml`, `@HttpExchange` client propagation, and AWS Lambda ADOT Collector Layer + CDK IAM/LogGroup setup.
- **Mode B ("add observation" / "trace this method")**: inspect the class/method the user is working on, add `@Observed` (or manual `Observation` when dynamic), enforce the Spring AOP proxy rule, and ensure `spring-boot-starter-aspectj` + `management.observations.annotations.enabled: true` are active.

---

## Mode A: Add OpenTelemetry to a Spring Boot 4 Project

### 1. Maven Dependencies (`pom.xml`)

Add the official Spring Boot 4 OpenTelemetry starter and AspectJ (for `@Observed`). Do **not** add the community `opentelemetry-spring-boot-starter` alongside it (causes duplicate spans).

```xml
<dependency>
    <groupId>org.springframework.boot</groupId>
    <artifactId>spring-boot-starter-opentelemetry</artifactId>
</dependency>
<dependency>
    <groupId>org.springframework.boot</groupId>
    <artifactId>spring-boot-starter-aspectj</artifactId>
</dependency>
```

If the service calls another backend over HTTP, also add:

```xml
<dependency>
    <groupId>org.springframework.boot</groupId>
    <artifactId>spring-boot-starter-restclient</artifactId>
</dependency>
```

> Note: `spring-boot-starter-opentelemetry` already pulls in `micrometer-tracing-bridge-otel`, `opentelemetry-exporter-otlp`, `micrometer-registry-otlp`, and `io.micrometer:context-propagation` (`ContextExecutorService`). It does **not** require `spring-boot-starter-actuator`.

### 2. Application YAML (`application.yml` / `application-{local,dev,prod}.yml`)

Base config in `application.yml`:

```yaml
spring:
  application:
    name: <service-name>
  threads:
    virtual:
      enabled: true

management:
  observations:
    annotations:
      enabled: true
  opentelemetry:
    tracing:
      export:
        otlp:
          # MUST include /v1/traces — bare http://localhost:4318 silently drops spans.
          endpoint: ${OTEL_TRACES_ENDPOINT:http://localhost:4318/v1/traces}
  otlp:
    metrics:
      export:
        enabled: false
  tracing:
    export:
      # Disabled by default locally so running without Jaeger never logs Connection refused.
      # Set OTEL_EXPORT_ENABLED=true when testing with local Jaeger (`docker compose up -d`).
      enabled: ${OTEL_EXPORT_ENABLED:false}
      otlp:
        enabled: ${OTEL_EXPORT_ENABLED:false}
    sampling:
      # 1.0 locally/dev (and low-traffic prod), lower to 0.1 for high-traffic prod
      probability: ${OTEL_SAMPLING_PROBABILITY:1.0}
```

Profile overrides:
- `application-dev.yml`: `management.tracing.sampling.probability: 1.0`
- `application-prod.yml`: `management.tracing.sampling.probability: 0.1`
- **Spring Boot 4.0.x vs 4.1+**: Standard `OTEL_*` env-var auto-mapping starts in Boot 4.1+. On Boot 4.0.x (e.g. `4.0.7`), always bind `management.opentelemetry.tracing.export.otlp.endpoint` explicitly in YAML.
- **Disabling automatic HTTP server spans** (when needed):
  ```yaml
  management:
    observations:
      enable:
        http.server.requests: false
  ```

### 3. Local Jaeger (`docker-compose.yml`)

Create at repository root for local development:

```yaml
services:
  jaeger:
    image: cr.jaegertracing.io/jaegertracing/jaeger:2.23.0
    ports:
      - "16686:16686" # Jaeger Web UI & query API
      - "4318:4318"   # OTLP/HTTP receiver (/v1/traces)
```

### 4. Cross-Service Calls With `@HttpExchange` + `@ImportHttpServices`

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

### 5. Virtual-Thread Parallel Fan-Out (`ContextExecutorService.wrap`)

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

When the user asks to add observation to a function or class they are working on:

### 1. Pre-flight Checks
1. Verify `spring-boot-starter-opentelemetry` and `spring-boot-starter-aspectj` are in `pom.xml`.
2. Verify `management.observations.annotations.enabled: true` is in `application.yml` (if missing, add it so Boot auto-configures `ObservedAspect`).
3. **Check the Spring AOP proxy boundary**:
   - `@Observed` only fires when called through a Spring proxy (Controller → Service, Service → Worker, CommandInvoker → CommandHandler).
   - If the target method is called via `this.method()` inside the same class, either:
     - Move the method to a separate `@Service` / worker bean and use `@Observed`, **or**
     - Use manual `Observation.createNotStarted(name, this.registry).observe(...)`.

### 2. Naming Convention (`name` vs `contextualName`)
- **`name`** (Prometheus/Grafana metric): coarse, low-cardinality `<domain>.<bounded-context>` (e.g. `ticket.issue`, `ecommerce.order`, `payment.charge`).
- **`contextualName`** (Jaeger / CloudWatch span bar): specific command, query, or operation (e.g. `CreateTicketCommand`, `PlaceOrderCommand`, `stripe-charge`).
- **`lowCardinalityKeyValues`**: bounded enum/category pairs only (`{"command", "CreateTicket"}`).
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
        lowCardinalityKeyValues = {"operation", "<shortName>"}
)
public ResultType myMethod(...) {
    // ...
}
```

---

## AWS Lambda Deployment (ADOT Layer + Serverless v4 + CDK)

AWS OTLP endpoints (`https://xray.<region>.amazonaws.com/v1/traces` and `https://logs.<region>.amazonaws.com/v1/logs`) require **AWS SigV4 signing**, which Spring Boot's OTLP exporter does not perform. On AWS Lambda, attach an official AWS OpenTelemetry Lambda Layer so traces are signed with the Lambda execution role automatically.

### 1. Serverless Framework (`serverless-dev.yml` / `serverless-prod.yml`)

> **Critical regional account & mode difference**:
> - **Opt-in regions like `ap-east-1` (Hong Kong)** do **not** host the legacy `901920570463:layer:aws-otel-collector-*` layers (calling them fails with `AccessDeniedException`). Instead, use AWS's official **`AWSOpenTelemetryDistroJava`** layer under account **`888577020596`** (verified live in `ap-east-1`: `AWSOpenTelemetryDistroJava:20`, supports `java11`/`java17`/`java21`/`java25` and `x86_64`/`arm64`).
> - **`AWSOpenTelemetryDistroJava` runs in-process** via `AWS_LAMBDA_EXEC_WRAPPER: /opt/otel-instrument` and exports directly to AWS X-Ray / Application Signals — it does **not** run a `localhost:4318` collector. Therefore, keep `management.tracing.export.enabled: ${OTEL_EXPORT_ENABLED:false}` in `application.yml` so Spring Boot's own OTLP exporter does **not** fail with `Connection refused: localhost:4318` locally or on Lambda.
> - Always verify the target layer ARN live before deploying:
>   ```bash
>   aws lambda get-layer-version-by-arn --region <region> --arn <layer-arn>
>   ```

```yaml
functions:
  api:
    handler: com.example.LambdaHandler
    snapStart: true
    tracing: Active # Enables Lambda X-Ray Init/SnapStart/Invocation spans + _X_AMZN_TRACE_ID
    layers:
      # Verified live in ap-east-1 (supports java25 + x86_64/arm64):
      - arn:aws:lambda:ap-east-1:888577020596:layer:AWSOpenTelemetryDistroJava:20
    environment:
      AWS_LAMBDA_EXEC_WRAPPER: /opt/otel-instrument
      OTEL_SERVICE_NAME: <service-name>-<stage>
      OTEL_TRACES_SAMPLER: always_on
```

**Required Bridge Bean on Lambda (`LambdaOtelBridgeConfig.java`)**:
Without this bean, `spring-boot-starter-opentelemetry` creates its own private `OpenTelemetrySdk` instead of using the `AWSOpenTelemetryDistroJava` agent's `GlobalOpenTelemetry`, so `@Observed` and Spring MVC spans will **not** appear in CloudWatch `aws/spans`. Add this bean (activates only when `IS_LAMBDA=true`):

```java
import io.opentelemetry.api.GlobalOpenTelemetry;
import io.opentelemetry.api.OpenTelemetry;

import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Primary;

@Configuration(proxyBeanMethods = false)
@ConditionalOnProperty(name = "IS_LAMBDA", havingValue = "true")
public class LambdaOtelBridgeConfig {

    @Bean
    @Primary
    public OpenTelemetry openTelemetry() {
        return GlobalOpenTelemetry.get();
    }
}
```

> **Non-opt-in regions (`us-east-1`, `ap-southeast-1`, etc.) — standalone collector alternative**:
> If you prefer the standalone ADOT Collector extension (`localhost:4318`) instead of `AWSOpenTelemetryDistroJava`, attach `arn:aws:lambda:<region>:901920570463:layer:aws-otel-collector-<amd64|arm64>-ver-<ver>:<rev>`, set `OPENTELEMETRY_COLLECTOR_CONFIG_URI: /var/task/collector.yaml`, set `OTEL_EXPORT_ENABLED: "true"`, and bundle `src/main/resources/collector.yaml`.

### 2. Collector Config (`src/main/resources/collector.yaml`) — Standalone Collector Mode Only

Only needed when using the standalone `aws-otel-collector-*` extension layer (bundled into `/var/task/collector.yaml` via `src/assembly/lambda.xml`):

```yaml
receivers:
  otlp:
    protocols:
      http:
        endpoint: 127.0.0.1:4318

exporters:
  awsxray:
    region: ap-east-1

service:
  pipelines:
    traces:
      receivers: [otlp]
      exporters: [awsxray]
```

> To also forward OTLP logs to CloudWatch Logs, add an `otlphttp/logs` exporter with `sigv4auth` extension pointing to `https://logs.<region>.amazonaws.com/v1/logs` with `x-aws-log-group` and `x-aws-log-stream` headers.

### 3. Sampling, SnapStart, HikariCP, and Local-Dev Rules
- **Head-based vs. Tail-based Sampling**:
  - `management.tracing.sampling.probability` is **head-based** (decided before the request runs). Setting `0.1` drops **90% of real error traces**.
  - For low/medium traffic apps (e.g. internal APIs), set **`1.0`** in both `dev` and `prod` (CloudWatch Transaction Search is ~$0.35/GB ingested; X-Ray free tier covers 100k traces/month).
  - For high-traffic services wanting **100% errors + 10% successes**, use **`processors.tail_sampling`** on a **central** OpenTelemetry Collector (ECS/EKS) — **never** inside a Lambda layer because Lambda freezes right after each invocation. (For a single-Lambda monolith with no downstream services, an in-process custom `SpanProcessor` that buffers spans per `traceId` until the root span ends can also perform local tail sampling.)
- **SnapStart + HikariCP Latency Rules (`application.yml`)**:
  - Set `spring.main.lazy-initialization: false` on SnapStart Lambdas so Spring MVC, controllers, `QueryBus`/`CommandBus`, and JPA repositories initialize inside the deploy-time Firecracker snapshot instead of penalizing the first user request (verified ~54% cold-HTTP reduction).
  - Keep `spring.datasource.hikari.minimum-idle: 0` so zero TCP sockets are opened and frozen inside the SnapStart snapshot, while raising `idle-timeout: 180000` (3 minutes) so warm containers reuse TLS connections to serverless Postgres (e.g. Neon) across normal bursts instead of re-handshaking every 30 s.
  ```yaml
  spring:
    main:
      lazy-initialization: false
    datasource:
      hikari:
        maximum-pool-size: 5
        minimum-idle: 0
        idle-timeout: 180000
        max-lifetime: 300000
        connection-timeout: 10000
  ```
- **Prevent local `Connection refused: localhost:4318`**:
  - Keep both `management.tracing.export.enabled: ${OTEL_EXPORT_ENABLED:false}` and `management.tracing.export.otlp.enabled: ${OTEL_EXPORT_ENABLED:false}` in `application.yml`.
  - When testing locally with Jaeger (`docker compose up -d`), run with `OTEL_EXPORT_ENABLED=true`.
- **Thin JAR (`src/assembly/lambda.xml`)**: `spring-boot-starter-opentelemetry` and `spring-boot-starter-aspectj` jars are automatically included under `lib/` (`<scope>runtime</scope>`). Do **not** exclude `opentelemetry-*` or `micrometer-*`.
- **Fast flush on Lambda** (when using standalone collector mode): shorten batch export delay in `application-{dev,prod}.yml`:
  ```yaml
  management:
    opentelemetry:
      tracing:
        export:
          schedule-delay: 500ms
  ```

### 4. Standalone AWS CDK Stack (`OtelTracingStack`) — Role, Inline Policy & Log Group

Provision one stack per stage (`OtelTracingStack-dev`, `OtelTracingStack-prod`). Works in two modes:
- **Existing role mode** (default when Serverless Framework already creates `<service>-<stage>-<region>-lambdaRole`): pass `existingLambdaRoleName` and the stack imports it via `iam.Role.fromRoleName(...)` and attaches the inline OTel policy.
- **New role mode** (when CDK owns the Lambda role from scratch): omit `existingLambdaRoleName` and the stack creates a fresh Lambda execution role with `AWSLambdaBasicExecutionRole` + the OTel inline policy.

#### 4A. `lib/stacks/otel-tracing-stack.ts`

```ts
import * as cdk from 'aws-cdk-lib';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as logs from 'aws-cdk-lib/aws-logs';
import { Construct } from 'constructs';

export interface OtelTracingStackProps extends cdk.StackProps {
  /** Stage name, e.g. "dev" or "prod". */
  stage: string;
  /** Logical service name, e.g. "my-service". */
  serviceName: string;
  /** CloudWatch Log Group for OTLP logs, e.g. "/my-service/dev/otel-logs". */
  otlpLogGroupName: string;
  /** Inline policy name, e.g. "my-service-otel-tracing-dev". */
  policyName: string;
  /** Log retention in days (14 for dev, 30 for prod). */
  logRetentionDays?: 14 | 30;
  /**
   * Existing Lambda execution role name (e.g. Serverless Framework's
   * "<service>-<stage>-<region>-lambdaRole"). Omit to create a new Lambda role.
   */
  existingLambdaRoleName?: string;
}

export class OtelTracingStack extends cdk.Stack {
  public readonly otlpLogGroup: logs.LogGroup;
  public readonly lambdaRole: iam.IRole;

  constructor(scope: Construct, id: string, props: OtelTracingStackProps) {
    super(scope, id, props);

    const retention =
      props.logRetentionDays === 30
        ? logs.RetentionDays.ONE_MONTH
        : logs.RetentionDays.TWO_WEEKS;

    // 1. CloudWatch Log Group for OTLP logs (retained across stack deletion)
    this.otlpLogGroup = new logs.LogGroup(this, 'OtlpLogGroup', {
      logGroupName: props.otlpLogGroupName,
      retention,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });

    // 2. Import existing Lambda execution role OR create a new one
    this.lambdaRole = props.existingLambdaRoleName
      ? iam.Role.fromRoleName(this, 'ApiLambdaRole', props.existingLambdaRoleName)
      : new iam.Role(this, 'ApiLambdaRole', {
          roleName: `${props.serviceName}-${props.stage}-${this.region}-lambdaRole`,
          assumedBy: new iam.ServicePrincipal('lambda.amazonaws.com'),
          managedPolicies: [
            iam.ManagedPolicy.fromAwsManagedPolicyName(
              'service-role/AWSLambdaBasicExecutionRole',
            ),
          ],
        });

    // 3. Inline IAM Policy granting X-Ray OTLP traces + CloudWatch Logs + aws/spans
    const spansLogGroupArn = cdk.Arn.format(
      {
        service: 'logs',
        resource: 'log-group',
        resourceName: 'aws/spans:*',
        arnFormat: cdk.ArnFormat.COLON_RESOURCE_NAME,
      },
      this,
    );

    const otelPolicy = new iam.Policy(this, 'OtelTracingPolicy', {
      policyName: props.policyName,
      statements: [
        new iam.PolicyStatement({
          sid: 'AllowXRayOtlpTraces',
          actions: [
            'xray:PutTraceSegments',
            'xray:PutTelemetryRecords',
            'xray:GetSamplingRules',
            'xray:GetSamplingTargets',
            'xray:GetSamplingStatisticSummaries',
          ],
          resources: ['*'],
        }),
        new iam.PolicyStatement({
          sid: 'AllowCloudWatchOtlpLogsAndSpans',
          actions: [
            'logs:CreateLogStream',
            'logs:PutLogEvents',
            'logs:DescribeLogStreams',
          ],
          resources: [
            this.otlpLogGroup.logGroupArn,
            `${this.otlpLogGroup.logGroupArn}:*`,
            spansLogGroupArn,
          ],
        }),
      ],
    });
    this.lambdaRole.attachInlinePolicy(otelPolicy);

    // 4. Regional OTLP endpoints & resource outputs
    new cdk.CfnOutput(this, 'OtlpTracesEndpoint', {
      value: `https://xray.${this.region}.amazonaws.com/v1/traces`,
      description: 'AWS X-Ray / Application Signals OTLP traces endpoint',
    });
    new cdk.CfnOutput(this, 'OtlpLogsEndpoint', {
      value: `https://logs.${this.region}.amazonaws.com/v1/logs`,
      description: 'AWS CloudWatch Logs OTLP logs endpoint',
    });
    new cdk.CfnOutput(this, 'OtlpLogGroupName', {
      value: this.otlpLogGroup.logGroupName,
      description: 'CloudWatch Log Group name for OTLP logs (x-aws-log-group header)',
    });
    new cdk.CfnOutput(this, 'OtelTracingPolicyName', {
      value: props.policyName,
      description: 'Inline IAM policy attached to the Lambda execution role',
    });
  }
}
```

#### 4B. `bin/<app>.ts` Wiring & Deploy

```ts
import * as cdk from 'aws-cdk-lib';
import { OtelTracingStack } from '../lib/stacks/otel-tracing-stack';

const app = new cdk.App();
const stage = app.node.tryGetContext('stage') ?? 'dev';
const region = 'ap-east-1';
const serviceName = 'my-service';

new OtelTracingStack(app, `OtelTracingStack-${stage}`, {
  env: { account: process.env.CDK_DEFAULT_ACCOUNT, region },
  stage,
  serviceName,
  otlpLogGroupName: `/${serviceName}/${stage}/otel-logs`,
  policyName: `${serviceName}-otel-tracing-${stage}`,
  logRetentionDays: stage === 'prod' ? 30 : 14,
  // Matches Serverless Framework's auto-created role name (omit if CDK creates the role):
  existingLambdaRoleName: `${serviceName}-${stage}-${region}-lambdaRole`,
});
```

Deploy per stage:
```bash
npx cdk deploy OtelTracingStack-dev -c stage=dev
npx cdk deploy OtelTracingStack-prod -c stage=prod
```

#### 4C. Developer / Operator IAM Policies (Viewing CloudWatch & Transaction Search)

To view traces, enable Transaction Search (`aws/spans`), and avoid `application-signals:StartDiscovery` / `application-signals:ListServices` access denied errors:

- **Recommended (AWS Managed Policies)**:
  - **Full control**: `CloudWatchFullAccessV2` + `CloudWatchApplicationSignalsFullAccess` + `AWSXrayFullAccess`
  - **Read-only**: `CloudWatchReadOnlyAccess` + `CloudWatchApplicationSignalsReadOnlyAccess` + `AWSXRayReadOnlyAccess`
- **Alternative (Inline Policy JSON for a custom developer role/user)**:
  ```json
  {
    "Version": "2012-10-17",
    "Statement": [
      {
        "Sid": "CloudWatchLogsAndXRayFullAccess",
        "Effect": "Allow",
        "Action": [
          "cloudwatch:*",
          "logs:*",
          "xray:*",
          "application-signals:*",
          "oam:*"
        ],
        "Resource": "*"
      },
      {
        "Sid": "ApplicationSignalsServiceLinkedRole",
        "Effect": "Allow",
        "Action": "iam:CreateServiceLinkedRole",
        "Resource": "arn:aws:iam::*:role/aws-service-role/application-signals.amazonaws.com/AWSServiceRoleForCloudWatchApplicationSignals",
        "Condition": {
          "StringEquals": {
            "iam:AWSServiceName": "application-signals.amazonaws.com"
          }
        }
      }
    ]
  }
  ```

### 5. CloudWatch Transaction Search Verification & Trace Breakdown Query

1. **One-time Console toggle (per account & region)**: open **CloudWatch → Application Signals (APM) → Transaction Search** and enable span ingestion into `aws/spans` (default retention: 30 days).
2. **Trace Breakdown Query (Logs Insights QL on `aws/spans`)**:
   - Always use **`latest(...)`** for string attributes (`attributes.uri`, `attributes.query`, `attributes.command`, `attributes.status`, `status.message`) — `max(...)` only works reliably on numeric fields and drops string fields to blank.
   - Click any underlined **`traceId`** link in the result table (not the left row-expand arrow) to open the full span waterfall.

```sql
filterIndex @data_format = 'AWS-OTEL-TRACE-V1'
| filter resource.attributes.service.name = "<service-name>-<stage>"
| fields (name = "<service-name>-<stage>-api") * durationNano / 1000000 as lambdaDur,
         ispresent(attributes.uri) * durationNano / 1000000 as httpDur,
         (ispresent(attributes.query) or ispresent(attributes.command)) * durationNano / 1000000 as handlerDur
| stats min(@timestamp) as startTime,
        latest(attributes.uri) as uri,
        latest(attributes.query) as query,
        latest(attributes.command) as command,
        latest(attributes.status) as httpStatus,
        sum(status.code = "ERROR") as errors,
        latest(status.message) as errorMsg,
        count() as spans,
        max(durationNano) / 1000000 as totalMs,
        max(lambdaDur) as lambdaMs,
        max(httpDur) as httpMs,
        max(handlerDur) as handlerMs
  by traceId
| fields concat("lambda=", lambdaMs, "ms | http=", httpMs, "ms | handler=", handlerMs, "ms") as spanDetail
| display traceId, startTime, uri, query, command, httpStatus, errors, errorMsg, spans, totalMs, spanDetail
| sort startTime desc
| limit 50
```

- **Errors only**: insert `| filter errors > 0` (or `| filter errors > 0 or httpStatus >= 400`) right after `by traceId`.
- **Hide static/Swagger noise**: insert `| filter ispresent(query) or ispresent(command) or errors > 0` right after `by traceId`.
