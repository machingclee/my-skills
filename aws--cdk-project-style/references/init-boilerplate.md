# AWS CDK Day-0 Boilerplate Templates

Copy-pasteable starter files for bootstrapping a brand-new TypeScript AWS CDK v2 project. For directory layout, `types/DeepPartial.ts`, `config/dev.ts`, `config/getConfig.ts`, `bin/cdk.ts`, stack class rules, and `CfnOutput` rules, follow [`../SKILL.md`](../SKILL.md).

## Key Design Decisions

- **No `.js`/`.d.ts` mixed with `.ts`**: `tsconfig.json` sets `"outDir": "dist"` and excludes `"dist"`; `package.json` points `"bin.cdk"` to `"dist/bin/cdk.js"`.
- **Reliable IDE types**: `tsconfig.json` explicitly sets `"typeRoots": ["./node_modules/@types"]` and `"types": ["node", "jest"]` so editors never lose `process` or Jest globals.
- **No empty placeholder stacks**: only register real stacks in `bin/cdk.ts` so `cdk list` and `yarn outputs:<stage>` stay clean.
- **Project-scoped output export**: `scripts/export-outputs.mjs` runs `node_modules/.bin/cdk list -c stage=<stage>` (never scans unrelated stacks in the AWS account), queries `aws cloudformation describe-stacks` for each listed stack, skips undeployed stacks cleanly, and writes `<package.json name>-cdk-<stage>.json` matching `cdk deploy --outputs-file` format.

## Starter Files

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

### 6. `scripts/export-outputs.mjs`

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

### 7. Multi-App Root Script: `scripts/export-all-outputs.mjs`

For a multi-app CDK repo (like `HKEV-AWS-CDK` with `common/`, `observability/`, `esales/`, `hkev-ticket-system/`), place a single global script at the **repo root** instead of duplicating `export-outputs.mjs` in every app. It auto-discovers every subfolder containing both `cdk.json` and `package.json`, prints outputs grouped by project/stack, and writes `outputs/all-cdk-outputs-<stage>.json`:

```js
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const stageArg = process.argv[2] || process.env.STAGE || "dev";
const region =
  process.argv[3] ||
  process.env.CDK_DEFAULT_REGION ||
  process.env.AWS_REGION ||
  "<aws-region>";

const rootDir = resolve(import.meta.dirname, "..");
const stages = stageArg === "all" ? ["dev", "prod"] : [stageArg];

// Auto-discover every CDK app subfolder (contains both cdk.json and package.json).
const projects = readdirSync(rootDir, { withFileTypes: true })
  .filter((d) => d.isDirectory() && !d.name.startsWith(".") && !d.name.startsWith("!"))
  .map((d) => d.name)
  .filter((name) => {
    const dir = join(rootDir, name);
    return existsSync(join(dir, "cdk.json")) && existsSync(join(dir, "package.json"));
  })
  .sort();

const outDir = join(rootDir, "outputs");
mkdirSync(outDir, { recursive: true });

for (const stage of stages) {
  console.log(`\n==================== STAGE: ${stage} (${region}) ====================`);
  const allResults = {};

  for (const project of projects) {
    const projectDir = join(rootDir, project);
    const cdkBin = join(projectDir, "node_modules", ".bin", "cdk");
    if (!existsSync(cdkBin)) {
      console.log(`\n[${project}] SKIP (node_modules/.bin/cdk not found — run yarn install)`);
      continue;
    }

    let stacks = [];
    try {
      const listRaw = execFileSync(cdkBin, ["list", "-c", `stage=${stage}`], {
        cwd: projectDir,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      });
      stacks = listRaw
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
    } catch (err) {
      const stderr = err?.stderr?.toString().trim().split(/\r?\n/)[0] || err.message;
      console.log(`\n[${project}] SKIP (cdk list -c stage=${stage}: ${stderr})`);
      continue;
    }

    if (stacks.length === 0) {
      console.log(`\n[${project}] (no stacks for stage=${stage})`);
      continue;
    }

    console.log(`\n[${project}]`);
    const projectOutputs = {};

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
        const map = Object.fromEntries(outputs.map((o) => [o.OutputKey, o.OutputValue]));
        projectOutputs[stackName] = map;

        console.log(`  ${stackName}:`);
        if (outputs.length === 0) {
          console.log("    (no outputs)");
        } else {
          for (const o of outputs) {
            console.log(`    ${o.OutputKey} = ${o.OutputValue}`);
          }
        }
      } catch (err) {
        const stderr = err?.stderr?.toString().trim() || err.message;
        if (stderr.includes("does not exist")) {
          console.log(`  ${stackName}: (not deployed yet)`);
        } else {
          console.warn(`  ${stackName}: SKIP (${stderr})`);
        }
      }
    }

    const pkg = JSON.parse(readFileSync(join(projectDir, "package.json"), "utf8"));
    allResults[pkg.name || project] = projectOutputs;
  }

  const outPath = join(outDir, `all-cdk-outputs-${stage}.json`);
  writeFileSync(outPath, `${JSON.stringify(allResults, null, 2)}\n`, "utf8");
  console.log(`\nWrote summary to ${outPath}`);
}
```

Usage from the repo root (requires Node 20.11+ for `import.meta.dirname`):

```bash
node scripts/export-all-outputs.mjs dev
node scripts/export-all-outputs.mjs prod
node scripts/export-all-outputs.mjs all
```

## Verification Checklist

```bash
yarn install
yarn build          # emits only into dist/ — no .js/.d.ts next to .ts
yarn test           # Jest passes
yarn list:dev       # lists only this project's stacks
yarn synth:dev      # synthesizes cleanly
yarn outputs:dev    # writes <project-name>-cdk-dev.json (once deployed)
```
