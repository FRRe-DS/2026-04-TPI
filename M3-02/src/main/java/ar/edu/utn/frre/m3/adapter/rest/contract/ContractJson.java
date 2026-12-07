package ar.edu.utn.frre.m3.adapter.rest.contract;

import com.fasterxml.jackson.databind.JsonNode;
import java.time.Instant;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

/** Lectura estricta de payloads JSON del contrato M3 3.0.1 con errores {@code 400 SOLICITUD_INVALIDA}. */
final class ContractJson {

    private ContractJson() {}

    static void requireObject(JsonNode node) {
        if (node == null || !node.isObject()) {
            throw new IllegalArgumentException("El cuerpo de la solicitud no es válido.");
        }
    }

    static String text(JsonNode body, String field) {
        JsonNode value = body.get(field);
        if (value == null || !value.isTextual() || value.asText().isBlank()) {
            throw new IllegalArgumentException(field + " es obligatorio.");
        }
        return value.asText();
    }

    static String textMax(JsonNode body, String field, int maxLength) {
        String value = text(body, field).trim();
        if (value.isEmpty() || value.length() > maxLength) {
            throw new IllegalArgumentException(field + " debe tener entre 1 y " + maxLength + " caracteres.");
        }
        return value;
    }

    static String optionalTextMax(JsonNode body, String field, int maxLength) {
        if (!body.has(field) || body.get(field).isNull()) {
            return null;
        }
        JsonNode value = body.get(field);
        if (!value.isTextual()) {
            throw new IllegalArgumentException(field + " debe ser texto.");
        }
        String text = value.asText();
        if (text.length() > maxLength) {
            throw new IllegalArgumentException(field + " no puede superar los " + maxLength + " caracteres.");
        }
        return text;
    }

    static UUID uuid(JsonNode body, String field) {
        try {
            return UUID.fromString(text(body, field));
        } catch (IllegalArgumentException ex) {
            throw new IllegalArgumentException(field + " debe ser un UUID.");
        }
    }

    static Instant instant(JsonNode body, String field) {
        try {
            return Instant.parse(text(body, field));
        } catch (DateTimeParseException ex) {
            throw new IllegalArgumentException(field + " debe ser una fecha y hora ISO 8601 en UTC.");
        }
    }

    static LocalDate localDate(JsonNode body, String field) {
        try {
            return LocalDate.parse(text(body, field));
        } catch (DateTimeParseException ex) {
            throw new IllegalArgumentException(field + " debe tener formato de fecha YYYY-MM-DD.");
        }
    }

    static int integer(JsonNode body, String field) {
        JsonNode value = body.get(field);
        if (value == null || !value.isIntegralNumber()) {
            throw new IllegalArgumentException(field + " debe ser un número entero.");
        }
        if (!value.canConvertToInt()) {
            throw new ar.edu.utn.frre.m3.domain.exception.DomainValidationException(field + " está fuera del rango permitido.");
        }
        return value.asInt();
    }

    static double number(JsonNode body, String field, double min, double max) {
        JsonNode value = body.get(field);
        if (value == null || !value.isNumber() || value.asDouble() < min || value.asDouble() > max) {
            throw new IllegalArgumentException(field + " debe ser un número entre " + min + " y " + max + ".");
        }
        return value.asDouble();
    }

    static List<String> nonEmptyTextList(JsonNode body, String field) {
        JsonNode array = body.get(field);
        if (array == null || !array.isArray() || array.isEmpty()) {
            throw new IllegalArgumentException(field + " debe ser una lista con al menos un elemento.");
        }
        List<String> values = new ArrayList<>();
        for (JsonNode item : array) {
            if (item == null || !item.isTextual() || item.asText().isBlank()) {
                throw new IllegalArgumentException(field + " debe contener textos no vacíos.");
            }
            values.add(item.asText());
        }
        return values;
    }
}
