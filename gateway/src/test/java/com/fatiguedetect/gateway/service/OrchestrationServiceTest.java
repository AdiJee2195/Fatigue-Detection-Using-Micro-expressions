package com.fatiguedetect.gateway.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fatiguedetect.gateway.client.NarrativeBridge;
import com.fatiguedetect.gateway.client.VisionServiceClient;
import com.fatiguedetect.gateway.dto.FrameRequest;
import com.fatiguedetect.gateway.dto.InferenceResult;
import com.fatiguedetect.gateway.dto.TelemetryFrame;
import com.fatiguedetect.gateway.dto.WebSocketEnvelope;
import com.fatiguedetect.gateway.websocket.FrameMetrics;
import com.fatiguedetect.gateway.websocket.SessionRegistry;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.Mockito;
import reactor.core.publisher.Mono;

import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Unit tests for the frame pipeline glue: timestamp normalisation, the telemetry
 * envelope, the hand-off to the narrative bridge, and in-flight flag release.
 */
class OrchestrationServiceTest {

    private static final String SESSION = "op-1";
    private static final String OTHER_SESSION = "op-2";

    private VisionServiceClient visionClient;
    private NarrativeBridge narrativeBridge;
    private SessionRegistry sessionRegistry;
    private DownstreamHealth health;
    private OrchestrationService service;

    @BeforeEach
    void setUp() {
        visionClient = Mockito.mock(VisionServiceClient.class);
        narrativeBridge = Mockito.mock(NarrativeBridge.class);
        sessionRegistry = Mockito.mock(SessionRegistry.class);
        health = new DownstreamHealth();
        Mockito.when(visionClient.analyzeFrame(Mockito.any(FrameRequest.class)))
                .thenReturn(Mono.just(fakeResult()));
        service = new OrchestrationService(visionClient, narrativeBridge, sessionRegistry,
                new ObjectMapper(), health);
    }

    // ---- timestamp contract --------------------------------------------------

    @Test
    void convertsClientMillisToEpochSecondsAndNeverGoesBackwards() {
        assertEquals(1_700_000_000.0, service.nextTimestamp(SESSION, 1_700_000_000_000L), 1e-9);
        assertEquals(1_700_000_003.0, service.nextTimestamp(SESSION, 1_700_000_003_000L), 1e-9);

        double duplicate = service.nextTimestamp(SESSION, 1_700_000_003_000L);
        assertTrue(duplicate > 1_700_000_003.0, "a repeated client timestamp must still increase");

        double backwards = service.nextTimestamp(SESSION, 1_000L);
        assertTrue(backwards > duplicate, "an out-of-order client clock must not move time backwards");

        double absentClock = service.nextTimestamp(SESSION, 0L);
        assertTrue(absentClock > backwards, "a missing client clock must fall back to strictly-increasing time");
    }

    @Test
    void timestampsAreSecondsNotMilliseconds() {
        double ts = service.nextTimestamp(SESSION, 1_700_000_000_000L);
        assertTrue(ts < 1e10, "the narrative engine expects epoch SECONDS; ms values would break its windows");
    }

    @Test
    void sessionsKeepIndependentClocks() {
        service.nextTimestamp(SESSION, 1_700_000_100_000L);
        assertEquals(1_700_000_000.0, service.nextTimestamp(OTHER_SESSION, 1_700_000_000_000L), 1e-9);
    }

    @Test
    void clearSessionResetsPerSessionState() {
        service.nextTimestamp(SESSION, 1_700_000_100_000L);
        service.clearSession(SESSION);
        // A fresh session may accept an earlier timestamp again.
        assertEquals(1_700_000_000.0, service.nextTimestamp(SESSION, 1_700_000_000_000L), 1e-9);
    }

    @Test
    void handlesMalformedAbsentAndFutureTimestampsWithSanitization() {
        long mockServerNow = 1_700_000_050_000L; // 1,700,000,050.0 seconds

        // Missing (0L)
        double absent = service.nextTimestamp(SESSION, 0L, mockServerNow);
        assertEquals(1_700_000_050.0, absent, 1e-5);

        // Negative (-500L)
        double negative = service.nextTimestamp(SESSION, -500L, mockServerNow);
        assertEquals(1_700_000_050.001, negative, 1e-5);

        // Absurd future (> 24h ahead: e.g. 5 days ahead) clamped to server now, then monotonic
        long absurdFuture = mockServerNow + (5L * 86_400_000L);
        double clampedFuture = service.nextTimestamp(SESSION, absurdFuture, mockServerNow);
        assertEquals(1_700_000_050.002, clampedFuture, 1e-5);

        // Out-of-order stale frame: clamped to previous + epsilon
        double stale = service.nextTimestamp(SESSION, 1_600_000_000_000L, mockServerNow);
        assertEquals(1_700_000_050.003, stale, 1e-5);
    }

    // ---- pipeline behaviour --------------------------------------------------

    @Test
    void pushesTelemetryAndOffersTheFrameToTheNarrativeBridge() throws Exception {
        AtomicBoolean inFlight = new AtomicBoolean(false);
        FrameMetrics metrics = new FrameMetrics();

        service.processFrame(SESSION, frame(1_700_000_000_000L), System.currentTimeMillis(), inFlight, metrics);

        assertFalse(inFlight.get(), "doFinally must always release the in-flight flag");

        ArgumentCaptor<String> envelopes = ArgumentCaptor.forClass(String.class);
        Mockito.verify(sessionRegistry).sendToSession(Mockito.eq(SESSION), envelopes.capture());
        JsonNode sent = new ObjectMapper().readTree(envelopes.getValue());
        assertEquals("telemetry", sent.get("type").asText());
        assertEquals(SESSION, sent.get("sessionId").asText());
        assertEquals(0.10, sent.get("payload").get("risk_score").asDouble(), 1e-9);
        assertEquals(1_700_000_000.0, sent.get("payload").get("ts").asDouble(), 1e-9);
        assertEquals(1_700_000_000_000L, sent.get("payload").get("client_timestamp").asLong());
        assertTrue(sent.get("timestamp").asLong() > 0, "the envelope carries a gateway timestamp");

        ArgumentCaptor<TelemetryFrame> frames = ArgumentCaptor.forClass(TelemetryFrame.class);
        Mockito.verify(narrativeBridge).offer(Mockito.eq(SESSION), frames.capture());
        TelemetryFrame frame = frames.getValue();
        assertEquals(1_700_000_000.0, frame.getTs(), 1e-9);
        assertEquals(1_700_000_000_000L, frame.getClientTimestamp());
        assertEquals(1, frame.getFrameId());
        assertEquals(0.05, frame.getClassProbs().get("microsleep"), 1e-9);

        // Crucial regression check: Browser and Narrative Bridge received IDENTICAL normalized timestamp
        assertEquals(sent.get("payload").get("ts").asDouble(), frame.getTs(), 1e-9);

        assertEquals(1, metrics.getFramesProcessed());
        assertEquals(0, metrics.getFramesDropped());
    }

    @Test
    void regressionBrowserAndXaiTimestampEquivalenceNeverDesync() throws Exception {
        // Reproduce scenario where vision service returns arbitrary initial ts (e.g. 42.0)
        InferenceResult initialResult = fakeResult();
        initialResult.setTs(42.0); // advisory / unnormalized
        Mockito.when(visionClient.analyzeFrame(Mockito.any(FrameRequest.class)))
                .thenReturn(Mono.just(initialResult));

        long clientCaptureMs = 1_700_000_500_123L;
        service.processFrame(SESSION, frame(clientCaptureMs), System.currentTimeMillis(), new AtomicBoolean(), null);

        ArgumentCaptor<String> envelopes = ArgumentCaptor.forClass(String.class);
        Mockito.verify(sessionRegistry).sendToSession(Mockito.eq(SESSION), envelopes.capture());
        JsonNode sent = new ObjectMapper().readTree(envelopes.getValue());
        double browserTs = sent.get("payload").get("ts").asDouble();

        ArgumentCaptor<TelemetryFrame> frames = ArgumentCaptor.forClass(TelemetryFrame.class);
        Mockito.verify(narrativeBridge).offer(Mockito.eq(SESSION), frames.capture());
        double xaiTs = frames.getValue().getTs();

        // Both MUST be normalized to ~1_700_000_500.123
        assertEquals(1_700_000_500.123, browserTs, 1e-9);
        assertEquals(1_700_000_500.123, xaiTs, 1e-9);
        assertEquals(browserTs, xaiTs, 1e-9, "Browser and XAI timestamps must be identical");
    }

    @Test
    void frameIdsIncreasePerSession() {
        service.processFrame(SESSION, frame(1_700_000_000_000L), System.currentTimeMillis(), new AtomicBoolean(), null);
        service.processFrame(SESSION, frame(1_700_000_000_100L), System.currentTimeMillis(), new AtomicBoolean(), null);
        service.processFrame(OTHER_SESSION, frame(1_700_000_000_200L), System.currentTimeMillis(), new AtomicBoolean(), null);

        ArgumentCaptor<TelemetryFrame> frames = ArgumentCaptor.forClass(TelemetryFrame.class);
        Mockito.verify(narrativeBridge, Mockito.times(3)).offer(Mockito.anyString(), frames.capture());
        List<TelemetryFrame> all = frames.getAllValues();
        assertEquals(1, all.get(0).getFrameId());
        assertEquals(2, all.get(1).getFrameId());
        assertEquals(1, all.get(2).getFrameId(), "a different session restarts the counter");
        assertTrue(all.get(1).getTs() > all.get(0).getTs(), "timestamps must increase across frames");
    }

    @Test
    void visionFailureYieldsTelemetryErrorAndOffersNothingDownstream() throws Exception {
        Mockito.when(visionClient.analyzeFrame(Mockito.any(FrameRequest.class)))
                .thenReturn(Mono.error(new IllegalStateException("connection refused")));
        AtomicBoolean inFlight = new AtomicBoolean(false);
        FrameMetrics metrics = new FrameMetrics();

        service.processFrame(SESSION, frame(1_700_000_000_000L), System.currentTimeMillis(), inFlight, metrics);

        assertFalse(inFlight.get(), "the flag must be released on the error path too");

        ArgumentCaptor<String> envelopes = ArgumentCaptor.forClass(String.class);
        Mockito.verify(sessionRegistry).sendToSession(Mockito.eq(SESSION), envelopes.capture());
        JsonNode sent = new ObjectMapper().readTree(envelopes.getValue());
        assertEquals("telemetry_error", sent.get("type").asText());
        assertEquals("vision_service_error", sent.get("payload").get("reason").asText());

        Mockito.verify(narrativeBridge, Mockito.never()).offer(Mockito.anyString(), Mockito.any());
        assertEquals(0, metrics.getFramesProcessed());
        assertEquals(0, metrics.getFramesDropped(), "a failed inference is not a dropped frame");
    }

    @Test
    void visionHttpErrorIsClassifiedDistinctly() throws Exception {
        Mockito.when(visionClient.analyzeFrame(Mockito.any(FrameRequest.class)))
                .thenReturn(Mono.error(new org.springframework.web.reactive.function.client
                        .WebClientResponseException(500, "Server Error", null, null, null)));

        service.processFrame(SESSION, frame(1_700_000_000_000L), System.currentTimeMillis(), new AtomicBoolean(), null);

        ArgumentCaptor<String> envelopes = ArgumentCaptor.forClass(String.class);
        Mockito.verify(sessionRegistry).sendToSession(Mockito.eq(SESSION), envelopes.capture());
        JsonNode sent = new ObjectMapper().readTree(envelopes.getValue());
        assertEquals("vision_service_http_error", sent.get("payload").get("reason").asText());
    }

    @Test
    void visionOutcomesAreRecordedForHealthReporting() {
        service.processFrame(SESSION, frame(1_700_000_000_000L), System.currentTimeMillis(),
                new AtomicBoolean(), null);
        assertTrue(health.getFramesIngested() > 0, "every dispatched frame is counted as ingested");
        assertFalse(health.visionDegraded(), "a successful inference must clear the degraded state");

        Mockito.when(visionClient.analyzeFrame(Mockito.any(FrameRequest.class)))
                .thenReturn(Mono.<InferenceResult>error(new java.util.concurrent.TimeoutException("slow")));
        service.processFrame(SESSION, frame(1_700_000_001_000L), System.currentTimeMillis(),
                new AtomicBoolean(), null);

        assertTrue(health.visionDegraded(), "a failure with no later success means degraded");
        assertEquals("vision_service_timeout", health.snapshot(1).get("vision") instanceof java.util.Map<?, ?> v
                ? v.get("lastErrorReason") : null);
    }

    @Test
    void telemetrySurvivesAnUnavailableNarrativeService() throws Exception {
        // Even a bridge that throws on every offer must not corrupt the frame path.
        Mockito.doThrow(new IllegalStateException("bridge down"))
                .when(narrativeBridge).offer(Mockito.anyString(), Mockito.any(TelemetryFrame.class));
        FrameMetrics metrics = new FrameMetrics();

        service.processFrame(SESSION, frame(1_700_000_000_000L), System.currentTimeMillis(), new AtomicBoolean(), metrics);

        ArgumentCaptor<String> envelopes = ArgumentCaptor.forClass(String.class);
        Mockito.verify(sessionRegistry, Mockito.times(1)).sendToSession(Mockito.eq(SESSION), envelopes.capture());
        JsonNode sent = new ObjectMapper().readTree(envelopes.getValue());
        assertEquals("telemetry", sent.get("type").asText(),
                "a narrative failure must not turn a good frame into a telemetry_error");
        assertEquals(1, metrics.getFramesProcessed());
    }

    @Test
    void processBinaryFrameProcessesAndPublishesTelemetry() throws Exception {
        Mockito.when(visionClient.analyzeBinaryFrame(Mockito.any(byte[].class), Mockito.eq(SESSION), Mockito.anyLong(), Mockito.anyString()))
                .thenReturn(Mono.just(fakeResult()));

        byte[] jpegBytes = new byte[]{ (byte) 0xFF, (byte) 0xD8, (byte) 0xFF, (byte) 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46 };
        AtomicBoolean inFlight = new AtomicBoolean(true);
        FrameMetrics metrics = new FrameMetrics();

        service.processBinaryFrame(SESSION, jpegBytes, 1_700_000_000_000L, "image/jpeg",
                System.currentTimeMillis(), inFlight, metrics);

        assertFalse(inFlight.get(), "in-flight flag must be cleared when binary frame finishes");
        assertEquals(1, metrics.getFramesProcessed());

        ArgumentCaptor<String> envelopes = ArgumentCaptor.forClass(String.class);
        Mockito.verify(sessionRegistry, Mockito.times(1)).sendToSession(Mockito.eq(SESSION), envelopes.capture());
        JsonNode sent = new ObjectMapper().readTree(envelopes.getValue());
        assertEquals("telemetry", sent.get("type").asText());
        assertEquals(SESSION, sent.get("sessionId").asText());
    }

    // ---- fixtures ------------------------------------------------------------

    private static FrameRequest frame(long timestampMs) {
        FrameRequest request = new FrameRequest();
        request.setFrame("ZmFrZQ==");
        request.setClientTimestamp(timestampMs);
        return request;
    }

    private static InferenceResult fakeResult() {
        InferenceResult result = new InferenceResult();
        result.setClassProbs(Map.of("microsleep", 0.05, "neutral", 0.90, "yawning", 0.05));
        result.setPFatigue(0.10);
        result.setRiskScore(0.10);
        result.setInferenceLatencyMs(30.0);
        result.setEar(0.27);
        result.setAu(Map.of("AU4", 1.0));
        result.setAuIntensities(Map.of("AU4", 0.2));
        result.setActiveAus(Map.of("AU4", false));
        result.setFaceDetected(true);
        return result;
    }
}
