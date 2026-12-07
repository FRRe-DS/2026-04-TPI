package ar.edu.utn.frre.m3.adapter.messaging;

import ar.edu.utn.frre.m3.application.location.GeoPosition;
import ar.edu.utn.frre.m3.application.viaje.TripEventService;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.util.UUID;
import java.util.regex.Pattern;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.amqp.AmqpRejectAndDontRequeueException;
import org.springframework.amqp.core.Message;
import org.springframework.amqp.rabbit.annotation.RabbitListener;

/**
 * T8 · Consumidor de la cola {@code m3.trips}: eventos de viaje de M6 (contrato M6 3.0.0, {@code EventEnvelope}).
 *
 * <p>Lee el cuerpo como JSON aunque falte el {@code content-type}. Acepta el sobre del contrato ({@code tripId} en la raíz)
 * y el del G05 ({@code tripId} y {@code requestId} dentro del {@code payload}; sin {@code eventVersion} se toma 1).
 * Un mensaje que no se puede leer lanza {@link AmqpRejectAndDontRequeueException}: va a la cola de fallidos sin
 * reintentos. No loguea valores del mensaje, sólo ids ya convertidos a UUID.
 *
 * <p>Se crea sólo con {@code M6_EVENTS_ENABLED=true}: es un {@code @Bean} de {@link M6EventsConfig}, no un componente.
 */
public class M6TripEventsListener {

    private static final Logger log = LoggerFactory.getLogger(M6TripEventsListener.class);
    /** Correlación que se reenvía a M4 y se guarda en la auditoría: sólo caracteres seguros. Si no, se usa el eventId. */
    private static final Pattern SAFE_CORRELATION = Pattern.compile("[A-Za-z0-9._:-]{1,100}");

    private final TripEventService events;
    private final ObjectMapper json;

    public M6TripEventsListener(TripEventService events, ObjectMapper json) {
        this.events = events;
        this.json = json;
    }

    @RabbitListener(queues = "${m3.integration.m6-events.queue:m3.trips}", containerFactory = "m6EventsContainerFactory")
    public void onMessage(Message message) {
        handle(message.getBody());
    }

    void handle(byte[] body) {
        JsonNode root = parse(body);
        UUID eventId = uuid(root.get("eventId"), "eventId");
        String type = text(root.get("eventType"), "eventType");
        JsonNode version = root.get("eventVersion");
        if (version != null && !version.isNull() && (!version.canConvertToInt() || version.asInt() != 1))
            throw reject("eventVersion no soportada (M3 lee la versión 1)");
        switch (type) {
            case "TripCreated", "TripCompleted", "TripCancelled" -> { }
            default -> {
                log.debug("[M6-EVENTOS] event={} de un tipo que M3 no usa: se ignora", eventId);
                return;
            }
        }
        JsonNode payload = root.get("payload");
        if (payload == null || !payload.isObject()) throw reject("falta payload");
        UUID tripId = root.hasNonNull("tripId") ? uuid(root.get("tripId"), "tripId") : uuid(payload.get("tripId"), "tripId");
        UUID driverId = uuid(payload.get("driverId"), "driverId");
        String correlation = correlation(root.get("correlationId"));
        switch (type) {
            case "TripCreated" -> events.tripCreated(eventId, driverId, uuid(payload.get("requestId"), "requestId"), tripId);
            case "TripCompleted" -> events.tripFinished(eventId, "TripCompleted", driverId, tripId, null,
                    finalPosition(payload.get("closure")), correlation);
            default -> events.tripFinished(eventId, "TripCancelled", driverId, tripId,
                    payload.hasNonNull("requestId") ? uuid(payload.get("requestId"), "requestId") : null, null, correlation);
        }
    }

    private JsonNode parse(byte[] body) {
        try {
            JsonNode root = body == null ? null : json.readTree(body);
            if (root == null || !root.isObject()) throw reject("el mensaje no es un objeto JSON");
            return root;
        } catch (IOException invalid) {
            throw reject("el mensaje no es JSON válido");
        }
    }

    private static UUID uuid(JsonNode node, String field) {
        if (node == null || !node.isTextual()) throw reject("falta " + field + " o no es texto");
        try {
            return UUID.fromString(node.asText());
        } catch (IllegalArgumentException notUuid) {
            throw reject(field + " no es un UUID");
        }
    }

    private static String text(JsonNode node, String field) {
        if (node == null || !node.isTextual() || node.asText().isBlank()) throw reject("falta " + field);
        return node.asText();
    }

    private static String correlation(JsonNode node) {
        if (node == null || !node.isTextual()) return null;
        String value = node.asText();
        return SAFE_CORRELATION.matcher(value).matches() ? value : null;
    }

    /** Punto donde terminó el viaje: sólo si vienen las dos coordenadas y están en rango. */
    private static GeoPosition finalPosition(JsonNode closure) {
        if (closure == null || !closure.isObject()) return null;
        JsonNode lat = closure.get("finalLatitude"), lon = closure.get("finalLongitude");
        if (lat == null || lon == null || !lat.isNumber() || !lon.isNumber()) return null;
        double latitude = lat.asDouble(), longitude = lon.asDouble();
        if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) return null;
        return new GeoPosition(latitude, longitude);
    }

    private static AmqpRejectAndDontRequeueException reject(String why) {
        return new AmqpRejectAndDontRequeueException("Evento de M6 inválido: " + why);
    }
}
