package ar.edu.utn.frre.m3.application.usecase;

import ar.edu.utn.frre.m3.application.exception.DniDuplicadoException;
import ar.edu.utn.frre.m3.application.exception.DriverAlreadyExistsException;
import ar.edu.utn.frre.m3.application.exception.PatenteDuplicadaException;
import ar.edu.utn.frre.m3.application.port.DocumentRepository;
import ar.edu.utn.frre.m3.application.port.DriverRepository;
import ar.edu.utn.frre.m3.application.port.QualificationRepository;
import ar.edu.utn.frre.m3.application.port.UnitOfWork;
import ar.edu.utn.frre.m3.application.port.VehicleRepository;
import ar.edu.utn.frre.m3.domain.Document;
import ar.edu.utn.frre.m3.domain.DocumentType;
import ar.edu.utn.frre.m3.domain.Driver;
import ar.edu.utn.frre.m3.domain.PersonalInfo;
import ar.edu.utn.frre.m3.domain.QualificationDecision;
import ar.edu.utn.frre.m3.domain.QualificationStatus;
import ar.edu.utn.frre.m3.domain.ServiceType;
import ar.edu.utn.frre.m3.domain.Vehicle;
import ar.edu.utn.frre.m3.domain.exception.DomainValidationException;
import ar.edu.utn.frre.m3.domain.exception.DriverNotFoundException;
import ar.edu.utn.frre.m3.domain.exception.InvalidDocumentPeriodException;
import ar.edu.utn.frre.m3.domain.exception.VehicleNotFoundException;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

/**
 * Operaciones del contrato común M3 3.0.1 para alta de conductores, documentación y vehículos
 * ({@code /api/v1/conductores...}).
 */
public class ContractOnboardingService {

    private static final ZoneId ARGENTINA = ZoneId.of("America/Argentina/Buenos_Aires");

    private final DriverRepository drivers;
    private final VehicleRepository vehicles;
    private final DocumentRepository documents;
    private final QualificationRepository history;
    private final DriverAccessService access;
    private final UnitOfWork transactions;
    private final Clock clock;
    private final boolean developmentMode;

    public ContractOnboardingService(DriverRepository drivers, VehicleRepository vehicles, DocumentRepository documents,
            QualificationRepository history, DriverAccessService access, UnitOfWork transactions, Clock clock,
            boolean developmentMode) {
        this.drivers = Objects.requireNonNull(drivers);
        this.vehicles = Objects.requireNonNull(vehicles);
        this.documents = Objects.requireNonNull(documents);
        this.history = Objects.requireNonNull(history);
        this.access = Objects.requireNonNull(access);
        this.transactions = Objects.requireNonNull(transactions);
        this.clock = Objects.requireNonNull(clock);
        this.developmentMode = developmentMode;
    }

    public Driver createDriver(String dni, String nombre, String apellido, String telefono, String email) {
        if (!developmentMode) {
            access.actor();
        }
        return transactions.executeInTransaction(() -> {
            if (drivers.existsByDni(dni)) {
                throw new DniDuplicadoException("Ya existe un conductor con ese DNI.");
            }
            UUID driverId = UUID.randomUUID();
            String subject = resolveNewDriverSubject(driverId);
            Instant now = clock.instant();
            PersonalInfo info = new PersonalInfo(nombre, apellido, dni, null, null, telefono, email);
            Driver created = drivers.save(new Driver(driverId, subject, info, now));
            QualificationDecision alta = new QualificationDecision(UUID.randomUUID(), created.getId(), null, null,
                    QualificationStatus.PENDING, "Alta del conductor", "sistema", 1L, now, null);
            history.save(alta, "alta-" + created.getId(), "ALTA:" + created.getId());
            return created;
        });
    }

    public Document registerDriverLicense(UUID driverId, String numero, String categoria, LocalDate fechaEmision,
            LocalDate fechaVencimiento, String urlArchivo) {
        access.driver(driverId);
        validatePeriod(fechaEmision, fechaVencimiento);
        String actor = access.actor();
        return transactions.executeInTransaction(() -> {
            Driver driver = drivers.findByIdWithPessimisticLock(driverId).orElseThrow(() -> new DriverNotFoundException(driverId));
            Document previous = documents.findCurrentLicenseByDriverId(driverId).orElse(null);
            int revision = previous == null
                    ? documents.findLicensesByDriverId(driverId).stream().mapToInt(Document::getRevision).max().orElse(0) + 1
                    : previous.getRevision() + 1;
            if (previous != null) {
                previous.markAsNonCurrent();
                documents.save(previous);
            }
            if (driver.getQualificationStatus() == QualificationStatus.OBSERVED
                    || driver.getQualificationStatus() == QualificationStatus.REJECTED) {
                driver.changeQualificationStatus(QualificationStatus.PENDING);
            }
            driver.incrementVersion();
            drivers.save(driver);

            Instant now = clock.instant();
            Document next = Document.createApprovedForContract(driverId, null, DocumentType.LICENSE, numero, null,
                    categoria, startOfDay(fechaEmision), endOfDay(fechaVencimiento), urlArchivo,
                    revision, driver.getVersion(), Set.of(ServiceType.AUTO, ServiceType.MOTO), actor, now);
            return documents.save(next);
        });
    }

    public Vehicle registerVehicle(UUID driverId, String tipo, String patente, String marca, String modelo,
            Integer anio, List<String> tiposServ) {
        access.driver(driverId);
        if (!"AUTO".equals(tipo) && !"MOTO".equals(tipo)) {
            throw new IllegalArgumentException("tipo debe ser AUTO o MOTO.");
        }
        if (anio == null || anio < 1900 || anio > 2100) {
            throw new DomainValidationException("anio debe estar entre 1900 y 2100.");
        }
        Set<String> categories = toServiceCategories(tiposServ);
        String normalizedPlate = patente.trim().toUpperCase(Locale.ROOT).replace(" ", "");
        return transactions.executeInTransaction(() -> {
            Driver driver = drivers.findByIdWithPessimisticLock(driverId).orElseThrow(() -> new DriverNotFoundException(driverId));
            if (vehicles.existsByPlateIgnoreCase(normalizedPlate)) {
                throw new PatenteDuplicadaException("Ya existe un vehículo con esa patente.");
            }
            driver.incrementVersion();
            drivers.save(driver);
            Instant now = clock.instant();
            Vehicle vehicle = vehicles.save(new Vehicle(UUID.randomUUID(), driverId, tipo, Set.of(tipo), "AR",
                    normalizedPlate, marca.trim(), modelo.trim(), anio, QualificationStatus.PENDING.name(),
                    (long) driver.getVersion(), now, null, null, categories));
            QualificationDecision alta = new QualificationDecision(UUID.randomUUID(), driverId, vehicle.getId(), null,
                    QualificationStatus.PENDING, "Alta del vehículo", "sistema", driver.getVersion(), now, null);
            history.save(alta, "alta-" + vehicle.getId(), "ALTA:" + vehicle.getId());
            return vehicle;
        });
    }

    public List<Vehicle> listVehicles(UUID driverId, String tipo, QualificationStatus habilitacion) {
        drivers.findById(driverId).orElseThrow(() -> new DriverNotFoundException(driverId));
        return vehicles.findByDriverId(driverId).stream()
                .filter(v -> tipo == null || tipo.equalsIgnoreCase(v.getVehicleType()))
                .filter(v -> habilitacion == null || habilitacion.name().equalsIgnoreCase(v.getQualificationStatus()))
                .toList();
    }

    public Vehicle getVehicle(UUID driverId, UUID vehicleId) {
        drivers.findById(driverId).orElseThrow(() -> new DriverNotFoundException(driverId));
        return vehicles.findByIdAndDriverId(vehicleId, driverId).orElseThrow(() -> new VehicleNotFoundException(vehicleId));
    }

    public Document registerVehicleDocument(UUID driverId, UUID vehicleId, DocumentType type, String numero,
            String entidadEmisora, LocalDate fechaEmision, LocalDate fechaVencimiento, String urlArchivo) {
        access.driver(driverId);
        validatePeriod(fechaEmision, fechaVencimiento);
        String actor = access.actor();
        return transactions.executeInTransaction(() -> {
            Driver driver = drivers.findByIdWithPessimisticLock(driverId).orElseThrow(() -> new DriverNotFoundException(driverId));
            Vehicle vehicle = vehicles.findByIdAndDriverId(vehicleId, driverId)
                    .orElseThrow(() -> new VehicleNotFoundException(vehicleId));
            Optional<Document> existing = documents.findCurrentByVehicleIdAndType(vehicleId, type);
            int revision = existing.map(d -> d.getRevision() + 1).orElse(1);
            if (existing.isPresent()) {
                Document prev = existing.get();
                prev.markAsNonCurrent();
                documents.save(prev);
            }
            driver.incrementVersion();
            drivers.save(driver);
            if ("OBSERVED".equals(vehicle.getQualificationStatus()) || "REJECTED".equals(vehicle.getQualificationStatus())) {
                vehicles.save(vehicle.withQualification(QualificationStatus.PENDING, driver.getVersion()));
            }
            Instant now = clock.instant();
            Document created = Document.createApprovedForContract(driverId, vehicleId, type, numero, entidadEmisora,
                    null, startOfDay(fechaEmision), endOfDay(fechaVencimiento), urlArchivo,
                    revision, driver.getVersion(), Set.of(), actor, now);
            return documents.save(created);
        });
    }

    private String resolveNewDriverSubject(UUID driverId) {
        Optional<String> subject = access.subjectIfPresent();
        if (access.operator() || developmentMode || subject.isEmpty()) {
            if (!access.operator() && subject.isPresent() && !drivers.existsByIdentitySubject(subject.get())) {
                return subject.get();
            }
            return "contract-" + driverId;
        }
        String sub = subject.get();
        if (drivers.existsByIdentitySubject(sub)) {
            throw new DriverAlreadyExistsException(sub);
        }
        return sub;
    }

    private static Set<String> toServiceCategories(List<String> tiposServ) {
        if (tiposServ == null || tiposServ.isEmpty()) {
            throw new IllegalArgumentException("tipos_serv debe contener al menos un tipo de servicio.");
        }
        Set<String> seen = new LinkedHashSet<>();
        Set<String> categories = new LinkedHashSet<>();
        for (String item : tiposServ) {
            if (item == null || !seen.add(item)) {
                throw new DomainValidationException("tipos_serv no puede repetir elementos.");
            }
            switch (item) {
                case "PASAJEROS" -> categories.add("STANDARD");
                case "ENVIOS" -> categories.add("DELIVERY");
                default -> throw new IllegalArgumentException("tipo_servicio debe ser PASAJEROS o ENVIOS.");
            }
        }
        return categories;
    }

    private static void validatePeriod(LocalDate issuedAt, LocalDate validUntil) {
        if (!issuedAt.isBefore(validUntil)) {
            throw new InvalidDocumentPeriodException(startOfDay(issuedAt), endOfDay(validUntil));
        }
    }

    private static Instant startOfDay(LocalDate date) {
        return date.atStartOfDay(ARGENTINA).toInstant();
    }

    private static Instant endOfDay(LocalDate date) {
        return date.plusDays(1).atStartOfDay(ARGENTINA).toInstant().minusMillis(1);
    }
}
