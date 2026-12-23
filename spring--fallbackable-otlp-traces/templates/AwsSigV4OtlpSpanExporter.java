package <basePackage>.common.configurations.otel;

import io.opentelemetry.exporter.internal.otlp.traces.TraceRequestMarshaler;
import io.opentelemetry.sdk.common.CompletableResultCode;
import io.opentelemetry.sdk.trace.data.SpanData;
import io.opentelemetry.sdk.trace.export.SpanExporter;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import software.amazon.awssdk.auth.credentials.AwsCredentialsProvider;
import software.amazon.awssdk.auth.credentials.DefaultCredentialsProvider;
import software.amazon.awssdk.auth.signer.Aws4Signer;
import software.amazon.awssdk.auth.signer.params.Aws4SignerParams;
import software.amazon.awssdk.http.SdkHttpFullRequest;
import software.amazon.awssdk.http.SdkHttpMethod;
import software.amazon.awssdk.regions.Region;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.Collection;
import java.util.Set;

/**
 * Exports OpenTelemetry spans as OTLP/HTTP protobuf signed with AWS SigV4
 * (default: AWS X-Ray / CloudWatch Application Signals {@code /v1/traces}).
 * <p>
 * Uses the existing AWS SDK v2 credentials chain so no static API keys are needed
 * and no Lambda OTel agent layer is required.
 */
public class AwsSigV4OtlpSpanExporter implements SpanExporter {

    private static final Logger log = LoggerFactory.getLogger(AwsSigV4OtlpSpanExporter.class);
    private static final String PROTOBUF_CONTENT_TYPE = "application/x-protobuf";
    // java.net.http.HttpClient forbids manually setting restricted headers.
    private static final Set<String> RESTRICTED_HEADERS = Set.of("host", "content-length", "connection");

    private final URI endpoint;
    private final Region region;
    private final String signingName;
    private final Duration timeout;
    private final AwsCredentialsProvider credentialsProvider;
    private final Aws4Signer signer;
    private final HttpClient httpClient;

    public AwsSigV4OtlpSpanExporter(String endpoint, String region, String signingName, Duration timeout) {
        this.endpoint = URI.create(endpoint);
        this.region = Region.of(region);
        this.signingName = signingName;
        this.timeout = timeout;
        this.credentialsProvider = DefaultCredentialsProvider.create();
        this.signer = Aws4Signer.create();
        this.httpClient = HttpClient.newBuilder()
                .connectTimeout(timeout)
                .build();
    }

    @Override
    public CompletableResultCode export(Collection<SpanData> spans) {
        if (spans.isEmpty()) {
            return CompletableResultCode.ofSuccess();
        }

        byte[] payload;
        try {
            payload = marshalOtlpProtobuf(spans);
        } catch (IOException e) {
            log.warn("Failed to serialize {} spans to OTLP protobuf: {}", spans.size(), e.getMessage());
            return CompletableResultCode.ofFailure();
        }

        try {
            SdkHttpFullRequest unsignedRequest = SdkHttpFullRequest.builder()
                    .uri(endpoint)
                    .method(SdkHttpMethod.POST)
                    .putHeader("Content-Type", PROTOBUF_CONTENT_TYPE)
                    .contentStreamProvider(() -> new ByteArrayInputStream(payload))
                    .build();

            Aws4SignerParams signerParams = Aws4SignerParams.builder()
                    .awsCredentials(credentialsProvider.resolveCredentials())
                    .signingName(signingName)
                    .signingRegion(region)
                    .build();

            SdkHttpFullRequest signedRequest = signer.sign(unsignedRequest, signerParams);

            HttpRequest.Builder httpRequestBuilder = HttpRequest.newBuilder()
                    .uri(endpoint)
                    .timeout(timeout)
                    .POST(HttpRequest.BodyPublishers.ofByteArray(payload));

            signedRequest.headers().forEach((name, values) -> {
                if (!RESTRICTED_HEADERS.contains(name.toLowerCase())) {
                    values.forEach(value -> httpRequestBuilder.header(name, value));
                }
            });

            HttpResponse<String> response = httpClient.send(
                    httpRequestBuilder.build(),
                    HttpResponse.BodyHandlers.ofString());

            int status = response.statusCode();
            if (status >= 200 && status < 300) {
                return CompletableResultCode.ofSuccess();
            }

            log.warn("AWS OTLP span export to {} returned HTTP {}: {}", endpoint, status, response.body());
            return CompletableResultCode.ofFailure();
        } catch (Exception e) {
            log.warn("AWS OTLP span export to {} failed: {}", endpoint, e.getMessage());
            return CompletableResultCode.ofFailure();
        }
    }

    @Override
    public CompletableResultCode flush() {
        return CompletableResultCode.ofSuccess();
    }

    @Override
    public CompletableResultCode shutdown() {
        return CompletableResultCode.ofSuccess();
    }

    private static byte[] marshalOtlpProtobuf(Collection<SpanData> spans) throws IOException {
        TraceRequestMarshaler marshaler = TraceRequestMarshaler.create(spans);
        ByteArrayOutputStream out = new ByteArrayOutputStream(marshaler.getBinarySerializedSize());
        marshaler.writeBinaryTo(out);
        return out.toByteArray();
    }
}
