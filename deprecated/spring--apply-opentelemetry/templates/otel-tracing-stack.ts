import * as cdk from 'aws-cdk-lib';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as logs from 'aws-cdk-lib/aws-logs';
import { Construct } from 'constructs';

export interface OtelTracingStackProps extends cdk.StackProps {
  stage: string;
  serviceName: string;
  otlpLogGroupName: string;
  policyName: string;
  logRetentionDays?: 14 | 30;
  /** Omit to create a new Lambda role; pass existing Lambda or EC2 role name to attach inline. */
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

    this.otlpLogGroup = new logs.LogGroup(this, 'OtlpLogGroup', {
      logGroupName: props.otlpLogGroupName,
      retention,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });

    this.lambdaRole = props.existingLambdaRoleName
      ? iam.Role.fromRoleName(this, 'ApiLambdaRole', props.existingLambdaRoleName)
      : new iam.Role(this, 'ApiLambdaRole', {
          roleName: `${props.serviceName}-${props.stage}-${this.region}-lambdaRole`,
          assumedBy: new iam.ServicePrincipal('lambda.amazonaws.com'),
          managedPolicies: [
            iam.ManagedPolicy.fromAwsManagedPolicyName('service-role/AWSLambdaBasicExecutionRole'),
          ],
        });

    const spansLogGroupArn = cdk.Arn.format(
      {
        service: 'logs',
        resource: 'log-group',
        resourceName: 'aws/spans:*',
        arnFormat: cdk.ArnFormat.COLON_RESOURCE_NAME,
      },
      this,
    );

    this.lambdaRole.attachInlinePolicy(
      new iam.Policy(this, 'OtelTracingPolicy', {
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
      }),
    );

    new cdk.CfnOutput(this, 'OtlpTracesEndpoint', {
      value: `https://xray.${this.region}.amazonaws.com/v1/traces`,
    });
    new cdk.CfnOutput(this, 'OtlpLogsEndpoint', {
      value: `https://logs.${this.region}.amazonaws.com/v1/logs`,
    });
    new cdk.CfnOutput(this, 'OtlpLogGroupName', {
      value: this.otlpLogGroup.logGroupName,
    });
  }
}
