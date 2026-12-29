---
name: aws--list-stack-resources
description: >-
  List every AWS CloudFormation resource owned by a deployed stack (with
  LogicalId, ResourceType, PhysicalId, and ResourceStatus) before running
  `cdk destroy` or removing a stack. Use when the user asks what will be
  deleted by `cdk destroy`, wants to preview/inspect resources inside a
  CloudFormation stack, or asks to run `list-stack-resources`.
---

# AWS List Stack Resources (Pre-Destroy Preview)

`cdk destroy` only prompts with the **stack name** — it does **not** list the individual resources inside the stack. Use this skill whenever you need to preview what will be deleted (and confirm shared/imported resources will not be touched).

## Command

```bash
aws cloudformation list-stack-resources \
  --region <region> \
  --stack-name <stack-name> \
  --query 'StackResourceSummaries[].{LogicalId:LogicalResourceId,Type:ResourceType,PhysicalId:PhysicalResourceId,Status:ResourceStatus}' \
  --output table
```

To inspect deletion policies (e.g., verify whether stateful resources like S3 buckets or DynamoDB tables have `DeletionPolicy: Retain` and will be orphaned instead of deleted):

```bash
aws cloudformation get-template \
  --region <region> \
  --stack-name <stack-name> \
  --query 'TemplateBody.Resources' \
  --output json
```

## Notes

- **Never run `cdk destroy` automatically** — always display the resource table first and wait for explicit confirmation.
- Explicitly call out:
  - Implicit child deletions (e.g., EC2 root EBS volumes with `deleteOnTermination: true`).
  - Retained resources (`RemovalPolicy.RETAIN` / `DeletionPolicy: Retain`) that will remain orphaned in AWS.
  - Imported/shared resources (e.g., existing VPC, subnets, hosted zones, external SGs) that are **not** in the stack and will **not** be deleted.
- When removing only *some* resources inside a stack (keeping the stack), prefer commenting/disabling them and running `cdk diff -c stage=<stage>` (which shows every `[-]` removal line by line) instead of `cdk destroy`.
