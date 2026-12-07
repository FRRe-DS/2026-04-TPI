package ar.edu.utn.frre.m3.adapter.messaging;

import ar.edu.utn.frre.m3.adapter.persistence.entity.AvailabilityIntentJpaEntity;
import ar.edu.utn.frre.m3.adapter.persistence.entity.DriverJpaEntity;
import ar.edu.utn.frre.m3.adapter.persistence.repository.SpringDataAvailabilityIntentRepository;
import ar.edu.utn.frre.m3.adapter.persistence.repository.SpringDataDriverRepository;
import ar.edu.utn.frre.m3.application.solicitud.EstadoSolicitud;
import ar.edu.utn.frre.m3.application.solicitud.PuntoViaje;
import ar.edu.utn.frre.m3.application.solicitud.Solicitud;
import ar.edu.utn.frre.m3.application.solicitud.SolicitudRepository;
import ar.edu.utn.frre.m3.domain.IntentStatus;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;
import java.util.function.BooleanSupplier;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.amqp.core.Message;
import org.springframework.amqp.core.MessageBuilder;
import org.springframework.amqp.core.MessageDeliveryMode;
import org.springframework.amqp.rabbit.core.RabbitTemplate;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import static org.junit.jupiter.api.Assertions.*;

/**
 * T8 · De punta a punta contra un RabbitMQ real: M6 publica en {@code m6.events} y M3 consume de su cola.
 *
 * <p>Sólo corre si existe {@code M3_RABBIT_TEST_URL} (por ejemplo {@code amqp://guest:guest@127.0.0.1:55672}), igual que
 * la prueba de PostgreSQL. Usa una cola propia por ejecución para no mezclarse con otra. Sin {@code @Transactional}: el
 * consumidor corre en otro hilo y tiene que ver los datos ya confirmados.
 */
@SpringBootTest
@ActiveProfiles("test")
@EnabledIfEnvironmentVariable(named = "M3_RABBIT_TEST_URL", matches = ".+")
class M6EventsRabbitTest {

    static final String EXCHANGE = "m6.events";
    static final String QUEUE = "m3.trips.test-" + UUID.randomUUID().toString().substring(0, 8);
    static final ObjectMapper JSON = new ObjectMapper();

    @DynamicPropertySource
    static void rabbit(DynamicPropertyRegistry registry) {
        registry.add("spring.rabbitmq.addresses", () -> System.getenv("M3_RABBIT_TEST_URL"));
        registry.add("m3.integration.m6-events-enabled", () -> true);
        registry.add("m3.integration.m6-events.queue", () -> QUEUE);
        registry.add("management.health.rabbit.enabled", () -> true);
    }

    @Autowired RabbitTemplate rabbit;
    @Autowired SpringDataDriverRepository drivers;
    @Autowired SpringDataAvailabilityIntentRepository intents;
    @Autowired SolicitudRepository offers;
    @Autowired JdbcTemplate jdbc;

    UUID ana, request, trip;
    Solicitud offer;

    /** Ana aprobada, conectada, disponible y OCUPADA con una oferta que llegó por lote (sin id_viaje). */
    @BeforeEach
    void anaIsBusy() {
        ana = UUID.randomUUID(); request = UUID.randomUUID(); trip = UUID.randomUUID();
        Instant now = Instant.now();
        drivers.saveAndFlush(new DriverJpaEntity(ana, "ana-" + ana, "Ana", "APPROVED", 1L, now, now));
        intents.saveAndFlush(new AvailabilityIntentJpaEntity(UUID.randomUUID(), ana, null, true, true, IntentStatus.APPLIED,
                2, 2L, now, now, now, true));
        var punto = new PuntoViaje(-27.45, -58.98, null);
        offer = new Solicitud(UUID.randomUUID(), ana, UUID.randomUUID(), null, request, "PASAJEROS", punto, punto,
                EstadoSolicitud.ACEPTADO, now.plusSeconds(30), "ACEPTADO", now, now, 1);
        offers.insert(offer);
    }

    Map<String, Object> event(String type, Map<String, Object> payload) {
        Map<String, Object> e = new LinkedHashMap<>();
        e.put("eventId", UUID.randomUUID().toString());
        e.put("eventType", type);
        e.put("eventVersion", 1);
        e.put("occurredAt", Instant.now().toString());
        e.put("tripId", trip.toString());
        e.put("correlationId", "e2e-" + ana.toString().substring(0, 8));
        e.put("payload", payload);
        return e;
    }

    void publish(String routingKey, Object body) throws Exception {
        byte[] bytes = body instanceof String text ? text.getBytes(StandardCharsets.UTF_8) : JSON.writeValueAsBytes(body);
        Message message = MessageBuilder.withBody(bytes).setContentType("application/json")
                .setDeliveryMode(MessageDeliveryMode.PERSISTENT).build();
        rabbit.send(EXCHANGE, routingKey, message);
    }

    static void within(long millis, BooleanSupplier condition, String what) throws InterruptedException {
        long deadline = System.currentTimeMillis() + millis;
        while (System.currentTimeMillis() < deadline) {
            if (condition.getAsBoolean()) return;
            Thread.sleep(200);
        }
        fail("No pasó en " + millis + " ms: " + what);
    }

    AvailabilityIntentJpaEntity intentOfAna() {
        return intents.findByDriverId(ana).orElseThrow();
    }

    @Test @DisplayName("TripCreated y después TripCompleted: Ana queda CONECTADA (no DISPONIBLE) y la oferta con el viaje de M6")
    void createdThenCompletedLeavesAnaConnected() throws Exception {
        publish("trip.created", event("TripCreated", Map.of("requestId", request.toString(), "driverId", ana.toString(),
                "clientId", UUID.randomUUID().toString(), "vehicleId", UUID.randomUUID().toString(), "vehicleType", "AUTO")));
        within(10_000, () -> trip.equals(offers.findById(offer.id()).orElseThrow().idViaje()), "la oferta tenga id_viaje");

        publish("trip.completed", event("TripCompleted", Map.of("driverId", ana.toString(),
                "closure", Map.of("distanceKm", 4.2, "durationSeconds", 900))));
        within(10_000, () -> !intentOfAna().isOccupied(), "Ana deje de estar OCUPADA");
        assertTrue(intentOfAna().isConnected());
        assertFalse(intentOfAna().isAvailable());
    }

    @Test @DisplayName("El mismo TripCompleted dos veces: se aplica una sola vez")
    void sameEventTwiceChangesNothing() throws Exception {
        UUID tripOfOffer = trip;
        offers.updateIfVersion(offer.withIdViaje(tripOfOffer), offer.version());
        long before = drivers.findById(ana).orElseThrow().getVersion();
        var completed = event("TripCompleted", Map.of("driverId", ana.toString()));
        publish("trip.completed", completed);
        publish("trip.completed", completed);
        within(10_000, () -> !intentOfAna().isOccupied(), "Ana deje de estar OCUPADA");
        Thread.sleep(1_000);
        assertEquals(before + 1, drivers.findById(ana).orElseThrow().getVersion());
        assertEquals(1, jdbc.queryForObject("select count(*) from processed_events where event_id = ?", Integer.class,
                UUID.fromString((String) completed.get("eventId"))));
    }

    @Test @DisplayName("Un JSON roto llega a la cola de fallidos enseguida, sin reintentos")
    void brokenJsonGoesToDlqWithoutRetries() throws Exception {
        publish("trip.completed", "{");
        Message dead = rabbit.receive(QUEUE + ".dlq", 5_000);
        assertNotNull(dead, "el mensaje roto tendría que estar en la cola de fallidos en menos de 5 s");
        assertEquals("{", new String(dead.getBody(), StandardCharsets.UTF_8));
    }
}
