package <basePackage>.common.configurations.otel;

import io.opentelemetry.exporter.otlp.http.trace.OtlpHttpSpanExporter;
import io.opentelemetry.sdk.trace.export.SpanExporter;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnExpression;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import java.time.Duration;

/**
 * Configures span export for local dev, EC2, and AWS Lambda using two switches:
 * <ul>
 *     <li>{@code CUSTOM_OTLP_EXPORT_ENABLED} ({@code app.otel.custom-otlp-export-enabled}): enables
 *         the standard OTLP/HTTP exporter ({@code CUSTOM_OTEL_TRACES_ENDPOINT}, always primary when on).</li>
 *     <li>{@code AWS_OTLP_EXPORT_ENABLED} ({@code app.otel.aws-export-enabled}): enables the
 *         AWS SigV4 OTLP exporter (X-Ray / CloudWatch {@code /v1/traces}).</li>
 * </ul>
 * <p>
 * When both are {@code true}, {@link FallbackSpanExporter} tries the custom OTLP/HTTP endpoint
 * first and falls back to AWS SigV4 OTLP on failure or timeout.
 */
@Configuration(proxyBeanMethods = false)
public class OtelFallbackConfig {

    private static final Logger log = LoggerFactory.getLogger(OtelFallbackConfig.class);
    private static final Duration PRIMARY_TIMEOUT = Duration.ofSeconds(2);
    private static final Duration AWS_TIMEOUT = Duration.ofSeconds(5);

    @Bean
    @ConditionalOnExpression("${app.otel.custom-otlp-export-enabled:false} || ${app.otel.aws-export-enabled:false}")
    public SpanExporter otelSpanExporter(
            @Value("${app.otel.custom-otlp-export-enabled:false}") boolean exportEnabled,
            @Value("${app.otel.aws-export-enabled:false}") boolean awsExportEnabled,
            @Value("${management.opentelemetry.tracing.export.otlp.endpoint:http://localhost:4318/v1/traces}") String otlpEndpoint,
            @Value("${app.otel.custom-otlp-auth-token:}") String otlpAuthToken,
            @Value("${app.otel.aws-region:${AWS_REGION:ap-east-1}}") String awsRegion,
            @Value("${app.otel.aws-otlp-traces-endpoint:}") String awsEndpointOverride) {

        SpanExporter primaryExporter = null;
        if (exportEnabled) {
            var builder = OtlpHttpSpanExporter.builder()
                    .setEndpoint(otlpEndpoint.trim())
                    .setTimeout(PRIMARY_TIMEOUT);
            if (otlpAuthToken != null && !otlpAuthToken.isBlank()) {
                builder.addHeader("Authorization", "Bearer " + otlpAuthToken.trim());
            }
            primaryExporter = builder.build();
        }

        SpanExporter awsExporter = null;
        String awsEndpoint = (awsEndpointOverride == null || awsEndpointOverride.isBlank())
                ? "https://xray." + awsRegion + ".amazonaws.com/v1/traces"
                : awsEndpointOverride.trim();
        if (awsExportEnabled) {
            awsExporter = new AwsSigV4OtlpSpanExporter(awsEndpoint, awsRegion, "xray", AWS_TIMEOUT);
        }

        if (primaryExporter != null && awsExporter != null) {
            log.info("Configured SpanExporter: primary={} -> fallback={}", otlpEndpoint.trim(), awsEndpoint);
            return new FallbackSpanExporter(primaryExporter, awsExporter, PRIMARY_TIMEOUT);
        }
        if (primaryExporter != null) {
            log.info("Configured SpanExporter: primary={}", otlpEndpoint.trim());
            return primaryExporter;
        }
        log.info("Configured SpanExporter: aws={}", awsEndpoint);
        return awsExporter;
    }
}
