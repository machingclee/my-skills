---
name: aws--cdk-project-style
description: >-
  House style and architecture blueprint for TypeScript AWS CDK v2 projects
  (modeled after HKEV-AWS-CDK: common/, esales/, hkev-ticket-system/, ecapi3/, ecgo/).
  Covers directory layout, typed stage configs (dev/prod/optional global) with
  `imports` vs `provisioning`, `getConfig`/`isStage`/`createSharedTags`, centralized
  CloudFormation export names, `bin/` stage validation and orchestration,
  stack constructor sequencing with one private method per resource, reusable
  constructs grouped by AWS service, `CfnOutput` rules (alphanumeric TitleCase keys,
  runtime facts only), Yarn stage scripts, `DeepPartial`, `CdkUtil`, and resource
  import/orphan workflows. Use when scaffolding a new CDK project, adding stacks,
  organizing constructs, writing stage configs, or reviewing CDK structure.
---

# AWS CDK Project Style

Canonical TypeScript AWS CDK v2 project layout and conventions abstracted from `HKEV-AWS-CDK` (`common/`, `esales/`, `hkev-ticket-system/`, `ecapi3/`, `ecgo/`).

## 1. Directory Layout

Single-app project (or one subfolder per service in a multi-app CDK repo, with an optional `common/` app for shared/account-global resources):

```text
<project>/
├── bin/
│   └── <project>.ts              # Entry point: validate stage, load config, instantiate stacks
├── config/
│   ├── dev.ts                    # Canonical config shape (exported type) + dev values
│   ├── prod.ts                   # Typed with DeepPartial<ProjectConfig> or full ProjectConfig
│   ├── global.ts                 # Optional (account-wide IAM like GitHub OIDC only)
│   ├── getConfig.ts              # DeployStage, getConfig(), isStage(), createSharedTags()
│   └── getCloudFormationExports.ts # Optional: shared export names in one place
├── lib/
│   ├── constructs/               # Reusable constructs grouped by AWS service
│   │   ├── bucket/
│   │   ├── cloudfront/
│   │   ├── dynamodb/
│   │   ├── ec2/
│   │   ├── iam/
│   │   └── route53/
│   └── stacks/                   # One file per logical stack (kebab-case)
│       └── <feature>-stack.ts
├── types/
│   └── DeepPartial.ts
├── util/
│   └── CdkUtil.ts                # Optional shared CDK/AWS lookup helpers
├── test/
│   └── <project>.test.ts
├── cdk.json
├── jest.config.js
├── package.json
└── tsconfig.json
```

Use **Yarn** for dependency management and scripts. Use `npx aws-cdk@2 init app --language typescript` when initializing in an empty directory (or create the files directly).

## 2. `package.json` Scripts

Provide explicit stage-scoped scripts with consistent aliases (`validate:*`, `plan:*`, `apply:*`):

```json
{
  "scripts": {
    "build": "tsc -p tsconfig.json",
    "watch": "tsc -p tsconfig.json -w",
    "test": "jest",
    "list:dev": "cdk list -c stage=dev",
    "list:prod": "cdk list -c stage=prod",
    "synth:dev": "cdk synth -c stage=dev",
    "synth:prod": "cdk synth -c stage=prod",
    "validate:dev": "yarn synth:dev",
    "validate:prod": "yarn synth:prod",
    "diff:dev": "cdk diff -c stage=dev",
    "diff:prod": "cdk diff -c stage=prod",
    "plan:dev": "yarn diff:dev",
    "plan:prod": "yarn diff:prod",
    "deploy:dev": "cdk deploy --require-approval never -c stage=dev",
    "deploy:prod": "cdk deploy --require-approval never -c stage=prod",
    "apply:dev": "yarn deploy:dev",
    "apply:prod": "yarn deploy:prod",
    "destroy:dev": "cdk destroy -c stage=dev",
    "destroy:prod": "cdk destroy -c stage=prod"
  }
}
```

If the project has account-wide IAM stacks (e.g. GitHub OIDC provider), add a `global` stage and matching `*:global` scripts.

## 3. Typed Stage Configuration (`config/` + `types/DeepPartial.ts`)

### `types/DeepPartial.ts`

```ts
export type DeepPartial<T> = T extends Array<infer U>
  ? Array<DeepPartial<U>>
  : T extends object
  ? { [K in keyof T]?: DeepPartial<T[K]> }
  : T;
```

### `config/dev.ts` (and `config/prod.ts`)

Separate **existing resources to import** from **new resources this app provisions**:

```ts
import { DeepPartial } from '../types/DeepPartial';

export const config = {
  tags: {
    Project: '<ProjectName>',
    Stage: 'dev',
    Repo: '<repo-name>',
  },
  env: {
    region: '<aws-region>',
  },
  imports: {
    // Existing VPC, subnets, SGs, EIPs, Lambda roles, buckets, etc.
  },
  provisioning: {
    // Config for resources owned and created by this CDK app.
  },
};

export type ProjectConfig = DeepPartial<typeof config>;
```

### `config/getConfig.ts`

Keep stage typing, lookup, guard, and shared tag application together:

```ts
import * as cdk from 'aws-cdk-lib';
import type { ProjectConfig } from './dev';
import { config as devConfig } from './dev';
import { config as prodConfig } from './prod';

export type { ProjectConfig };
export type DeployStage = 'dev' | 'prod'; // add 'global' when needed

const configs = {
  dev: devConfig,
  prod: prodConfig,
} as const satisfies Record<DeployStage, ProjectConfig>;

export function getConfig(stage: DeployStage): ProjectConfig {
  return configs[stage];
}

export function isStage(value: string): value is DeployStage {
  return value === 'dev' || value === 'prod';
}

export const createSharedTags = (stack: cdk.Stack, stage: DeployStage) => {
  const tags = configs[stage].tags;
  if (!tags) {
    return;
  }
  Object.entries(tags).forEach(([tagName, tagValue]) => {
    if (tagValue !== undefined) {
      cdk.Tags.of(stack).add(tagName, tagValue);
    }
  });
};
```

### `config/getCloudFormationExports.ts` (Cross-Stack Exports)

When multiple stacks communicate via CloudFormation exports, define **all** export names in one place so producers and consumers never drift:

```ts
import type { DeployStage } from './getConfig';

export function getSharedExports(stage: DeployStage) {
  return {
    albArn: `<Project>ApplicationLoadBalancerArn-${stage}`,
    albHttpsListenerArn: `<Project>ApplicationLoadBalancerHttpsListenerArn-${stage}`,
    albSecurityGroupId: `<Project>ApplicationLoadBalancerSecurityGroupId-${stage}`,
  };
}
```

## 4. App Entry Point (`bin/<project>.ts`)

1. Validate `stage` from CDK context (`-c stage=...`), `process.env.STAGE`, defaulting to `'dev'`.
2. Load `config = getConfig(stage)` and assert `config.env?.region` is set.
3. Build `env = { account: process.env.CDK_DEFAULT_ACCOUNT, region: config.env.region }`.
4. Instantiate stacks with `<StackName>-${stage}` (except `global` stacks like `GithubOidcStack`, which are account-wide singletons).
5. Group stage-specific stacks inside `devOnlyResources()` / `prodOnlyResources()` helpers.
6. Use explicit `addDependency(...)` when one stack consumes another's exports — reverse the dependency order when disabling/tearing down via an `isEnabled` flag so CloudFormation deletes dependents first.

```ts
#!/usr/bin/env node
import 'source-map-support/register';
import * as cdk from 'aws-cdk-lib';
import { getConfig, isStage } from '../config/getConfig';
import { CoreStack } from '../lib/stacks/core-stack';

const app = new cdk.App();

const stageRaw = (app.node.tryGetContext('stage') as string) || process.env.STAGE || 'dev';
if (!isStage(stageRaw)) {
  throw new Error(`Unknown stage '${stageRaw}'. Expected 'dev' | 'prod'.`);
}
const stage = stageRaw;
const config = getConfig(stage);

if (!config.env?.region) {
  throw new Error('Please specify a region in config.env.region');
}

const env = {
  account: process.env.CDK_DEFAULT_ACCOUNT,
  region: config.env.region,
};

new CoreStack(app, `CoreStack-${stage}`, {
  stage,
  config,
  env,
});
```

## 5. Stack Class Style (`lib/stacks/*-stack.ts`)

### Constructor = Orchestrator Only

A stack constructor must **only** sequence calls in dependency order — never construct AWS resources inline:

```ts
export interface ImageUploadStackProps extends cdk.StackProps {
  stage: DeployStage;
  config: ProjectConfig;
}

export class ImageUploadStack extends cdk.Stack {
  public readonly bucket: s3.Bucket;

  constructor(scope: Construct, id: string, props: ImageUploadStackProps) {
    super(scope, id, props);
    const { stage, config } = props;

    cdk.Tags.of(this).add('stack', `<Project> Image Upload - ${stage}`);
    createSharedTags(this, stage);

    this.bucket = this.createFilesBucket(config);
    this.grantApiUploadAccess(this.bucket, config);
    this.createOutputs(this.bucket);
  }
}
```

### One Private Method per Logical Unit

- One construct per private method (a bucket, a bucket import, a distribution, a Route 53 record, a policy, a grant).
- Name each method for the action: `create…`, `import…`, `associate…`, `grant…`.
- Validate required config fields inside the method and throw a clear error mentioning the config file when missing.
- Type the config parameter with the project's config type (`ProjectConfig`), not an inline structural type.
- Take upstream constructs as arguments and return the created construct.
- When editing an existing stack, add a new private method called from the constructor — do not rewrite unrelated methods.

### Reusable Constructs (`lib/constructs/<service>/`)

- Put reusable or multi-resource building blocks under `lib/constructs/<aws-service>/`.
- Keep stateful resources (DynamoDB tables, S3 buckets, OIDC providers, log groups) configured with `removalPolicy: cdk.RemovalPolicy.RETAIN`.

## 6. `cdk.CfnOutput` Rules

1. **Alphanumeric TitleCase keys only** — CloudFormation rejects `-`, `_`, and spaces in output logical IDs. Use readable TitleCase word phrases (`EsalesElasticIp`, `RefreshTokenDynamoDbTableName`), prefixed with the project brand (skip prefix only in a shared `common` stack). Put full human context in `description`.
2. **Runtime facts only — never echo config**:
   - **Do output**: deploy-time assigned IDs/IPs/association IDs, computed endpoints/URLs (`Fn::GetAtt` / resolved `Ref`), CDK-generated identifiers.
   - **Do NOT output**: values already in `config/<stage>.ts` or stack tags (bucket/table/role/function names, VPC/subnet/SG IDs, `Project`/`Stage`/`Region`/`Repo`).
3. Keep one output per value; wrap conditional construct outputs in the same `if` guard as the construct.

## 7. Shared Utilities (`util/CdkUtil.ts`)

Place small AWS/CDK helper methods in `util/CdkUtil.ts` (for example, checking whether a named S3 bucket already exists via `aws s3api head-bucket` before deciding to create vs import, treating HTTP `403`/`Forbidden` as "exists, do not create").

## 8. Importing Existing & Orphaned Resources

- **Console-created resources**: match the physical resource name and run:
  ```bash
  npx cdk import <StackName>-<stage> -c stage=<stage>
  ```
- **Moving a retained resource between stacks**: resources with `RemovalPolicy.RETAIN` become orphans in the old stack rather than being deleted; import them into the new stack with `--resource-mapping <file>.import.json`.
- **Single-per-account resources (e.g. GitHub OIDC provider)**: put in a `common` / `global` stage stack (`-c stage=global`), never duplicate across app stacks. Before moving an existing provider, set `DeletionPolicy: Retain` and `UpdateReplacePolicy: Retain` first so CloudFormation never deletes the live IdP during migration.
