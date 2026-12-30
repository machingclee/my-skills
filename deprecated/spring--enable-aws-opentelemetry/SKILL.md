---
name: spring--enable-aws-opentelemetry
description: >-
  Enable AWS CloudWatch Transaction Search (aws/spans log group indexing) in an
  AWS account and region via the AWS CLI so OpenTelemetry traces from Spring Boot
  4 / AWS Lambda services are ingested and searchable. Use when the user asks to
  enable CloudWatch Transaction Search, create/enable the aws/spans log group for
  OTel, prepare an AWS account/region before sending OTel traces, or run
  update-trace-segment-destination / TransactionSearchXRayAccess.
---

# Enable AWS CloudWatch Transaction Search (OpenTelemetry)

One-time setup **per AWS account and region** before sending OpenTelemetry traces from Spring Boot 4 / Lambda services to CloudWatch (`https://xray.<region>.amazonaws.com/v1/traces`).

Once enabled, CloudWatch automatically creates and indexes OpenTelemetry spans in the `aws/spans` log group. For wiring OpenTelemetry into the Spring Boot application itself (fallbackable OTLP exporter, `@Observed`, CDK IAM policy / `OtelTracingStack`), use the `spring--apply-opentelemetry` skill.

## Prerequisites

- AWS CLI configured with credentials that have permissions for `logs:PutResourcePolicy`, `xray:UpdateTraceSegmentDestination`, `xray:UpdateIndexingRule`, and `xray:GetTraceSegmentDestination`.
- Target `REGION` (must match the Lambda / service region, e.g. `ap-east-1`, `ap-northeast-1`).
- Target `ACCOUNT_ID` (resolve automatically with `aws sts get-caller-identity --query Account --output text`).

## Step 1: Create the CloudWatch Logs Resource Policy

Grants `xray.amazonaws.com` permission to write span events to `aws/spans` and `/aws/application-signals/data`.

```bash
REGION="<region>"
ACCOUNT_ID="$(aws sts get-caller-identity --query Account --output text)"

aws logs put-resource-policy \
  --region "$REGION" \
  --policy-name "TransactionSearchXRayAccess" \
  --policy-document "{
    \"Version\": \"2012-10-17\",
    \"Statement\": [
      {
        \"Sid\": \"TransactionSearchXRayAccess\",
        \"Effect\": \"Allow\",
        \"Principal\": { \"Service\": \"xray.amazonaws.com\" },
        \"Action\": \"logs:PutLogEvents\",
        \"Resource\": [
          \"arn:aws:logs:${REGION}:${ACCOUNT_ID}:log-group:aws/spans:*\",
          \"arn:aws:logs:${REGION}:${ACCOUNT_ID}:log-group:/aws/application-signals/data:*\"
        ],
        \"Condition\": {
          \"ArnLike\": { \"aws:SourceArn\": \"arn:aws:xray:${REGION}:${ACCOUNT_ID}:*\" },
          \"StringEquals\": { \"aws:SourceAccount\": \"${ACCOUNT_ID}\" }
        }
      }
    ]
  }"
```

## Step 2: Switch the Trace Segment Destination to `CloudWatchLogs`

```bash
aws xray update-trace-segment-destination \
  --region "$REGION" \
  --destination CloudWatchLogs
```

*(Optional)* To encrypt the `aws/spans` log group with a custom KMS key:

```bash
aws xray update-trace-segment-destination \
  --region "$REGION" \
  --destination CloudWatchLogs \
  --cloud-watch-logs-configuration '{"SpansLogGroupKmsKeyId": "arn:aws:kms:<region>:<account-id>:key/<key-id>"}'
```

## Step 3 (Optional): Set the Span Indexing Percentage

Controls what percentage of spans are indexed for Transaction Search (adjust downward in high-traffic environments to reduce CloudWatch Logs ingestion cost):

```bash
aws xray update-indexing-rule \
  --region "$REGION" \
  --name "Default" \
  --rule '{"Probabilistic": {"DesiredSamplingPercentage": 100}}'
```

## Step 4: Verify

```bash
aws xray get-trace-segment-destination --region "$REGION"
```

Confirm the output contains:
- `"Destination": "CloudWatchLogs"`
- `"Status": "ACTIVE"`

## Notes

- Transaction Search is enabled **once per account and region**; do not re-create the policy per service.
- Each individual Lambda / EC2 service still needs its own execution role permissions (`xray:PutTraceSegments`, `xray:PutTelemetryRecords`, `xray:GetSamplingRules`, `xray:GetSamplingTargets`, `xray:GetSamplingStatisticSummaries`, and `logs:PutLogEvents` / `logs:CreateLogStream` / `logs:DescribeLogStreams` on `aws/spans:*` and any custom OTLP log group) — see `spring--apply-opentelemetry`'s `templates/otel-tracing-stack.ts`.
