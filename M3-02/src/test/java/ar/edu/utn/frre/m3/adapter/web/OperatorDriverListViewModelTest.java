package ar.edu.utn.frre.m3.adapter.web;

import ar.edu.utn.frre.m3.application.usecase.DriverWorkspaceService.DriverFiles;
import ar.edu.utn.frre.m3.domain.Document;
import ar.edu.utn.frre.m3.domain.DocumentStatus;
import ar.edu.utn.frre.m3.domain.DocumentType;
import ar.edu.utn.frre.m3.domain.Driver;
import ar.edu.utn.frre.m3.domain.QualificationStatus;
import ar.edu.utn.frre.m3.domain.Vehicle;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class OperatorDriverListViewModelTest {

    private static final Instant NOW = Instant.parse("2026-12-03T12:00:00Z");

    @Test void driversToReviewComeFirstWithThePrimaryActionAndSpanishLabels() {
        var approved = files("Valentina Ruiz", QualificationStatus.APPROVED);
        var observed = files("Sofía Benítez", QualificationStatus.OBSERVED);
        var suspended = files("Tomás López", QualificationStatus.SUSPENDED);
        var pending = files("Mateo Gómez", QualificationStatus.PENDING);

        var list = OperatorDriverListViewModel.from(List.of(approved, observed, suspended, pending), null, NOW);

        assertEquals(List.of("Mateo Gómez", "Sofía Benítez", "Tomás López", "Valentina Ruiz"),
                list.rows().stream().map(OperatorDriverListViewModel.Row::name).toList());
        assertEquals(List.of("Pendiente", "Observado", "Suspendido", "Aprobado"),
                list.rows().stream().map(OperatorDriverListViewModel.Row::statusLabel).toList());
        assertEquals(List.of(true, true, false, false),
                list.rows().stream().map(OperatorDriverListViewModel.Row::needsReview).toList());
        assertEquals(2, list.toReview());
        assertEquals("todos", list.activeFilter());
        assertEquals(List.of(2L, 1L, 1L, 4L), list.filters().stream().map(OperatorDriverListViewModel.Filter::count).toList());
    }

    @Test void filterKeepsOnlyItsGroupAndUnknownFiltersShowEveryone() {
        var all = List.of(files("A", QualificationStatus.APPROVED), files("B", QualificationStatus.PENDING),
                files("C", QualificationStatus.REJECTED));

        var toReview = OperatorDriverListViewModel.from(all, "revisar", NOW);
        assertEquals(List.of("B"), toReview.rows().stream().map(OperatorDriverListViewModel.Row::name).toList());
        assertTrue(toReview.filters().get(0).active());

        var suspended = OperatorDriverListViewModel.from(all, "SUSPENDIDOS", NOW);
        assertEquals(List.of("C"), suspended.rows().stream().map(OperatorDriverListViewModel.Row::name).toList());

        assertEquals(3, OperatorDriverListViewModel.from(all, "<script>", NOW).rows().size());
        assertEquals("No hay conductores esperando revisión.",
                OperatorDriverListViewModel.from(List.of(all.get(0)), "revisar", NOW).emptyMessage());
    }

    @Test void reasonSummarizesCurrentDocumentsAndVehicles() {
        Driver driver = driver("Ana", QualificationStatus.PENDING);
        Vehicle car = vehicle(driver.getId(), "AB123CD");
        var reviewing = new DriverFiles(driver, List.of(car), List.of(
                document(driver.getId(), null, DocumentType.LICENSE, DocumentStatus.PENDING, true, NOW.plus(300, ChronoUnit.DAYS)),
                document(driver.getId(), car.getId(), DocumentType.INSURANCE, DocumentStatus.PENDING, true, NOW.plus(300, ChronoUnit.DAYS)),
                document(driver.getId(), car.getId(), DocumentType.VEHICLE_REGISTRATION, DocumentStatus.OBSERVED, true, NOW.plus(300, ChronoUnit.DAYS)),
                document(driver.getId(), car.getId(), DocumentType.INSURANCE, DocumentStatus.REJECTED, false, NOW.plus(300, ChronoUnit.DAYS))));
        assertEquals("2 documentos por revisar · 1 documento observado", OperatorDriverListViewModel.reason(reviewing, NOW));

        var expired = new DriverFiles(driver, List.of(car), List.of(
                document(driver.getId(), car.getId(), DocumentType.INSURANCE, DocumentStatus.APPROVED, true, NOW.minus(1, ChronoUnit.DAYS))));
        assertEquals("Documentación vencida", OperatorDriverListViewModel.reason(expired, NOW));

        var upToDate = new DriverFiles(driver, List.of(car), List.of(
                document(driver.getId(), car.getId(), DocumentType.INSURANCE, DocumentStatus.APPROVED, true, NOW.plus(10, ChronoUnit.DAYS))));
        assertEquals("AUTO AB123CD", OperatorDriverListViewModel.reason(upToDate, NOW));

        assertEquals("Sin documentos cargados · Sin vehículos",
                OperatorDriverListViewModel.reason(new DriverFiles(driver, List.of(), List.of()), NOW));
    }

    private static DriverFiles files(String name, QualificationStatus status) {
        return new DriverFiles(driver(name, status), List.of(), List.of());
    }

    private static Driver driver(String name, QualificationStatus status) {
        return new Driver(UUID.randomUUID(), "subject-" + name, name, status, 1L, NOW, NOW);
    }

    private static Vehicle vehicle(UUID driverId, String plate) {
        return new Vehicle(UUID.randomUUID(), driverId, "AUTO", Set.of("AUTO"), "AR", plate, "Toyota", "Corolla",
                2023, "APPROVED", 1L, NOW);
    }

    private static Document document(UUID driverId, UUID vehicleId, DocumentType type, DocumentStatus status,
            boolean current, Instant validUntil) {
        return new Document(UUID.randomUUID(), driverId, vehicleId, type, "DOC-1", "Entidad de prueba",
                NOW.minus(30, ChronoUnit.DAYS), validUntil, null, 1, status, current, 1L,
                null, null, "operador-demo", NOW);
    }
}
