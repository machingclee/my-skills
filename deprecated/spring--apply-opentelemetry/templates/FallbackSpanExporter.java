package <basePackage>.common.configurations.otel;

import io.opentelemetry.sdk.common.CompletableResultCode;
import io.opentelemetry.sdk.trace.data.SpanData;
import io.opentelemetry.sdk.trace.export.SpanExporter;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.time.Duration;
import java.util.Collection;
import java.util.List;
import java.util.concurrent.TimeUnit;

/**
 * Tries a primary {@link SpanExporter} (e.g. Jaeger, Tempo, OTel Collector over OTLP/HTTP)
 * first and falls back to AWS SigV4 OTLP when the primary export fails or times out.
 */
public class FallbackSpanExporter implements SpanExporter {

    private static final Logger log = LoggerFactory.getLogger(FallbackSpanExporter.class);

    private final SpanExporter primary;
    private final SpanExporter fallback;
    private final Duration primaryTimeout;

    public FallbackSpanExporter(SpanExporter primary, SpanExporter fallback, Duration primaryTimeout) {
        this.primary = primary;
        this.fallback = fallback;
        this.primaryTimeout = primaryTimeout;
    }

    @Override
    public CompletableResultCode export(Collection<SpanData> spans) {
        if (primary == null) {
            return fallback.export(spans);
        }

        CompletableResultCode primaryResult = primary.export(spans);
        primaryResult.join(primaryTimeout.toMillis(), TimeUnit.MILLISECONDS);
        if (primaryResult.isDone() && primaryResult.isSuccess()) {
            return CompletableResultCode.ofSuccess();
        }

        log.warn("Primary OTLP span export failed or timed out after {}ms; falling back to AWS OTLP ({} spans)",
                primaryTimeout.toMillis(), spans.size());
        return fallback.export(spans);
    }

    @Override
    public CompletableResultCode flush() {
        CompletableResultCode fallbackFlush = fallback.flush();
        if (primary == null) {
            return fallbackFlush;
        }
        return CompletableResultCode.ofAll(List.of(primary.flush(), fallbackFlush));
    }

    @Override
    public CompletableResultCode shutdown() {
        CompletableResultCode fallbackShutdown = fallback.shutdown();
        if (primary == null) {
            return fallbackShutdown;
        }
        return CompletableResultCode.ofAll(List.of(primary.shutdown(), fallbackShutdown));
    }
}
