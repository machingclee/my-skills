---
name: aws--create-github-oidc-deploy-role
description: >-
  Create a TypeScript AWS CDK v2 stack that provisions a stage-scoped GitHub
  Actions OIDC deployment IAM role and trust policy, plus purpose-matched inline
  IAM policies and the matching GitHub Actions workflow snippet. Prompts for any
  missing `githubActionsDeploy` config fields (repo, immutable subject prefix,
  allowed branches/environments, role/policy names, OIDC provider/audience) and
  determines the inline IAM policy based on the deployment purpose (e.g.
  Serverless Framework Lambda, S3 + CloudFront frontend, EC2 + SSM, or custom).
  Use when the user asks to create an OIDC deployment role for GitHub Actions,
  add GitHub OIDC trust to a CDK project, or grant a GitHub workflow access to
  assume an AWS IAM role without static access keys.
---

# Create GitHub Actions OIDC Deployment Role (`aws--create-github-oidc-deploy-role`)

Scaffold a stage-scoped AWS CDK v2 stack (`GithubActionsDeployStack`) that imports the account-global GitHub OIDC identity provider, creates an IAM role locked to a specific GitHub repository and branch/environment set, and attaches **purpose-specific** inline IAM policies.

## Workflow

### 1. Gather Missing Information (Ask Before Writing Code)

Always inspect the existing CDK project config first (`config/dev.ts`, `config/prod.ts`, `config/getConfig.ts`) to see what already exists. Then ask the user for **every missing field** in a single concise message before generating code.

#### Core OIDC & Role Fields (Always Required)

| Field | Default / Example | Required |
|---|---|---|
| Deployment stage(s) | `dev`, `prod` | Yes |
| Deployment purpose | e.g. Serverless Lambda + HTTP API, S3 + CloudFront static site, EC2 + SSM deploy, custom | Yes |
| `oidcProviderHost` | `'token.actions.githubusercontent.com'` (confirm whether the account already owns this provider or needs to create it) | Yes |
| `oidcAudience` | `'sts.amazonaws.com'` | Yes |
| `githubRepo` | `'<org>/<repo>'` | Yes |
| `oidcSubjectPrefix` | `'repo:<org>@<orgId>/<repo>@<repoId>'` (optional, for orgs using immutable numeric IDs) | Ask if needed |
| `allowedBranches` | e.g. `['dev']` for dev, `['main']` for prod | Yes (at least one branch or environment) |
| `allowedEnvironments` | e.g. `['dev', 'development']`, `['prod', 'production']` | Yes (at least one branch or environment) |
| `roleName` | `'<service>-github-actions-deploy-<stage>'` | Yes |
| `policyName` | `'<service>-github-actions-deploy-<stage>'` | Yes |
| `maxSessionDuration` | `1 hour` (`cdk.Duration.hours(1)`) | Optional (confirm if deploy takes longer) |

#### Looking Up Immutable GitHub IDs for `oidcSubjectPrefix`

When a GitHub organization enables immutable IDs in its OIDC `sub` claim, offer to look them up or give the user these commands:

```bash
# Org ID
gh api /orgs/<org> --jq .id

# Repo ID
gh api /repos/<org>/<repo> --jq .id
```

Then format: `repo:<org>@<orgId>/<repo>@<repoId>`.

#### Purpose-Specific Fields (Ask Based on Deployment Purpose)

Do **not** ask for Serverless fields if the user is deploying a static frontend, and do **not** attach Lambda permissions when they aren't needed.

- **Serverless Framework + Lambda + HTTP API:**
  - `serverlessServiceName` (stack prefix is `${serviceName}-${stage}`)
  - `deploymentBucketName`
  - `lambdaExecutionRoleName` (usually `${serviceName}-${stage}-${region}-lambdaRole`)
  - `lambdaLayerArns` (optional array of layer ARNs the role needs `lambda:GetLayerVersion` for)
- **S3 + CloudFront Static Frontend:**
  - `bucketName`
  - `cloudfrontDistributionId` (if invalidating cache)
- **EC2 + SSM Artifact Deploy:**
  - `artifactBucketName` (and optional prefix)
  - Target EC2 instance ID(s) or tag selector for `ssm:SendCommand`
- **ECR + ECS / App Runner:**
  - ECR repository name(s)
  - ECS cluster / service / task execution role names
- **Custom / Other:**
  - Ask which AWS services, actions, and resource ARNs/patterns the workflow needs.

---

### 2. Decide the Inline IAM Policy From the Purpose

Only include statements required by the stated deployment purpose. Keep every statement scoped to the smallest practical resource ARN and stage prefix.

#### Always Include
- `sts:GetCallerIdentity` on `*` (most CLIs and actions call it to verify the assumed role).

#### Profile A: Serverless Framework + Lambda + HTTP API
- **S3 deploy bucket:** bucket management (`s3:CreateBucket`, `s3:ListBucket`, `s3:ListBucketVersions`, `s3:GetBucketLocation`, `s3:GetBucketPolicy`, `s3:PutBucketPolicy`, `s3:DeleteBucketPolicy`, `s3:GetEncryptionConfiguration`, `s3:PutEncryptionConfiguration`) on `arn:${partition}:s3:::${deploymentBucketName}`, and object actions (`s3:GetObject`, `s3:PutObject`, `s3:DeleteObject`, `s3:GetObjectVersion`, `s3:DeleteObjectVersion`) on `${deployBucketArn}/*`.
- **CloudFormation:** stack & change-set lifecycle on `arn:${partition}:cloudformation:${region}:${account}:stack/${stackPrefix}/*`, plus `cloudformation:ValidateTemplate` and `cloudformation:ListStacks` on `*`.
- **IAM execution role:** role management (`iam:GetRole`, `iam:CreateRole`, `iam:DeleteRole`, `iam:UpdateAssumeRolePolicy`, `iam:PutRolePolicy`, `iam:GetRolePolicy`, `iam:DeleteRolePolicy`, `iam:ListRolePolicies`, `iam:ListAttachedRolePolicies`, `iam:TagRole`, `iam:UntagRole`) on `arn:${partition}:iam::${account}:role/${lambdaExecutionRoleName}`, plus `iam:PassRole` on that same role conditioned on `iam:PassedToService: lambda.amazonaws.com`.
- **Lambda:** deploy/version/prune/alias/tag actions (`lambda:CreateFunction`, `lambda:DeleteFunction`, `lambda:GetFunction`, `lambda:GetFunctionConfiguration`, `lambda:UpdateFunctionCode`, `lambda:UpdateFunctionConfiguration`, `lambda:PublishVersion`, `lambda:ListVersionsByFunction`, `lambda:CreateAlias`, `lambda:UpdateAlias`, `lambda:DeleteAlias`, `lambda:GetAlias`, `lambda:ListAliases`, `lambda:AddPermission`, `lambda:RemovePermission`, `lambda:GetPolicy`, `lambda:TagResource`, `lambda:UntagResource`, `lambda:ListTags`) on `arn:${partition}:lambda:${region}:${account}:function:${stackPrefix}-*`.
- **HTTP API Gateway:** `apigateway:GET`, `POST`, `PUT`, `PATCH`, `DELETE` on `/apis`, `/apis/*`, and `/tags/*` for `${region}`.
- **CloudWatch Logs:** create/delete/retention/tag actions on `arn:${partition}:logs:${region}:${account}:log-group:/aws/lambda/${stackPrefix}-*` (and `:*`), plus `logs:DescribeLogGroups` on `log-group:*`.
- **Lambda Layers (optional):** `lambda:GetLayerVersion` on `lambdaLayerArns` when non-empty.

#### Profile B: S3 + CloudFront Static Frontend
- `s3:ListBucket` on `arn:${partition}:s3:::${bucketName}`.
- `s3:GetObject`, `s3:PutObject`, `s3:DeleteObject` on `arn:${partition}:s3:::${bucketName}/*`.
- `cloudfront:CreateInvalidation` (and `cloudfront:GetInvalidation` if waiting) on `arn:${partition}:cloudfront::${account}:distribution/${distributionId}` when a distribution ID is provided.

#### Profile C: EC2 + SSM Artifact Deploy
- `s3:PutObject`, `s3:GetObject`, `s3:ListBucket` scoped to the deploy bucket / prefix.
- `ssm:SendCommand` scoped to `AWS-RunShellScript` document and target EC2 instance ARN(s) (or tag condition).
- `ssm:GetCommandInvocation`, `ssm:ListCommandInvocations` scoped as needed for polling deploy status.

#### Profile D: Custom
- Build least-privilege `iam.PolicyStatement` blocks directly from the user's stated services and resources.

---

### 3. Implement the CDK Stack

Follow the project's existing CDK style (see `aws--cdk-project-style` if applicable):
- Import the account-global GitHub OIDC provider with `iam.OpenIdConnectProvider.fromOpenIdConnectProviderArn` rather than creating a duplicate (IAM allows only one provider per issuer URL per account).
  - If the user confirms no provider exists in the account yet, note that it should be created once in a shared/global stack (or ask whether to create it in this stack).
- Build `subjectPrefixes` with deduplicated `[oidcSubjectPrefix?, repo:${githubRepo}]`.
- Expand `allowedBranches` (`:ref:refs/heads/${branch}`) and `allowedEnvironments` (`:environment:${environment}`).
- Fail synthesis if `subjects.length === 0` so the role is never left unrestricted.
- Trust policy conditions:
  - `StringEquals`: `` `${oidcProviderHost}:aud` `` = `oidcAudience`
  - `StringLike`: `` `${oidcProviderHost}:sub` `` = `subjects`
- Attach the purpose-matched inline policy via `role.attachInlinePolicy(new iam.Policy(...))`.
- Export `GithubActionsDeployRoleArn` and `GithubActionsDeployRoleName` as `CfnOutput`s.

#### Stack Template (`lib/stacks/github-actions-deploy-stack.ts`)

```ts
import * as cdk from 'aws-cdk-lib';
import * as iam from 'aws-cdk-lib/aws-iam';
import { Construct } from 'constructs';
import { createSharedTags, type DeployStage, type ProjectConfig } from '../../config/getConfig';

export interface GithubActionsDeployStackProps extends cdk.StackProps {
    stage: DeployStage;
    config: ProjectConfig;
}

export class GithubActionsDeployStack extends cdk.Stack {
    public readonly deployRole: iam.Role;

    constructor(scope: Construct, id: string, props: GithubActionsDeployStackProps) {
        super(scope, id, props);
        const { stage, config } = props;

        cdk.Tags.of(this).add('stack', `Github Actions Deploy - ${stage}`);
        createSharedTags(this, stage);

        this.deployRole = this.createDeployRole(stage, config);
        this.attachDeployPolicy(this.deployRole, stage, config);
        this.createOutputs(this.deployRole);
    }

    private createDeployRole(stage: DeployStage, config: ProjectConfig): iam.Role {
        const deployConfig = config.provisioning?.githubActionsDeploy;
        if (
            !deployConfig?.oidcProviderHost
            || !deployConfig.oidcAudience
            || !deployConfig.githubRepo
            || !deployConfig.roleName
        ) {
            throw new Error('githubActionsDeploy config is missing required OIDC/role fields.');
        }

        const allowedBranches = (deployConfig.allowedBranches ?? []).filter(
            (branch): branch is string => Boolean(branch),
        );
        const allowedEnvironments = (deployConfig.allowedEnvironments ?? []).filter(
            (environment): environment is string => Boolean(environment),
        );

        const subjectPrefixes = Array.from(
            new Set([
                ...(deployConfig.oidcSubjectPrefix ? [deployConfig.oidcSubjectPrefix] : []),
                `repo:${deployConfig.githubRepo}`,
            ]),
        );

        const subjects = subjectPrefixes.flatMap((prefix) => [
            ...allowedBranches.map((branch) => `${prefix}:ref:refs/heads/${branch}`),
            ...allowedEnvironments.map((environment) => `${prefix}:environment:${environment}`),
        ]);

        if (subjects.length === 0) {
            throw new Error('githubActionsDeploy must specify at least one allowed branch or environment.');
        }

        const oidcProviderArn = cdk.Arn.format(
            {
                service: 'iam',
                region: '',
                resource: 'oidc-provider',
                resourceName: deployConfig.oidcProviderHost,
            },
            this,
        );
        const oidcProvider = iam.OpenIdConnectProvider.fromOpenIdConnectProviderArn(
            this,
            'GithubOidcProvider',
            oidcProviderArn,
        );

        return new iam.Role(this, 'GithubActionsDeployRole', {
            roleName: deployConfig.roleName,
            description: `GitHub Actions OIDC deployment role (${stage})`,
            maxSessionDuration: cdk.Duration.hours(1),
            assumedBy: new iam.OpenIdConnectPrincipal(oidcProvider).withConditions({
                StringEquals: {
                    [`${deployConfig.oidcProviderHost}:aud`]: deployConfig.oidcAudience,
                },
                StringLike: {
                    [`${deployConfig.oidcProviderHost}:sub`]: subjects,
                },
            }),
        });
    }

    private attachDeployPolicy(
        role: iam.Role,
        stage: DeployStage,
        config: ProjectConfig,
    ): void {
        const deployConfig = config.provisioning?.githubActionsDeploy;
        if (!deployConfig?.policyName) {
            throw new Error('githubActionsDeploy.policyName is missing.');
        }

        // Populate statements strictly for the requested deployment purpose.
        const statements: iam.PolicyStatement[] = [
            new iam.PolicyStatement({
                sid: 'AllowStsCallerIdentity',
                actions: ['sts:GetCallerIdentity'],
                resources: ['*'],
            }),
        ];

        role.attachInlinePolicy(
            new iam.Policy(this, 'DeployPolicy', {
                policyName: deployConfig.policyName,
                statements,
            }),
        );
    }

    private createOutputs(role: iam.Role): void {
        new cdk.CfnOutput(this, 'GithubActionsDeployRoleArn', {
            value: role.roleArn,
            description: 'IAM Role ARN assumed by GitHub Actions via OIDC',
        });
        new cdk.CfnOutput(this, 'GithubActionsDeployRoleName', {
            value: role.roleName,
            description: 'IAM Role name assumed by GitHub Actions via OIDC',
        });
    }
}
```

#### Stage Config Example (`config/prod.ts`)

```ts
githubActionsDeploy: {
    oidcProviderHost: 'token.actions.githubusercontent.com',
    oidcAudience: 'sts.amazonaws.com',
    githubRepo: '<org>/<repo>',
    oidcSubjectPrefix: 'repo:<org>@<orgId>/<repo>@<repoId>', // optional
    allowedBranches: ['main'],
    allowedEnvironments: ['prod', 'production'],
    roleName: '<service>-github-actions-deploy-prod',
    policyName: '<service>-github-actions-deploy-prod',
    // Plus purpose-specific fields only (e.g. serverlessServiceName, deploymentBucketName, lambdaLayerArns)
},
```

---

### 4. Provide the Matching GitHub Actions Workflow Snippet

Include the minimal job-level permissions and OIDC credential step:

```yaml
permissions:
  id-token: write
  contents: read

steps:
  - name: Configure AWS credentials via OIDC
    uses: aws-actions/configure-aws-credentials@v4
    with:
      role-to-assume: ${{ vars.AWS_DEPLOY_ROLE_ARN_PROD || 'arn:aws:iam::<account-id>:role/<roleName>' }}
      aws-region: <region>
      role-session-name: <roleName>-${{ github.run_id }}
```

Notes to remind the user:
- Do not pass `aws-access-key-id` or `aws-secret-access-key`; the action automatically exchanges the GitHub OIDC JWT for temporary `AWS_ACCESS_KEY_ID` (`ASIA...`), `AWS_SECRET_ACCESS_KEY`, and `AWS_SESSION_TOKEN`.
- Keep `allowedBranches` and `allowedEnvironments` strictly separated between `dev` and `prod`.
- The branch (or GitHub environment) that triggers the workflow must match the entries in `subjects`, otherwise STS rejects the call with `Not authorized to perform sts:AssumeRoleWithWebIdentity`.
- After adding or updating the stack, run `yarn build` / `cdk synth -c stage=<stage>` to verify there are no TypeScript or synthesis errors.
