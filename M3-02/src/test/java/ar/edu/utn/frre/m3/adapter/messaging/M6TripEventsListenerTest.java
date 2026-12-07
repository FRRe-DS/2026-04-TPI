package ar.edu.utn.frre.m3.adapter.messaging;

import ar.edu.utn.frre.m3.application.location.GeoPosition;
import ar.edu.utn.frre.m3.application.viaje.TripEventService;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;
import java.util.function.Consumer;
import java.util.stream.Stream;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import org.springframework.amqp.AmqpRejectAndDontRequeueException;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

/**
 * T8 · Lector de los mensajes de M6 en la cola {@code m3.trips}. Acepta el sobre del contrato M6 3.0.0 ({@code tripId}
 * en la raíz) y el del G05 ({@code tripId} y {@code requestId} dentro del {@code payload}). Un mensaje que no se puede
 * leer va a la cola de fallidos sin reintentos ({@link AmqpRejectAndDontRequeueException}).
 */
class M6TripEventsListenerTest {

    static final ObjectMapper JSON = new ObjectMapper();
    static final UUID ANA = UUID.randomUUID(), TRIP = UUID.randomUUID(), REQUEST = UUID.randomUUID();

    TripEventService events;
    M6TripEventsListener listener;

    @BeforeEach
    void setUp() {
        events = mock(TripEventService.class);
        listener = new M6TripEventsListener(events, JSON);
    }

    /** Sobre del contrato M6 3.0.0. */
    static Map<String, Object> envelope(String type, Map<String, Object> payload) {
        Map<String, Object> e = new LinkedHashMap<>();
        e.put("eventId", UUID.randomUUID().toString());
        e.put("eventType", type);
        e.put("eventVersion", 1);
        e.put("occurredAt", "2026-12-01T18:00:00Z");
        e.put("tripId", TRIP.toString());
        e.put("correlationId", "corr-9");
        e.put("payload", payload);
        return e;
    }

    static Map<String, Object> payload(Object... keyValues) {
        Map<String, Object> p = new LinkedHashMap<>();
        for (int i = 0; i < keyValues.length; i += 2) p.put((String) keyValues[i], keyValues[i + 1]);
        return p;
    }

    static byte[] bytes(Object message) {
        try {
            return message instanceof String text ? text.getBytes(StandardCharsets.UTF_8) : JSON.writeValueAsBytes(message);
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    @Test @DisplayName("TripCompleted del contrato: llama a tripFinished con el viaje, la conductora y la ubicación final")
    void contractCompletedCallsTripFinished() {
        var message = envelope("TripCompleted", payload("driverId", ANA.toString(),
                "closure", payload("distanceKm", 4.2, "durationSeconds", 900, "finalLatitude", -27.46, "finalLongitude", -58.99)));
        listener.handle(bytes(message));
        verify(events).tripFinished(UUID.fromString((String) message.get("eventId")), "TripCompleted", ANA, TRIP, null,
                new GeoPosition(-27.46, -58.99), "corr-9");
    }

    @Test @DisplayName("Sobre del G05 (tripId y requestId dentro del payload, sin eventVersion): también se lee")
    void g05EnvelopeWithTripIdInPayload() {
        var message = envelope("TripCancelled", payload("tripId", TRIP.toString(), "requestId", REQUEST.toString(),
                "driverId", ANA.toString(), "cancelledBy", "CLIENT"));
        message.remove("tripId");
        message.remove("eventVersion");
        message.put("producer", "m6-g05");
        listener.handle(bytes(message));
        verify(events).tripFinished(any(), eq("TripCancelled"), eq(ANA), eq(TRIP), eq(REQUEST), isNull(), eq("corr-9"));
    }

    @Test @DisplayName("TripCreated: llama a tripCreated con la solicitud de M5 y el viaje de M6")
    void createdCallsTripCreated() {
        var message = envelope("TripCreated", payload("requestId", REQUEST.toString(), "driverId", ANA.toString(), "vehicleType", "AUTO"));
        listener.handle(bytes(message));
        verify(events).tripCreated(UUID.fromString((String) message.get("eventId")), ANA, REQUEST, TRIP);
    }

    @Test @DisplayName("closure con latitud pero sin longitud: libera sin reubicar")
    void halfClosureMeansNoRelocation() {
        listener.handle(bytes(envelope("TripCompleted", payload("driverId", ANA.toString(), "closure", payload("finalLatitude", -27.46)))));
        verify(events).tripFinished(any(), eq("TripCompleted"), eq(ANA), eq(TRIP), isNull(), isNull(), anyString());
    }

    @Test @DisplayName("Otros tipos (DriverArrived, TripStarted): se ignoran")
    void unknownTypeIsIgnored() {
        listener.handle(bytes(envelope("TripStarted", payload("driverId", ANA.toString(), "clientId", UUID.randomUUID().toString()))));
        verifyNoInteractions(events);
    }

    static Stream<Arguments> unreadable() {
        Map<String, Consumer<Map<String, Object>>> broken = new LinkedHashMap<>();
        broken.put("sin eventId", m -> m.remove("eventId"));
        broken.put("eventVersion 2", m -> m.put("eventVersion", 2));
        broken.put("sin tripId en ningún lado", m -> m.remove("tripId"));
        broken.put("driverId que no es UUID", m -> ((Map<String, Object>) m.get("payload")).put("driverId", "no-es-uuid"));
        broken.put("sin payload", m -> m.remove("payload"));
        Stream<Arguments> cases = broken.entrySet().stream().map(c -> {
            var message = envelope("TripCompleted", payload("driverId", ANA.toString()));
            c.getValue().accept(message);
            return Arguments.of(c.getKey(), bytes(message));
        });
        var createdWithoutRequest = envelope("TripCreated", payload("driverId", ANA.toString()));
        return Stream.concat(cases, Stream.of(Arguments.of("JSON roto", bytes("{")),
                Arguments.of("TripCreated sin requestId", bytes(createdWithoutRequest))));
    }

    @ParameterizedTest(name = "{0}: a la cola de fallidos sin reintentos")
    @MethodSource("unreadable")
    @DisplayName("Mensajes que no se pueden leer")
    void rejects(String why, byte[] body) {
        assertThrows(AmqpRejectAndDontRequeueException.class, () -> listener.handle(body), why);
        verifyNoInteractions(events);
    }
}
