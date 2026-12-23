# CloudWatch Transaction Search & IAM Reference

## One-Time Console Setup

Per AWS account & region: open **CloudWatch → Application Signals (APM) → Transaction Search** and enable span ingestion into `aws/spans` (30-day default retention).

## Developer / Operator IAM Policies

- **Full control:** `CloudWatchFullAccessV2` + `CloudWatchApplicationSignalsFullAccess` + `AWSXrayFullAccess`
- **Read-only:** `CloudWatchReadOnlyAccess` + `CloudWatchApplicationSignalsReadOnlyAccess` + `AWSXRayReadOnlyAccess`

## Trace Breakdown Query (Logs Insights QL on `aws/spans`)

Use `latest(...)` / `earliest(...)` for string fields (`max(...)` only works reliably on numbers). Click any underlined `traceId` link (not the row-expand arrow) to open the full span waterfall.

> **Note:** `<service-name>-<stage>` comes from `spring.application.name` in `application-{dev,prod}.yml` (not `OTEL_SERVICE_NAME` on Spring Boot `4.0.x`). Without the `AWSOpenTelemetryDistroJava` Lambda layer, the outer `<service-name>-<stage>-api` Lambda segment is emitted under its own service name, so `lambdaMs` will be `0` when filtering strictly on `<service-name>-<stage>`.

```sql
filterIndex @data_format = 'AWS-OTEL-TRACE-V1'
| filter resource.attributes.service.name = "<service-name>-<stage>"
| fields (name = "<service-name>-<stage>-api") * durationNano / 1000000 as lambdaDur,
         ispresent(attributes.uri) * durationNano / 1000000 as httpDur,
         (ispresent(attributes.query) or ispresent(attributes.command)) * durationNano / 1000000 as handlerDur
| stats min(@timestamp) as startTime,
        latest(attributes.uri) as uri,
        earliest(attributes.query) as query,
        earliest(attributes.command) as entryCmd,
        latest(attributes.command) as lastCmd,
        latest(attributes.status) as httpStatus,
        sum(status.code = "ERROR") as errors,
        latest(status.message) as errorMsg,
        count() as spans,
        max(durationNano) / 1000000 as totalMs,
        max(lambdaDur) as lambdaMs,
        max(httpDur) as httpMs,
        max(handlerDur) as handlerMs
  by traceId
| filter ispresent(query) or ispresent(entryCmd) or errors > 0
| fields concat("lambda=", lambdaMs, "ms | http=", httpMs, "ms | handler=", handlerMs, "ms") as spanDetail
| display traceId, startTime, uri, query, entryCmd, lastCmd, httpStatus, errors, errorMsg, spans, totalMs, spanDetail
| sort startTime desc
| limit 50
```

## Filter Variations

- **Errors only:** `| filter errors > 0 or httpStatus >= 400`
- **All requests (including preflight/Swagger):** remove `| filter ispresent(query) or ispresent(entryCmd) or errors > 0`
