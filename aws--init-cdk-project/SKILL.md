---
name: aws--init-cdk-project
description: >-
  Initialize a clean, production-ready TypeScript AWS CDK v2 project boilerplate
  with Yarn, separate `dist/` compilation output (no `.js`/`.d.ts` mixed with `.ts`),
  explicit Node/Jest types for IDEs, typed stage configuration (`config/dev.ts`,
  `config/getConfig.ts`, `types/DeepPartial.ts` with `imports` vs `provisioning`),
  stage-scoped Yarn scripts (`list`/`synth`/`validate`/`diff`/`plan`/`deploy`/`apply`/`destroy`/`outputs`),
  and `scripts/export-outputs.mjs` that queries only this project's stacks via
  `cdk list` and writes `<project-name>-cdk-<stage>.json`. Use when the user asks
  to create, init, scaffold, or bootstrap a new AWS CDK project.
---

# AWS CDK Project Boilerplate (`aws--init-cdk-project`)

Self-contained TypeScript AWS CDK v2 project starter with clean `dist/` output, typed stage config, Jest tests, and project-scoped CloudFormation output export (`<project-name>-cdk-<stage>.json`).

## Directory Structure

```text
<cdk-dir>/
├── bin/
│   └── cdk.ts                     # App entry point: validate stage, load config, wire stacks
├── config/
│   ├── dev.ts                     # Canonical config shape (exported type) + dev values
│   ├── prod.ts                    # Optional: add when deploying to prod
│   └── getConfig.ts               # DeployStage, getConfig(), isStage(), createSharedTags()
├── lib/
│   ├── constructs/                # Reusable constructs grouped by AWS service (add as needed)
│   └── stacks/                    # One file per real stack (no empty placeholder stacks)
├── scripts/
│   └── export-outputs.mjs         # Exports deployed outputs of THIS project to JSON
├── test/
│   └── <stack>.test.ts            # CDK assertion tests (Jest)
├── types/
│   └── DeepPartial.ts
├── .gitignore
├── cdk.json
├── jest.config.js
├── package.json
├── README.md
└── tsconfig.json
```

## Key Design Decisions

- **No `.js`/`.d.ts` mixed with `.ts`**: `tsconfig.json` sets `"outDir": "dist"` and excludes `"dist"`; `package.json` points `"bin.cdk"` to `"dist/bin/cdk.js"`.
- **Reliable IDE types**: `tsconfig.json` explicitly sets `"typeRoots": ["./node_modules/@types"]` and `"types": ["node", "jest"]` so editors never lose `process` or Jest globals.
- **No empty placeholder stacks**: only register real stacks in `bin/cdk.ts` so `cdk list` and `yarn outputs:<stage>` stay clean.
- **Project-scoped output export**: `scripts/export-outputs.mjs` runs `node_modules/.bin/cdk list -c stage=<stage>` (never scans unrelated stacks in the AWS account), queries `aws cloudformation describe-stacks` for each listed stack, skips undeployed stacks cleanly, and writes `<package.json name>-cdk-<stage>.json` matching `cdk deploy --outputs-file` format.
- **Follow `aws--cdk-project-style`** for adding stacks/constructs (constructor orchestrates private methods, `CfnOutput` uses alphanumeric TitleCase keys with runtime facts only).

## Files to Create

### 1. `package.json`

Use the project/service name (e.g. `my-service`, **without** `-cdk` suffix — the outputs script appends `-cdk-<stage>.json`):

```json
{
  "name": "<project-name>",
  "version": "0.1.0",
  "private": true,
  "bin": {
    "cdk": "dist/bin/cdk.js"
  },
  "scripts": {
    "build": "tsc -p tsconfig.json",
    "watch": "tsc -p tsconfig.json -w",
    "test": "jest",
    "cdk": "cdk",
    "list:dev": "cdk list -c stage=dev",
    "synth": "cdk synth -c stage=dev",
    "synth:dev": "cdk synth -c stage=dev",
    "validate:dev": "yarn synth:dev",
    "diff": "cdk diff -c stage=dev",
    "diff:dev": "cdk diff -c stage=dev",
    "plan:dev": "yarn diff:dev",
    "deploy": "cdk deploy --require-approval never -c stage=dev",
    "deploy:dev": "cdk deploy --require-approval never -c stage=dev",
    "apply:dev": "yarn deploy:dev",
    "destroy:dev": "cdk destroy -c stage=dev",
    "outputs": "node scripts/export-outputs.mjs dev",
    "outputs:dev": "node scripts/export-outputs.mjs dev",
    "outputs:prod": "node scripts/export-outputs.mjs prod"
  },
  "devDependencies": {
    "@types/jest": "^29.5.14",
    "@types/node": "^22.10.0",
    "aws-cdk": "^2.1129.0",
    "jest": "^29.7.0",
    "ts-jest": "^29.2.5",
    "ts-node": "^10.9.2",
    "typescript": "^5.7.2"
  },
  "dependencies": {
    "aws-cdk-lib": "^2.180.0",
    "constructs": "^10.4.2"
  }
}
```

When adding `prod`, add `list:prod`, `synth:prod`, `validate:prod`, `diff:prod`, `plan:prod`, `deploy:prod`, `apply:prod`, and `destroy:prod`.

### 2. `tsconfig.json`

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "commonjs",
    "lib": ["es2022"],
    "outDir": "dist",
    "declaration": true,
    "strict": true,
    "noImplicitAny": true,
    "strictNullChecks": true,
    "noImplicitThis": true,
    "alwaysStrict": true,
    "noUnusedLocals": false,
    "noUnusedParameters": false,
    "noImplicitReturns": true,
    "noFallthroughCasesInSwitch": false,
    "inlineSourceMap": true,
    "inlineSources": true,
    "experimentalDecorators": true,
    "strictPropertyInitialization": false,
    "skipLibCheck": true,
    "esModuleInterop": true,
    "resolveJsonModule": true,
    "typeRoots": ["./node_modules/@types"],
    "types": ["node", "jest"]
  },
  "exclude": ["node_modules", "cdk.out", "dist"]
}
```

### 3. `cdk.json`

```json
{
  "app": "npx ts-node --prefer-ts-exts bin/cdk.ts",
  "watch": {
    "include": ["**"],
    "exclude": [
      "README.md",
      "cdk*.json",
      "**/*.d.ts",
      "**/*.js",
      "tsconfig.json",
      "package*.json",
      "yarn.lock",
      "node_modules",
      "dist",
      "test"
    ]
  },
  "context": {
    "@aws-cdk/aws-lambda:recognizeLayerVersion": true,
    "@aws-cdk/core:checkSecretUsage": true,
    "@aws-cdk/core:target-partitions": ["aws", "aws-cn"],
    "@aws-cdk/aws-iam:minimizePolicies": true,
    "@aws-cdk/core:validateSnapshotRemovalPolicy": true,
    "@aws-cdk/aws-s3:createDefaultLoggingPolicy": true,
    "@aws-cdk/aws-s3:serverAccessLogsUseBucketPolicy": true
  }
}
```

### 4. `jest.config.js`

```js
module.exports = {
  testEnvironment: "node",
  roots: ["<rootDir>/test"],
  testMatch: ["**/*.test.ts"],
  transform: {
    "^.+\\.tsx?$": "ts-jest",
  },
};
```

### 5. `.gitignore`

```gitignore
*.js
!jest.config.js
*.d.ts
node_modules
dist

# CDK asset staging directory
.cdk.staging
cdk.out

# Environment / local overrides
.env
.env.*
!.env.example
```

*(Optionally add `*-cdk-*.json` if you don't want exported output JSONs committed to git.)*

### 6. `types/DeepPartial.ts`

```ts
export type DeepPartial<T> = T extends Array<infer U>
  ? Array<DeepPartial<U>>
  : T extends object
  ? { [K in keyof T]?: DeepPartial<T[K]> }
  : T;
```

### 7. `config/dev.ts`

```ts
import { DeepPartial } from '../types/DeepPartial';

export const config = {
  tags: {
    Project: '<project-name>',
    Stage: 'dev',
    Repo: '<repo-name>',
    ManagedBy: 'aws-cdk',
  },
  env: {
    region: '<aws-region>',
  },
  prefix: '<project-name>-dev',
  imports: {
    // Existing resources referenced by ARN/name/ID
  },
  provisioning: {
    // Resources owned and created by this CDK app
  },
};

export type ProjectConfig = DeepPartial<typeof config>;
```

### 8. `config/getConfig.ts`

```ts
import * as cdk from 'aws-cdk-lib';
import type { ProjectConfig } from './dev';
import { config as devConfig } from './dev';

export type { ProjectConfig };
export type DeployStage = 'dev'; // extend to 'dev' | 'prod' when prod.ts is added

const configs = {
  dev: devConfig,
} as const satisfies Record<DeployStage, ProjectConfig>;

export function getConfig(stage: DeployStage): ProjectConfig {
  return configs[stage];
}

export function isStage(value: string): value is DeployStage {
  return value === 'dev';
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

### 9. `bin/cdk.ts`

```ts
#!/usr/bin/env node
import * as cdk from 'aws-cdk-lib';
import { getConfig, isStage } from '../config/getConfig';

const app = new cdk.App();

const stageRaw = (app.node.tryGetContext('stage') as string) || process.env.STAGE || 'dev';
if (!isStage(stageRaw)) {
  throw new Error(`Unknown stage '${stageRaw}'. Check config/getConfig.ts.`);
}
const stage = stageRaw;
const config = getConfig(stage);

if (!config.env?.region) {
  throw new Error('Please specify a region in config.env.region');
}

const env = {
  account: app.node.tryGetContext('account') ?? process.env.CDK_DEFAULT_ACCOUNT,
  region: config.env.region,
};

// Instantiate stacks here, e.g.:
// new MyStack(app, `MyStack-${stage}`, { stage, config, env });
void env;
```

### 10. `scripts/export-outputs.mjs`

```js
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const stage = process.argv[2] || process.env.STAGE || "dev";
const region =
  process.argv[3] ||
  process.env.CDK_DEFAULT_REGION ||
  process.env.AWS_REGION ||
  "<aws-region>";

// Ask CDK which stacks belong to this project (never scans unrelated stacks).
const cdkBin = resolve("node_modules/.bin/cdk");
const listRaw = execFileSync(cdkBin, ["list", "-c", `stage=${stage}`], {
  encoding: "utf8",
  stdio: ["ignore", "pipe", "inherit"],
});
const stacks = listRaw
  .split(/\r?\n/)
  .map((line) => line.trim())
  .filter(Boolean);

if (stacks.length === 0) {
  console.warn(`No stacks returned by cdk list for stage "${stage}".`);
}

const result = {};

for (const stackName of stacks) {
  try {
    const outRaw = execFileSync(
      "aws",
      [
        "cloudformation",
        "describe-stacks",
        "--region",
        region,
        "--stack-name",
        stackName,
        "--query",
        "Stacks[0].Outputs",
        "--output",
        "json",
      ],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
    );

    const outputs = JSON.parse(outRaw) || [];
    result[stackName] = Object.fromEntries(
      outputs.map((o) => [o.OutputKey, o.OutputValue]),
    );
  } catch (err) {
    const stderr = err?.stderr?.toString().trim() || err.message;
    if (stderr.includes("does not exist")) {
      console.log(`SKIP ${stackName} (not deployed yet)`);
    } else {
      console.warn(`SKIP ${stackName}: ${stderr}`);
    }
  }
}

const pkg = JSON.parse(readFileSync(resolve("package.json"), "utf8"));
const outPath = resolve(`${pkg.name}-cdk-${stage}.json`);
writeFileSync(outPath, `${JSON.stringify(result, null, 2)}\n`, "utf8");
console.log(`Wrote ${Object.keys(result).length} stack(s) to ${outPath}`);
```

> Note: use `resolve("node_modules/.bin/cdk")` rather than `npx cdk` so `execFileSync` always captures clean stdout inside Yarn scripts. On Apple Silicon Macs, ensure the native `arm64` AWS CLI v2 is installed (`brew install awscli`) so `aws cloudformation describe-stacks` works without `Bad CPU type in executable`.

## Verification Checklist

```bash
yarn install
yarn build          # emits only into dist/ — no .js/.d.ts next to .ts
yarn test           # Jest passes
yarn list:dev       # lists only this project's stacks
yarn synth:dev      # synthesizes cleanly
yarn outputs:dev    # writes <project-name>-cdk-dev.json (once deployed)
```
