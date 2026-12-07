package ar.edu.utn.frre.m3.adapter.rest.contract;

import ar.edu.utn.frre.m3.domain.Document;
import ar.edu.utn.frre.m3.domain.DocumentType;
import ar.edu.utn.frre.m3.domain.DriverOperationalState;
import ar.edu.utn.frre.m3.domain.QualificationDecision;
import ar.edu.utn.frre.m3.domain.QualificationStatus;
import java.net.URI;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.temporal.ChronoUnit;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/** Traducción del vocabulario interno de M3 al del contrato M3 3.0.1 (valores en español, fechas y URLs). */
public final class ContractMappings {

    private ContractMappings() {}

    public static final ZoneId ARGENTINA = ZoneId.of("America/Argentina/Buenos_Aires");

    public static final Map<String, String> QUALIFICATION = Map.of(
            "PENDING", "PENDIENTE", "APPROVED", "APROBADA", "OBSERVED", "OBSERVADA",
            "SUSPENDED", "SUSPENDIDA", "REJECTED", "RECHAZADA");

    public static final Map<String, QualificationStatus> QUALIFICATION_BY_NAME = Map.of(
            "PENDIENTE", QualificationStatus.PENDING, "APROBADA", QualificationStatus.APPROVED,
            "OBSERVADA", QualificationStatus.OBSERVED, "SUSPENDIDA", QualificationStatus.SUSPENDED,
            "RECHAZADA", QualificationStatus.REJECTED);

    public static final Map<String, QualificationStatus> ACCION_TO_STATUS = Map.of(
            "APROBAR", QualificationStatus.APPROVED, "OBSERVAR", QualificationStatus.OBSERVED,
            "SUSPENDER", QualificationStatus.SUSPENDED, "RECHAZAR", QualificationStatus.REJECTED);

    public static final Map<DriverOperationalState, String> STATE = Map.of(
            DriverOperationalState.OFFLINE, "DESCONECTADO", DriverOperationalState.CONNECTED, "CONECTADO",
            DriverOperationalState.AVAILABLE, "DISPONIBLE", DriverOperationalState.BUSY, "OCUPADO");

    public static final Map<DocumentType, String> VEHICLE_DOCUMENT = Map.of(
            DocumentType.INSURANCE, "SEGURO", DocumentType.VEHICLE_REGISTRATION, "CEDULA_VERDE",
            DocumentType.VTV, "VTV");

    public static final Map<String, DocumentType> VEHICLE_DOCUMENT_BY_NAME = Map.of(
            "SEGURO", DocumentType.INSURANCE, "CEDULA_VERDE", DocumentType.VEHICLE_REGISTRATION,
            "VTV", DocumentType.VTV);

    public static String habilitacion(String qualificationStatus) {
        return qualificationStatus == null ? null : QUALIFICATION.getOrDefault(qualificationStatus, qualificationStatus);
    }

    public static String accion(QualificationDecision decision) {
        if (decision.previousStatus() == null) {
            return "ALTA";
        }
        return switch (decision.newStatus()) {
            case APPROVED -> "APROBAR";
            case OBSERVED -> "OBSERVAR";
            case SUSPENDED -> "SUSPENDER";
            case REJECTED -> "RECHAZAR";
            case PENDING -> "ALTA";
        };
    }

    /** Categorías de servicio del vehículo → tipos del contrato: STANDARD, PREMIUM y PETS son PASAJEROS; DELIVERY es ENVIOS. */
    public static List<String> serviceTypes(Set<String> categories) {
        if (categories == null) return List.of();
        var types = new LinkedHashSet<String>();
        for (String category : categories) types.add("DELIVERY".equals(category) ? "ENVIOS" : "PASAJEROS");
        return List.copyOf(types);
    }

    public static String utc(Instant instant) {
        return instant == null ? null : instant.truncatedTo(ChronoUnit.MILLIS).toString();
    }

    public static LocalDate fecha(Instant instant) {
        return instant == null ? null : LocalDate.ofInstant(instant, ARGENTINA);
    }

    /**
     * Valida una URL {@code http}/{@code https} de hasta 500 caracteres y la normaliza agregando {@code /}
     * cuando no tiene path ({@code https://host} -> {@code https://host/}).
     */
    public static String normalizeHttpUrl(String raw) {
        if (raw == null || raw.isBlank() || raw.length() > 500) {
            throw new IllegalArgumentException("url_archivo debe ser una URL http o https de hasta 500 caracteres.");
        }
        String trimmed = raw.trim();
        if (!trimmed.matches("(?i)^https?://.*")) {
            throw new IllegalArgumentException("url_archivo debe comenzar con http:// o https://.");
        }
        URI parsed;
        try {
            parsed = URI.create(trimmed);
        } catch (IllegalArgumentException ex) {
            throw new IllegalArgumentException("url_archivo no es una URI válida.");
        }
        if (parsed.getHost() == null || parsed.getHost().isBlank()) {
            throw new IllegalArgumentException("url_archivo debe incluir un host válido.");
        }
        if (parsed.getRawPath() == null || parsed.getRawPath().isEmpty()) {
            int q = trimmed.indexOf('?');
            int f = trimmed.indexOf('#');
            int split = (q >= 0 && f >= 0) ? Math.min(q, f) : Math.max(q, f);
            String withSlash = split < 0 ? trimmed + "/" : trimmed.substring(0, split) + "/" + trimmed.substring(split);
            if (withSlash.length() > 500) {
                throw new IllegalArgumentException("url_archivo supera los 500 caracteres.");
            }
            return withSlash;
        }
        return trimmed;
    }

    /** {@code url_archivo}: sólo si la referencia guardada es http(s); si no, null. */
    public static String urlArchivo(Document d) {
        String ref = d.getStorageReference();
        if (ref == null || !ref.matches("(?i)^https?://.*")) {
            return null;
        }
        try {
            return normalizeHttpUrl(ref);
        } catch (IllegalArgumentException ex) {
            return ref;
        }
    }

    public static String estadoDocumento(Document d, Instant now) {
        return d.isExpired(now) ? "VENCIDO" : "VIGENTE";
    }
}
