import * as cdk from 'aws-cdk-lib';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as route53 from 'aws-cdk-lib/aws-route53';
import { Construct } from 'constructs';
import { createSharedTags, type DeployStage, type ProjectConfig } from '../../config/getConfig';

export interface OtelCollectorStackProps extends cdk.StackProps {
  stage: DeployStage;
  config: ProjectConfig;
}

export class OtelCollectorStack extends cdk.Stack {
  public readonly vpc: ec2.IVpc;
  public readonly securityGroup: ec2.SecurityGroup;
  public readonly ec2InstanceRole: iam.Role;
  public readonly instance: ec2.Instance;
  public readonly elasticIp: ec2.CfnEIP;
  public readonly dnsRecord?: route53.ARecord;

  constructor(scope: Construct, id: string, props: OtelCollectorStackProps) {
    super(scope, id, props);
    const { stage, config } = props;

    cdk.Tags.of(this).add('stack', `<BrandPrefix> OTel Collector - ${stage}`);
    createSharedTags(this, stage);

    const collectorConfig = config.provisioning?.otelCollector;
    if (!collectorConfig?.instanceType || !collectorConfig.rootVolumeSizeGiB) {
      throw new Error(
        'provisioning.otelCollector.instanceType or rootVolumeSizeGiB is missing in config/dev.ts.',
      );
    }

    this.vpc = this.importDefaultVpc();

    this.securityGroup = this.createSecurityGroup(
      this.vpc,
      collectorConfig.enableCaddyHttps ?? false,
      collectorConfig.allowedOtlpCidrs ?? [],
      collectorConfig.allowedOtlpSecurityGroupIds ?? [],
      collectorConfig.allowedJaegerUiCidrs ?? [],
    );
    this.ec2InstanceRole = this.createEc2InstanceRole();

    this.instance = this.createInstance(
      this.vpc,
      this.securityGroup,
      this.ec2InstanceRole,
      collectorConfig.instanceType,
      collectorConfig.rootVolumeSizeGiB,
      collectorConfig.swapSizeGiB ?? 0,
    );
    this.elasticIp = this.createElasticIp();
    this.associateElasticIp(this.instance, this.elasticIp);

    if (collectorConfig.hostedZoneDomainName && collectorConfig.recordName) {
      this.dnsRecord = this.createDnsRecord(
        this.elasticIp,
        collectorConfig.hostedZoneDomainName,
        collectorConfig.recordName,
      );
    }

    this.createOutputs(this.instance, this.elasticIp);
  }

  private importDefaultVpc(): ec2.IVpc {
    return ec2.Vpc.fromLookup(this, 'OtelCollectorDefaultVpc', {
      isDefault: true,
    });
  }

  private createSecurityGroup(
    vpc: ec2.IVpc,
    enableCaddyHttps: boolean,
    allowedOtlpCidrs: string[],
    allowedOtlpSecurityGroupIds: string[],
    allowedJaegerUiCidrs: string[],
  ): ec2.SecurityGroup {
    const sg = new ec2.SecurityGroup(this, 'OtelCollectorSecurityGroup', {
      vpc,
      description: 'Security group for self-hosted OTel Collector and Jaeger EC2 (no SSH port 22)',
      allowAllOutbound: true,
    });

    if (enableCaddyHttps) {
      sg.addIngressRule(ec2.Peer.anyIpv4(), ec2.Port.tcp(80), 'Allow HTTP for Caddy Lets Encrypt');
      sg.addIngressRule(ec2.Peer.anyIpv4(), ec2.Port.tcp(443), 'Allow HTTPS for Caddy OTLP proxy');
    }

    for (const cidr of allowedOtlpCidrs) {
      const peer = ec2.Peer.ipv4(cidr);
      sg.addIngressRule(peer, ec2.Port.tcp(4318), `Allow OTLP/HTTP from ${cidr}`);
      sg.addIngressRule(peer, ec2.Port.tcp(4317), `Allow OTLP/gRPC from ${cidr}`);
    }

    for (const sgId of allowedOtlpSecurityGroupIds) {
      const peer = ec2.Peer.securityGroupId(sgId);
      sg.addIngressRule(peer, ec2.Port.tcp(4318), `Allow OTLP/HTTP from ${sgId}`);
      sg.addIngressRule(peer, ec2.Port.tcp(4317), `Allow OTLP/gRPC from ${sgId}`);
    }

    for (const cidr of allowedJaegerUiCidrs) {
      sg.addIngressRule(ec2.Peer.ipv4(cidr), ec2.Port.tcp(16686), `Allow Jaeger UI from ${cidr}`);
    }

    return sg;
  }

  private createEc2InstanceRole(): iam.Role {
    return new iam.Role(this, 'OtelCollectorInstanceRole', {
      assumedBy: new iam.ServicePrincipal('ec2.amazonaws.com'),
      description: 'IAM role for OTel Collector EC2 instance with SSM Session Manager access',
      managedPolicies: [
        iam.ManagedPolicy.fromAwsManagedPolicyName('AmazonSSMManagedInstanceCore'),
      ],
    });
  }

  private createInstance(
    vpc: ec2.IVpc,
    securityGroup: ec2.SecurityGroup,
    role: iam.Role,
    instanceType: string,
    rootVolumeSizeGiB: number,
    swapSizeGiB: number,
  ): ec2.Instance {
    const userData = ec2.UserData.forLinux();
    if (swapSizeGiB > 0) {
      userData.addCommands(
        'if [ ! -f /swapfile ]; then',
        `  fallocate -l ${swapSizeGiB}G /swapfile`,
        '  chmod 600 /swapfile',
        '  mkswap /swapfile',
        '  swapon /swapfile',
        "  echo '/swapfile none swap sw 0 0' >> /etc/fstab",
        'fi',
      );
    }
    userData.addCommands(
      'dnf install -y docker',
      'systemctl enable --now docker',
      'usermod -aG docker ec2-user || true',
      'mkdir -p /usr/local/lib/docker/cli-plugins',
      'curl -SL https://github.com/docker/compose/releases/latest/download/docker-compose-linux-aarch64 -o /usr/local/lib/docker/cli-plugins/docker-compose',
      'chmod +x /usr/local/lib/docker/cli-plugins/docker-compose',
      'mkdir -p /opt/otel',
    );

    return new ec2.Instance(this, 'OtelCollectorInstance', {
      vpc,
      vpcSubnets: { subnetType: ec2.SubnetType.PUBLIC },
      securityGroup,
      role,
      instanceType: new ec2.InstanceType(instanceType),
      machineImage: ec2.MachineImage.latestAmazonLinux2023({
        cpuType: ec2.AmazonLinuxCpuType.ARM_64,
      }),
      requireImdsv2: true,
      blockDevices: [
        {
          deviceName: '/dev/xvda',
          volume: ec2.BlockDeviceVolume.ebs(rootVolumeSizeGiB, {
            volumeType: ec2.EbsDeviceVolumeType.GP3,
            deleteOnTermination: true,
          }),
        },
      ],
      userData,
    });
  }

  private createElasticIp(): ec2.CfnEIP {
    return new ec2.CfnEIP(this, 'OtelCollectorElasticIp', {
      domain: 'vpc',
    });
  }

  private associateElasticIp(instance: ec2.Instance, elasticIp: ec2.CfnEIP): ec2.CfnEIPAssociation {
    return new ec2.CfnEIPAssociation(this, 'OtelCollectorElasticIpAssociation', {
      instanceId: instance.instanceId,
      allocationId: elasticIp.attrAllocationId,
    });
  }

  private createDnsRecord(
    elasticIp: ec2.CfnEIP,
    hostedZoneDomainName: string,
    recordName: string,
  ): route53.ARecord {
    const hostedZone = route53.HostedZone.fromLookup(this, 'OtelCollectorHostedZone', {
      domainName: hostedZoneDomainName,
    });

    return new route53.ARecord(this, 'OtelCollectorDnsRecord', {
      zone: hostedZone,
      recordName,
      target: route53.RecordTarget.fromIpAddresses(elasticIp.ref),
    });
  }

  private createOutputs(instance: ec2.Instance, elasticIp: ec2.CfnEIP): void {
    new cdk.CfnOutput(this, '<BrandPrefix>OtelCollectorInstanceId', {
      value: instance.instanceId,
      description: 'EC2 instance ID for SSM Session Manager access to the OTel Collector host',
    });
    new cdk.CfnOutput(this, '<BrandPrefix>OtelCollectorPrivateIp', {
      value: instance.instancePrivateIp,
      description: 'Private IP address of the OTel Collector EC2 instance',
    });
    new cdk.CfnOutput(this, '<BrandPrefix>OtelCollectorElasticIp', {
      value: elasticIp.ref,
      description: 'Elastic IP address attached to the OTel Collector EC2 instance',
    });
    new cdk.CfnOutput(this, '<BrandPrefix>OtelCollectorElasticIpAllocationId', {
      value: elasticIp.attrAllocationId,
      description: 'Allocation ID of the Elastic IP attached to the OTel Collector EC2 instance',
    });
  }
}
