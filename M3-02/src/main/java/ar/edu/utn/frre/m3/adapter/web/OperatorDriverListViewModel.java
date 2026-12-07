package ar.edu.utn.frre.m3.adapter.web;

import ar.edu.utn.frre.m3.application.usecase.DriverWorkspaceService.DriverFiles;
import ar.edu.utn.frre.m3.domain.Document;
import ar.edu.utn.frre.m3.domain.DocumentStatus;
import ar.edu.utn.frre.m3.domain.Driver;
import ar.edu.utn.frre.m3.domain.QualificationStatus;
import ar.edu.utn.frre.m3.domain.Vehicle;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.UUID;

/**
 * Presentation model for the operator's driver list.
 *
 * <p>Groups drivers by what the operator has to do with them: "to review" (pending or observed) comes first and
 * gets the primary action; approved and suspended drivers only offer "view profile". Each row carries a short
 * reason built from the driver's current documents and vehicles, so the operator knows why before opening it.
 * It only reads domain objects; it does not change any business rule.</p>
 */
public record OperatorDriverListViewModel(List<Row> rows, List<Filter> filters, String activeFilter, int toReview) {

    public static final String TO_REVIEW = "revisar";
    public static final String APPROVED = "aprobados";
    public static final String SUSPENDED = "suspendidos";
    public static final String ALL = "todos";

    /**
     * @param needsReview true for pending or observed drivers: the row shows the primary "review" action
     * @param reason      one line about the driver's documents or vehicle
     */
    public record Row(UUID id, String name, String status, String statusLabel, String reason, boolean needsReview) {}

    public record Filter(String key, String label, long count, boolean active) {}

    public static OperatorDriverListViewModel from(List<DriverFiles> drivers, String requestedFilter, Instant now) {
        List<DriverFiles> safeDrivers = drivers != null ? drivers : List.of();
        String active = normalize(requestedFilter);

        List<Row> all = new ArrayList<>();
        for (DriverFiles files : safeDrivers) {
            Driver driver = files.driver();
            String status = driver.getQualificationStatus() != null ? driver.getQualificationStatus().name() : "PENDING";
            all.add(new Row(driver.getId(), driver.getDisplayName(), status,
                    OperatorReviewViewModel.statusLabel(status), reason(files, now), needsReview(status)));
        }
        all.sort(Comparator.comparingInt((Row row) -> priority(row.status()))
                .thenComparing(row -> row.name().toLowerCase(Locale.ROOT)));

        int toReview = (int) all.stream().filter(row -> TO_REVIEW.equals(group(row.status()))).count();
        List<Filter> filters = List.of(
                new Filter(TO_REVIEW, "Por revisar", toReview, TO_REVIEW.equals(active)),
                new Filter(APPROVED, "Aprobados", count(all, APPROVED), APPROVED.equals(active)),
                new Filter(SUSPENDED, "Suspendidos o rechazados", count(all, SUSPENDED), SUSPENDED.equals(active)),
                new Filter(ALL, "Todos", all.size(), ALL.equals(active)));
        List<Row> visible = ALL.equals(active) ? all
                : all.stream().filter(row -> active.equals(group(row.status()))).toList();
        return new OperatorDriverListViewModel(List.copyOf(visible), filters, active, toReview);
    }

    /** Pending or observed drivers: what the sidebar badge and the "to review" filter count. */
    public static boolean needsReview(String status) {
        return TO_REVIEW.equals(group(status));
    }

    public static boolean needsReview(QualificationStatus status) {
        return needsReview(status != null ? status.name() : "PENDING");
    }

    public String emptyMessage() {
        return switch (activeFilter) {
            case TO_REVIEW -> "No hay conductores esperando revisión.";
            case APPROVED -> "Todavía no hay conductores aprobados.";
            case SUSPENDED -> "No hay conductores suspendidos ni rechazados.";
            default -> "No hay conductores registrados.";
        };
    }

    private static String normalize(String filter) {
        if (filter == null) return ALL;
        String key = filter.trim().toLowerCase(Locale.ROOT);
        return List.of(TO_REVIEW, APPROVED, SUSPENDED).contains(key) ? key : ALL;
    }

    private static String group(String status) {
        return switch (status) {
            case "PENDING", "OBSERVED" -> TO_REVIEW;
            case "APPROVED" -> APPROVED;
            default -> SUSPENDED;
        };
    }

    private static int priority(String status) {
        return switch (status) {
            case "PENDING" -> 0;
            case "OBSERVED" -> 1;
            case "SUSPENDED" -> 2;
            case "REJECTED" -> 3;
            default -> 4;
        };
    }

    private static long count(List<Row> rows, String group) {
        return rows.stream().filter(row -> group.equals(group(row.status()))).count();
    }

    /** Most urgent fact first: documents waiting for review, then observed or rejected ones, then expiry. */
    static String reason(DriverFiles files, Instant now) {
        if (files == null) return "";
        List<Document> current = files.documents() == null ? List.of()
                : files.documents().stream().filter(Document::isCurrent).toList();
        List<String> parts = new ArrayList<>();
        long pending = countStatus(current, DocumentStatus.PENDING);
        long observed = countStatus(current, DocumentStatus.OBSERVED);
        long rejected = countStatus(current, DocumentStatus.REJECTED);
        if (pending > 0) parts.add(plural(pending, "documento por revisar", "documentos por revisar"));
        if (observed > 0) parts.add(plural(observed, "documento observado", "documentos observados"));
        if (rejected > 0) parts.add(plural(rejected, "documento rechazado", "documentos rechazados"));
        if (parts.isEmpty() && now != null && current.stream()
                .anyMatch(d -> d.getValidUntil() != null && d.isExpired(now))) {
            parts.add("Documentación vencida");
        }
        List<Vehicle> vehicles = files.vehicles() == null ? List.of() : files.vehicles();
        if (vehicles.isEmpty()) {
            parts.add("Sin vehículos");
        } else if (parts.isEmpty()) {
            Vehicle first = vehicles.get(0);
            String type = first.getVehicleType() != null ? first.getVehicleType() : "Vehículo";
            parts.add(type + " " + first.getPlate() + (vehicles.size() > 1 ? " y " + (vehicles.size() - 1) + " más" : ""));
        }
        if (current.isEmpty()) parts.add(0, "Sin documentos cargados");
        return String.join(" · ", parts);
    }

    private static long countStatus(List<Document> documents, DocumentStatus status) {
        return documents.stream().filter(d -> d.getStatus() == status).count();
    }

    private static String plural(long count, String one, String many) {
        return count + " " + (count == 1 ? one : many);
    }
}
