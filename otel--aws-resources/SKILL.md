---
name: otel--aws-resources
description: >-
  Provision the AWS-side OpenTelemetry resources with AWS CDK (TypeScript):
  (1) grant a service's Lambda/EC2 IAM role X-Ray OTLP traces and CloudWatch
  Logs (`aws/spans:*`) fallback permissions via a service-scoped
  OtelTracingStack, and (2) provision a shared self-hosted OTel Collector +
  Jaeger EC2 instance (t4g.micro, AL2023 ARM64, one-shot userData running
  Docker Compose v2, SSM enabled with no SSH port 22) in `private-vpc` mode
  (TCP 4318 from sender Security Group IDs) or `caddy-https` mode (Elastic IP,
  Route 53 A record, Caddy TLS + Bearer auth). Use when the user asks to set up
  AWS OTel resources, grant X-Ray/CloudWatch trace permissions, or create a
  self-hosted OTel Collector + Jaeger EC2 host. Pairs with `otel--spring` for
  the Spring Boot application side.
---

# OTel AWS Resources (X-Ray / CloudWatch IAM + Collector/Jaeger EC2)

Covers both AWS CDK pieces needed for fallbackable OpenTelemetry tracing:

1. **Per-service IAM & Log Group (`OtelTracingStack`)** — stays inside each service's own CDK app (`hkev-ticket-system/`, `esales/`, etc.) so apps remain independent.
2. **Shared Collector + Jaeger EC2 (`OtelCollectorStack`)** — lives in a shared CDK project (e.g. `observability/`), bootstrapping Docker Compose v2 **one-shot in `userData`** (no manual SSM config editing needed) while keeping `AmazonSSMManagedInstanceCore` attached for debugging and Jaeger UI port forwarding.

For the **Spring Boot application side**, pair this skill with `otel--spring`.

## Step 0: Gather Required Inputs (Ask Only for What Is Missing)

Check the workspace first (`cdk.json`, `config/dev.ts`, `config/prod.ts`), then ask only for what cannot be detected:

1. **Which resource(s) to create**:
   - `OtelTracingStack` (per-service X-Ray + CloudWatch log group & IAM policy)
   - `OtelCollectorStack` (shared OTel Collector + Jaeger EC2)
   - Both
2. **VPC & subnet**:
   - Reuse existing VPC (`vpcId`) when the account has no default VPC, otherwise `isDefault: true`.
   - For `private-vpc` EC2 with free Docker pulls & SSM updates, place the EC2 in a public subnet (IGW route, no EIP, no ports `80`/`443` open) or a private subnet (uses existing NAT Gateway).
3. **Ingestion mode** *(for `OtelCollectorStack`)*:
   - `private-vpc` *(recommended when all senders are inside the VPC)* — no EIP, no Route 53, no Caddy, no Bearer token; opens **TCP `4318` only** from explicit sender Security Group IDs (or private CIDRs).
   - `caddy-https` *(for non-VPC Lambdas)* — opens TCP `80`/`443` only, creates Elastic IP + Route 53 `A` record, requires hosted zone domain name and record name.
4. **Optional overrides**: AWS region, stage (`dev` default), instance type (`t4g.micro`), root volume (`20`–`50` GiB `gp3`), swap (`2` GiB).

## Part A: Per-Service `OtelTracingStack` (X-Ray + CloudWatch Logs)

Keep this stack inside the **service's own CDK app** (do not move it into `observability/`):

- Create a retained CloudWatch Log Group (`/<service>/<stage>/otel-logs`, `RemovalPolicy.RETAIN`).
- Attach an inline IAM policy to the service's Lambda execution role (or EC2 instance role):
  - **X-Ray OTLP:** `xray:PutTraceSegments`, `xray:PutTelemetryRecords`, `xray:GetSamplingRules`, `xray:GetSamplingTargets`, `xray:GetSamplingStatisticSummaries` on `*`.
  - **CloudWatch Logs:** `logs:CreateLogStream`, `logs:PutLogEvents`, `logs:DescribeLogStreams` on the service log group, `<logGroupArn>:*`, and `arn:aws:logs:<region>:<account>:log-group:aws/spans:*`.
- Output: `OtlpTracesEndpoint` (`https://xray.<region>.amazonaws.com/v1/traces`), `OtlpLogsEndpoint`, `OtlpLogGroupName`, `OtelTracingPolicyName`.
- **VPC-attached Lambdas (Serverless Framework):** if the service repo adds `provider.vpc`, its GitHub Actions deploy role also needs:
  - `iam:AttachRolePolicy` and `iam:DetachRolePolicy` (scoped to the Lambda execution role, because Serverless attaches `AWSLambdaVPCAccessExecutionRole`).
  - `ec2:DescribeVpcs`, `ec2:DescribeSubnets`, `ec2:DescribeSecurityGroups`, `ec2:DescribeNetworkInterfaces`.

## Part B: Shared `OtelCollectorStack` (EC2 + Jaeger + One-Shot `userData`)

Follow `/aws--cdk-project-style` conventions (`observability/` project layout, `imports` vs `provisioning`, explicit private methods, alphanumeric TitleCase `CfnOutput` keys).

### Non-Negotiable Stack Rules
- Use **standard Amazon Linux 2023 ARM64** (`ec2.MachineImage.latestAmazonLinux2023({ cpuType: ec2.AmazonLinuxCpuType.ARM_64 })`), **not** the ECS-Optimized AMI (30 GiB snapshot minimum + unused agent overhead).
- Attach `AmazonSSMManagedInstanceCore` **and `CloudWatchAgentServerPolicy`** to the EC2 role (no SSH port `22`, no `16686` open publicly).
- **No apostrophes** in Security Group rule descriptions (AWS rejects `'`; write `Lets Encrypt`).
- **One-shot `userData`**: read `docker/otel-collector-config.yml`, `docker/docker-compose.yml`, and `docker/amazon-cloudwatch-agent.json` from disk and embed them via single-quoted heredocs (`cat <<'EOF' > ...`):
  - Create swapfile (`swapSizeGiB`), install `docker`, `amazon-cloudwatch-agent`, and Docker Compose v2 (`docker-compose-linux-aarch64`).
  - Pre-create `/opt/otel/jaeger-data` owned by `10001:10001` (prevents Jaeger Badger permission crashes).
  - Set `BADGER_SPAN_STORE_TTL=2160h` (90 days) on the `jaeger` service in `docker/docker-compose.yml` (Jaeger's Badger default is only `72h`).
  - Run `chown -R ec2-user:ec2-user /opt/otel` (then `chown -R 10001:10001 /opt/otel/jaeger-data`).
  - Run `cd /opt/otel && /usr/local/lib/docker/cli-plugins/docker-compose up -d`.
  - Write `/opt/aws/amazon-cloudwatch-agent/etc/amazon-cloudwatch-agent.json` (`mem_used_percent`, `swap_used_percent`, `disk.used_percent` on `/`, `60s` interval, namespace `CWAgent`) and start via `/opt/aws/amazon-cloudwatch-agent/bin/amazon-cloudwatch-agent-ctl -a fetch-config -m ec2 -s -c file:/opt/aws/amazon-cloudwatch-agent/etc/amazon-cloudwatch-agent.json` (auto-starts on reboot).
- **Mode-specific resources**:
  - `private-vpc`: no `CfnEIP`, no `CfnEIPAssociation`, no Route 53 `ARecord`, no Caddy; publish `"4318:4318"` on `otel-collector`; open TCP `4318` only from `allowedOtlpSecurityGroupIds` / `allowedOtlpCidrs`.
  - `caddy-https`: create `CfnEIP` + `CfnEIPAssociation` + Route 53 `ARecord`; open TCP `80`/`443` only; keep `4318` unexposed on host.

### Required Outputs
Always output both created and associated identifiers:
- `InstanceId`, `PrivateIp`, `OtlpTracesEndpoint` (`http://<private-ip>:4318/v1/traces`)
- `SecurityGroupId`, `VpcId`, `SubnetId`, `AllowedSecurityGroupIds`
- When `caddy-https`: `ElasticIp`, `ElasticIpAllocationId`

### Verification & Deploy Safety
```bash
yarn build && yarn test
yarn synth:dev
```
- **Never deploy or destroy automatically** — wait for explicit user confirmation.
- Before running `yarn destroy:<stage>`, use `/aws--list-stack-resources` to preview every resource in the stack.

## Open Jaeger UI Locally (SSM Port Forwarding)

```bash
aws ssm start-session \
  --target <instance-id> \
  --region <region> \
  --document-name AWS-StartPortForwardingSession \
  --parameters '{"portNumber":["16686"],"localPortNumber":["16686"]}'
```

Open `http://localhost:16686`. *(Note: `tail_sampling` waits `10s` and keeps `100%` of errors / `10%` of healthy traces — hit an endpoint multiple times or trigger an error, wait >10s, and refresh.)*
