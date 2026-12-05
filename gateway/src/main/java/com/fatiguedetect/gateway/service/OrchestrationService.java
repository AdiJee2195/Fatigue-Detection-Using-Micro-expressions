package com.fatiguedetect.gateway.service;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fatiguedetect.gateway.client.NarrativeBridge;
import com.fatiguedetect.gateway.client.VisionServiceClient;
import com.fatiguedetect.gateway.dto.EnvelopeType;
import com.fatiguedetect.gateway.dto.FrameRequest;
import com.fatiguedetect.gateway.dto.TelemetryFrame;
import com.fatiguedetect.gateway.dto.WebSocketEnvelope;
import com.fatiguedetect.gateway.websocket.FrameMetrics;
import com.fatiguedetect.gateway.websocket.SessionRegistry;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import reactor.core.Disposable;

import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicLong;

/**
 * Orchestrates the frame pipeline:
 *   1. Forward the frame to the vision service (non-blocking WebFlux call)
 *   2. Push the telemetry envelope back to the client
 *   3. Offer the frame's telemetry to the per-session narrative bridge
 *
 * This class never blocks — every downstream call is a Mono subscription, and
 * the narrative bridge's offer() is a non-blocking, drop-on-full enqueue.
 *
 * Note what is NOT here any more: narrative scheduling. Deciding *when* to
 * narrate requires session state (sliding windows, per-user baseline, level
 * hysteresis) that only the Python engine has, so the policy lives there. The
 * gateway relays every processed frame and lets the engine decide.
 */
@Slf4j
@Service
public class OrchestrationService {

    /** Sub-millisecond nudge used to keep timestamps strictly increasing within a session. */
    private static final double TS_EPSILON = 0.001;

    private final VisionServiceClient visionClient;
    private final NarrativeBridge narrativeBridge;
    private final SessionRegistry sessionRegistry;
    private final ObjectMapper objectMapper;
    private final DownstreamHealth health;

    /** Last epoch-seconds timestamp sent downstream, per session. */
    private final ConcurrentHashMap<String, Double> lastTs = new ConcurrentHashMap<>();

    /** Monotonic per-session frame counter. */
    private final ConcurrentHashMap<String, AtomicLong> frameCounters = new ConcurrentHashMap<>();

    public OrchestrationService(VisionServiceClient visionClient,
                                NarrativeBridge narrativeBridge,
                                SessionRegistry sessionRegistry,
                                ObjectMapper objectMapper,
                                DownstreamHealth health) {
        this.visionClient = visionClient;
        this.narrativeBridge = narrativeBridge;
        this.sessionRegistry = sessionRegistry;
        this.objectMapper = objectMapper;
        this.health = health;
    }

    /**
     * Processes a single frame. Returns immediately with the in-flight
     * subscription so the caller can cancel it if the client disconnects.
     *
     * @param sessionId        operator/device session identifier
     * @param frame            parsed frame request from the client
     * @param ingestTimestamp  gateway-side timestamp when the frame was received (ms)
     * @param inFlightFlag     atomic flag cleared when the call settles (success or error)
     * @param metrics          per-session metrics tracker (nullable)
     */
    public Disposable processFrame(String sessionId, FrameRequest frame,
                                   long ingestTimestamp, AtomicBoolean inFlightFlag,
                                   FrameMetrics metrics) {
        frame.setSessionId(sessionId);
        health.recordFrameIngested();

        return visionClient.analyzeFrame(frame)
                .doOnSuccess(result -> {
                    long latencyMs = System.currentTimeMillis() - ingestTimestamp;
                    log.info("sessionId={} frame_ts={} latency_ms={} dropped=false",
                            sessionId, frame.getClientTimestamp(), latencyMs);
                    health.recordVisionSuccess();

                    if (metrics != null) {
                        metrics.recordProcessed(latencyMs);
                    }
                    if (result == null) {
                        // Empty body (e.g. 204): nothing to forward.
                        return;
                    }

                    // 1. Normalize the timestamp FIRST before publishing to any consumer.
                    //    Guarantees strict monotonicity per session and canonical UTC epoch seconds.
                    double normalizedTs = nextTimestamp(sessionId, frame.getClientTimestamp());
                    result.setTs(normalizedTs);
                    if (frame.getClientTimestamp() > 0) {
                        result.setClientTimestamp(frame.getClientTimestamp());
                    }

                    // 2. Telemetry to the client with normalized timestamp.
                    sendEnvelope(sessionId, WebSocketEnvelope.telemetry(sessionId, result));

                    // 3. Same frame offered to the narrative engine with identical normalized timestamp.
                    long frameId = frameCounters
                            .computeIfAbsent(sessionId, k -> new AtomicLong())
                            .incrementAndGet();
                    // Defensive: a narrative-layer problem must never turn a good
                    // frame into a telemetry_error or break the frame path.
                    try {
                        narrativeBridge.offer(sessionId, TelemetryFrame.from(result, frameId));
                    } catch (Exception e) {
                        log.warn("sessionId={} frame_ts={} narrative hand-off failed: {}",
                                sessionId, frame.getClientTimestamp(), e.getMessage());
                    }
                })
                .doOnError(e -> {
                    long latencyMs = System.currentTimeMillis() - ingestTimestamp;
                    log.warn("sessionId={} frame_ts={} latency_ms={} error={}",
                            sessionId, frame.getClientTimestamp(), latencyMs, e.getMessage());
                    String reason = classifyError(e);
                    health.recordVisionFailure(reason);
                    // Never let the client hang on a failed frame.
                    sendEnvelope(sessionId, WebSocketEnvelope.telemetryError(sessionId, reason));
                })
                .doFinally(signal -> inFlightFlag.set(false))
                .subscribe(v -> { }, e -> { /* already handled in doOnError */ });
    }

    /**
     * Processes a single binary frame (8-byte timestamp + 1-byte format + raw image bytes).
     */
    public Disposable processBinaryFrame(String sessionId, byte[] imageBytes,
                                         long clientTimestamp, String format,
                                         long ingestTimestamp, AtomicBoolean inFlightFlag,
                                         FrameMetrics metrics) {
        health.recordFrameIngested();

        return visionClient.analyzeBinaryFrame(imageBytes, sessionId, clientTimestamp, format)
                .doOnSuccess(result -> {
                    long latencyMs = System.currentTimeMillis() - ingestTimestamp;
                    log.info("sessionId={} frame_ts={} latency_ms={} dropped=false binary=true",
                            sessionId, clientTimestamp, latencyMs);
                    health.recordVisionSuccess();

                    if (metrics != null) {
                        metrics.recordProcessed(latencyMs);
                    }
                    if (result == null) {
                        return;
                    }

                    double normalizedTs = nextTimestamp(sessionId, clientTimestamp);
                    result.setTs(normalizedTs);
                    if (clientTimestamp > 0) {
                        result.setClientTimestamp(clientTimestamp);
                    }

                    sendEnvelope(sessionId, WebSocketEnvelope.telemetry(sessionId, result));

                    long frameId = frameCounters
                            .computeIfAbsent(sessionId, k -> new AtomicLong())
                            .incrementAndGet();
                    try {
                        narrativeBridge.offer(sessionId, TelemetryFrame.from(result, frameId));
                    } catch (Exception e) {
                        log.warn("sessionId={} frame_ts={} narrative hand-off failed: {}",
                                sessionId, clientTimestamp, e.getMessage());
                    }
                })
                .doOnError(e -> {
                    long latencyMs = System.currentTimeMillis() - ingestTimestamp;
                    log.warn("sessionId={} frame_ts={} latency_ms={} error={}",
                            sessionId, clientTimestamp, latencyMs, e.getMessage());
                    String reason = classifyError(e);
                    health.recordVisionFailure(reason);
                    sendEnvelope(sessionId, WebSocketEnvelope.telemetryError(sessionId, reason));
                })
                .doFinally(signal -> inFlightFlag.set(false))
                .subscribe(v -> { }, e -> { });
    }

    /**
     * Converts the client's epoch-millisecond timestamp to epoch seconds and
     * guarantees the result is strictly greater than the previous value for
     * this session.
     *
     * The narrative engine uses ts for windowing, blink rates and trend slope;
     * a non-increasing timestamp makes it drop frames or mis-measure intervals.
     * Client clocks are untrusted, so any out-of-order, zero or non-finite value
     * is clamped to (previous + epsilon) or to the gateway wall clock.
     *
     * Package-private so it can be unit tested directly.
     */
    /**
     * Converts the client's epoch-millisecond timestamp to canonical UTC epoch seconds and
     * guarantees the result is strictly greater than the previous value for this session.
     *
     * <p>Contract:
     * 1. Monotonicity: Every emitted timestamp is strictly greater than the previous one for the session.
     * 2. Canonical UTC: Representations are epoch seconds with sub-millisecond precision.
     * 3. Sanitisation: Missing (<= 0), malformed (NaN, infinite), or absurd future timestamps
     *    (> 24 hours ahead of gateway wall clock) fall back to the gateway's UTC wall clock.
     * 4. Out-of-order / Stale: Clamped to (previous + TS_EPSILON) to prevent session corruption.
     *
     * Package-private so it can be unit tested directly.
     */
    double nextTimestamp(String sessionId, long clientTimestampMs) {
        return nextTimestamp(sessionId, clientTimestampMs, System.currentTimeMillis());
    }

    double nextTimestamp(String sessionId, long clientTimestampMs, long serverWallClockMs) {
        double serverWallClockSec = serverWallClockMs / 1000.0;
        double candidate = clientTimestampMs / 1000.0;

        // Missing, non-positive, NaN, infinite, or absurd future (> 24h ahead of server UTC)
        final double normalizedCandidate = (!Double.isFinite(candidate) || candidate <= 0.0 || candidate > serverWallClockSec + 86400.0)
                ? serverWallClockSec
                : candidate;

        return lastTs.compute(sessionId, (k, previous) -> {
            if (previous == null) {
                return normalizedCandidate;
            }
            return normalizedCandidate > previous ? normalizedCandidate : previous + TS_EPSILON;
        });
    }

    /** Drops per-session state. Called when the client disconnects. */
    public void clearSession(String sessionId) {
        lastTs.remove(sessionId);
        frameCounters.remove(sessionId);
    }

    private void sendEnvelope(String sessionId, WebSocketEnvelope envelope) {
        try {
            sessionRegistry.sendToSession(sessionId, objectMapper.writeValueAsString(envelope));
        } catch (JsonProcessingException e) {
            log.error("sessionId={} failed to serialize envelope: {}", sessionId, e.getMessage());
        }
    }

    /** Maps reactive/HTTP errors to a stable string the client can display. */
    private String classifyError(Throwable e) {
        String name = e.getClass().getSimpleName();
        if (name.contains("TimeoutException")) return EnvelopeType.REASON_VISION_TIMEOUT;
        if (name.contains("WebClientResponseException")) return EnvelopeType.REASON_VISION_HTTP_ERROR;
        return EnvelopeType.REASON_VISION_ERROR;
    }
}
