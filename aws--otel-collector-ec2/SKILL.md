---
name: aws--otel-collector-ec2
description: >-
  Provision and configure a self-hosted OpenTelemetry Collector and Jaeger on a
  low-cost EC2 instance (t4g.micro, standard AL2023 ARM64) using AWS CDK, SSM
  Session Manager (no SSH port 22), Docker Compose v2, and either public Caddy
  HTTPS with Bearer token auth (for non-VPC Lambdas) or private VPC port 4318
  (for EC2/ECS/VPC-attached Lambdas). Use when the user asks to set up a
  self-hosted OTel Collector / Jaeger EC2 stack, add an OtelCollectorStack in
  CDK, configure SSM Remote-SSH to an EC2 collector, or put Caddy Bearer auth
  in front of OpenTelemetry ingestion. Pairs with spring--apply-opentelemetry
  for the Spring Boot application side.
---

# AWS Self-Hosted OpenTelemetry Collector + Jaeger on EC2

Repeatable end-to-end blueprint for deploying `otel/opentelemetry-collector-contrib` and `jaegertracing/all-in-one` on a single `t4g.micro` EC2 instance with zero SSH port `22`, zero NAT Gateway cost, and local Jaeger UI access via SSM port forwarding.

For the **Spring Boot 4 application side** (`FallbackSpanExporter`, `@Observed`, `CUSTOM_OTEL_AUTH_TOKEN`, Lambda `forceFlush()`), pair this skill with `spring--apply-opentelemetry`.

## Templates in This Skill

- `templates/otel-collector-stack.ts` — AWS CDK stack (default VPC, `AmazonSSMManagedInstanceCore`, standard AL2023 ARM64 + `userData` for Docker/Compose v2/swap, Elastic IP, optional Route 53 `A` record, explicit private method parameters)
- `templates/otel-collector-config.yml` — `memory_limiter`, `tail_sampling` (100% errors, 10% healthy, `10s` wait), `batch`, `otlp/jaeger`
- `templates/docker-compose.yml` — Jaeger (Badger persistence, `127.0.0.1:16686:16686`), `otel-collector-contrib`, and optional `caddy`
- `templates/Caddyfile` — Automatic Let's Encrypt HTTPS, unauthenticated `/health` (`200 ok`), `Authorization: Bearer <token>` on `/v1/traces`, `401` otherwise

## Step 0: Gather Required Inputs (Ask Only for What Is Missing)

Check the current workspace first (e.g., look for `cdk.json`, `config/dev.ts`, `serverless.yml`). Then ask the user **only** for inputs that cannot be detected:

1. **CDK project path** — auto-detect if `cdk.json` is in the workspace or a direct subfolder; otherwise ask.
2. **Ingestion mode**:
   - `caddy-https` — opens TCP `80` and `443` only; Caddy terminates TLS and checks `Authorization: Bearer <token>` (recommended for **non-VPC Lambdas**).
   - `private-vpc` — keeps `80`/`443` closed and opens TCP `4318` (and optional `4317`) only to a trusted Security Group ID or private VPC CIDR (recommended for **EC2, ECS, or VPC-attached Lambdas**).
3. **DNS** *(required only for `caddy-https`)*: Route 53 hosted zone domain name (e.g., `example.com`) and record name (e.g., `comment-otel`).
4. **Allowed source** *(required only for `private-vpc`)*: sender Security Group ID (`sg-...`) or private CIDR (`10.0.0.0/16`). Never allow `0.0.0.0/0` on unauthenticated `4318`/`4317`.
5. **Spring Boot sender project check** — detect whether a Spring Boot project (`pom.xml` / `application.yml`) is present in the workspace:
   - If **no Spring Boot project is provided or found**, ask the user for its path (or whether they want to wire the sender later) and offer to run `/spring--apply-opentelemetry` on it.
   - If a Spring Boot project **is** found, check whether `OtelFallbackConfig` and `custom-otlp-auth-token` (`CUSTOM_OTEL_AUTH_TOKEN`) are already present. If missing, ask the user if they want to invoke `/spring--apply-opentelemetry` before Step 5.
6. **Optional overrides** (use defaults unless user specifies otherwise):
   - AWS region (default: match `config/dev.ts` `env.region`, or ask)
   - Stage (default: `dev`)
   - Project brand prefix for `CfnOutput` keys (default: derive from `config.tags.Project`)
   - Instance sizing (default: `t4g.micro`, `20` GiB `gp3`, `2` GiB swap)

## Step 1: Add Config and `OtelCollectorStack` to CDK

1. Add `IOtelCollectorConfig` and `provisioning.otelCollector` to `config/<stage>.ts`:
   ```ts
   export type IOtelCollectorConfig = {
     instanceType: string;
     rootVolumeSizeGiB: number;
     swapSizeGiB: number;
     hostedZoneDomainName?: string;
     recordName?: string;
     enableCaddyHttps: boolean;
     allowedOtlpCidrs: string[];
     allowedOtlpSecurityGroupIds?: string[];
     allowedJaegerUiCidrs: string[];
   };
   ```
2. Copy `templates/otel-collector-stack.ts` into `<cdk>/lib/stacks/otel-collector-stack.ts`, replacing `<BrandPrefix>` with the project's alphanumeric TitleCase prefix.
3. Follow these non-negotiable stack rules:
   - Unpack and validate `config.provisioning?.otelCollector` once in the constructor; pass **explicit parameters** to each private method (never pass the entire `config` object into every method).
   - Use **standard Amazon Linux 2023 ARM64** (`ec2.MachineImage.latestAmazonLinux2023({ cpuType: ec2.AmazonLinuxCpuType.ARM_64 })`), **not** the ECS-Optimized AMI (whose 30 GiB snapshot rejects 20 GiB volumes and adds unneeded ECS agent memory overhead).
   - Reuse the account's default VPC via `ec2.Vpc.fromLookup(this, 'OtelCollectorDefaultVpc', { isDefault: true })`.
   - Attach `AmazonSSMManagedInstanceCore` to `createEc2InstanceRole()` (`assumedBy: new iam.ServicePrincipal('ec2.amazonaws.com')`).
   - **No apostrophes** in EC2 Security Group rule descriptions (AWS rejects `'`; write `Lets Encrypt`, never `Let's Encrypt`).
   - Keep TCP `22` and `16686` closed.
   - Use `ec2.CfnEIP` + `ec2.CfnEIPAssociation` so the public IP stays stable across stop/start cycles (for `caddy-https` / Route 53).
4. Register `OtelCollectorStack-${stage}` in `<cdk>/bin/`.
5. Add unit tests verifying:
   - `AWS::EC2::VPC` count is `0`
   - `AmazonSSMManagedInstanceCore` is attached to the EC2 role
   - `t4g.micro` + `20` GiB `gp3` root volume
   - TCP `22` and `16686` are never opened
   - For `caddy-https`: TCP `80`/`443` opened, `4317`/`4318` closed, `CfnEIP` + `ARecord` created

## Step 2: Build, Test, and Confirm Before Deploying

```bash
cd <cdk>
yarn build && yarn test
yarn synth:dev
```

Do **not** deploy automatically unless the user explicitly asks to deploy. When deployed, record `InstanceId`, `PrivateIp`, and `ElasticIp` from the stack outputs.

## Step 3: Guide SSM & VS Code Remote-SSH Setup

1. Ensure Session Manager plugin is installed on macOS:
   ```bash
   brew install --cask session-manager-plugin
   ```
2. Connect via SSM:
   ```bash
   aws ssm start-session --target <instance-id> --region <region>
   ```
   SSM logs in as `ssm-user`, and `/home/ec2-user` is mode `700` — use `sudo` or `sudo su - ec2-user`.
3. For VS Code Remote-SSH, generate a key pair locally (no need to copy anything into `/home/ec2-user/.ssh/authorized_keys` when using EC2 Instance Connect):
   ```bash
   ssh-keygen -t ed25519 -f ~/.ssh/otel_collector_ed25519 -C "otel-collector"
   ```
4. Grant `ec2-user` ownership of `/opt/otel` on the EC2 instance (inside the SSM session):
   ```bash
   sudo chown -R ec2-user:ec2-user /opt/otel
   ```
5. Add `~/.ssh/config` on the local machine (pairing EC2 Instance Connect with `AWS-StartSSHSession`; requires `ec2-instance-connect:SendSSHPublicKey` alongside `ssm:StartSession` in the caller's IAM policy):
   ```sshconfig
   Host otel-collector
       HostName <instance-id>
       User ec2-user
       IdentityFile ~/.ssh/otel_collector_ed25519
       IdentitiesOnly yes
       ProxyCommand sh -c "aws ec2-instance-connect send-ssh-public-key --region <region> --instance-id %h --instance-os-user %r --ssh-public-key file://~/.ssh/otel_collector_ed25519.pub && aws ssm start-session --target %h --region <region> --document-name AWS-StartSSHSession --parameters 'portNumber=%p'"
   ```

## Step 4: Deploy Collector, Jaeger, and (Optional) Caddy in `/opt/otel`

1. Verify `userData` completed:
   ```bash
   docker --version && docker compose version && free -h
   ```
2. Copy `templates/otel-collector-config.yml` and `templates/docker-compose.yml` to `/opt/otel/`.
   - **If `caddy-https`:** also copy `templates/Caddyfile`, generate a strong token (`openssl rand -hex 32`), replace `<domain>` and `<your-secret-token>`, keep `otel-collector` ports unexposed on the host.
   - **If `private-vpc`:** remove the `caddy` service from `docker-compose.yml` and publish `"4318:4318"` (and `"4317:4317"` if using gRPC) on `otel-collector`.
3. Start and verify:
   ```bash
   cd /opt/otel
   docker compose up -d
   docker compose ps
   docker compose logs -f --tail=50
   ```
   Confirm `otel-collector` logs `Everything is ready. Begin running and processing data.`.
4. Reload commands after edits:
   ```bash
   docker compose restart otel-collector
   docker compose exec caddy caddy reload --config /etc/caddy/Caddyfile
   ```

## Step 5: Wire the Sender Application

If the Spring Boot sender project has not been provided yet or is missing `OtelFallbackConfig` / `CUSTOM_OTEL_AUTH_TOKEN`, **stop and ask the user** whether to invoke `/spring--apply-opentelemetry` on that project first.

Once `spring--apply-opentelemetry` is applied, set environment variables:

- **`caddy-https` (non-VPC Lambda):**
  ```yaml
  CUSTOM_OTLP_EXPORT_ENABLED: "true"
  CUSTOM_OTEL_TRACES_ENDPOINT: "https://<recordName>.<hostedZoneDomainName>/v1/traces"
  CUSTOM_OTEL_AUTH_TOKEN: ${env:CUSTOM_OTEL_AUTH_TOKEN, ""}
  ```
- **`private-vpc` (EC2 / ECS / VPC-attached Lambda):**
  ```yaml
  CUSTOM_OTLP_EXPORT_ENABLED: "true"
  CUSTOM_OTEL_TRACES_ENDPOINT: "http://<ec2-private-ip>:4318/v1/traces"
  CUSTOM_OTEL_AUTH_TOKEN: ""
  ```
  Note: an EC2 instance's private IP stays fixed across reboots and stop/start cycles and only changes if terminated and replaced.

Never commit a real `CUSTOM_OTEL_AUTH_TOKEN` to Git — pass it via environment or AWS SSM Parameter Store.

## Step 6: Open Jaeger UI Locally via SSM Port Forwarding

```bash
aws ssm start-session \
  --target <instance-id> \
  --region <region> \
  --document-name AWS-StartPortForwardingSession \
  --parameters '{"portNumber":["16686"],"localPortNumber":["16686"]}'
```

Open `http://localhost:16686`.

## Known Pitfalls & Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| `Volume of size 20GB is smaller than snapshot ... expect size >= 30GB` | ECS-Optimized AL2023 ARM64 AMI requires >= 30 GiB | Switch to standard AL2023 ARM64 + install Docker/Compose v2 in `userData` |
| `Invalid rule description` on Security Group | Apostrophe `'` in description (e.g. `Let's Encrypt`) | Remove apostrophes (`Lets Encrypt`) |
| `sh: cd: ec2-user: Permission denied` | SSM logs in as `ssm-user`; `/home/ec2-user` is mode `700` | Use `sudo` or `sudo su - ec2-user` |
| `Permission denied (publickey)` | Missing `ec2-instance-connect:SendSSHPublicKey` IAM permission, wrong `User`, or (if using static `authorized_keys`) a malformed/private key pasted into `authorized_keys` | Confirm the caller IAM policy allows `ec2-instance-connect:SendSSHPublicKey`, `User` is `ec2-user`, and `ProxyCommand` calls `send-ssh-public-key` before `start-session` |
| `dial tcp ...:4317: operation was canceled` | Startup race (`depends_on` does not wait for Jaeger port) or Badger volume UID mismatch | Confirm `jaeger` is `Up`; if crashing on permissions run `sudo chown -R 10001:10001 /opt/otel/jaeger-data && docker compose restart jaeger otel-collector` |
| No traces in Jaeger after deploying Lambda | `CUSTOM_OTLP_EXPORT_ENABLED` still `"false"`, or `tail_sampling` (`10s` wait, 10% healthy) dropped a single test call | Set `CUSTOM_OTLP_EXPORT_ENABLED: "true"`, redeploy, hit endpoint multiple times (or trigger an error), wait >10s, refresh Jaeger |
| `batch processor is deprecated` warning | `otelcol-contrib` `v0.167+` warning | Harmless; traces still export normally |
