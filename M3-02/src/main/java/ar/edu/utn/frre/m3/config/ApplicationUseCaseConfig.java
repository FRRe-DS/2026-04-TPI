package ar.edu.utn.frre.m3.config;

import ar.edu.utn.frre.m3.application.port.AuditLogRepository;
import ar.edu.utn.frre.m3.application.port.AvailabilityIntentRepository;
import ar.edu.utn.frre.m3.application.port.DocumentRepository;
import ar.edu.utn.frre.m3.application.port.DriverRepository;
import ar.edu.utn.frre.m3.application.port.IdempotencyRepository;
import ar.edu.utn.frre.m3.application.port.OutboxRepository;
import ar.edu.utn.frre.m3.application.port.UnitOfWork;
import ar.edu.utn.frre.m3.application.port.VehicleRepository;
import ar.edu.utn.frre.m3.application.usecase.GetDriverVehiclesService;
import ar.edu.utn.frre.m3.application.usecase.GetDriverVehiclesUseCase;
import ar.edu.utn.frre.m3.application.usecase.GetDriverDispatchInfoService;
import ar.edu.utn.frre.m3.application.usecase.RegisterDriverLicenseService;
import ar.edu.utn.frre.m3.application.usecase.RegisterDriverLicenseUseCase;
import ar.edu.utn.frre.m3.application.usecase.RegisterVehicleDocumentService;
import ar.edu.utn.frre.m3.application.usecase.RegisterVehicleDocumentUseCase;
import ar.edu.utn.frre.m3.application.usecase.RequestAvailabilityService;
import ar.edu.utn.frre.m3.application.usecase.RequestAvailabilityUseCase;
import ar.edu.utn.frre.m3.application.usecase.UpdateDriverStateService;
import java.time.Clock;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/**
 * Spring configuration providing Application Use Case beans for M3.
 * Follows Hexagonal Architecture: use cases are wired manually as plain Java
 * beans.
 */
@Configuration
@org.springframework.scheduling.annotation.EnableScheduling
public class ApplicationUseCaseConfig {

    @Bean
    public ar.edu.utn.frre.m3.application.usecase.DriverWorkspaceService driverWorkspaceService(
            DriverRepository drivers, VehicleRepository vehicles, DocumentRepository documents,
            AvailabilityIntentRepository availability,
            ar.edu.utn.frre.m3.application.port.out.CurrentPrincipalPort principal, UnitOfWork transactions, Clock clock) {
        return new ar.edu.utn.frre.m3.application.usecase.DriverWorkspaceService(drivers, vehicles, documents, availability, principal, transactions, clock);
    }

    @Bean
    public ar.edu.utn.frre.m3.application.usecase.DriverAccessService driverAccessService(DriverRepository drivers,
            ar.edu.utn.frre.m3.application.port.out.CurrentPrincipalPort principal) {
        return new ar.edu.utn.frre.m3.application.usecase.DriverAccessService(drivers,principal);
    }
    @Bean
    public ar.edu.utn.frre.m3.application.usecase.QualificationService qualificationService(DriverRepository drivers,
            VehicleRepository vehicles, DocumentRepository documents, ar.edu.utn.frre.m3.application.port.QualificationRepository history,
            AuditLogRepository audit, UnitOfWork transactions, ar.edu.utn.frre.m3.application.usecase.DriverAccessService access, Clock clock) {
        return new ar.edu.utn.frre.m3.application.usecase.QualificationService(drivers,vehicles,documents,history,audit,transactions,access,clock);
    }
    @Bean
    public ar.edu.utn.frre.m3.application.usecase.CustomerRatingService customerRatingService(
            ar.edu.utn.frre.m3.application.usecase.DriverAccessService access, DriverRepository drivers,
            ar.edu.utn.frre.m3.application.port.CustomerRatingRepository ratings, ar.edu.utn.frre.m3.application.port.TripContextPort trips,
            UnitOfWork transactions,Clock clock) {
        return new ar.edu.utn.frre.m3.application.usecase.CustomerRatingService(access,drivers,ratings,trips,transactions,clock);
    }
    @Bean
    public ar.edu.utn.frre.m3.application.usecase.DeliverAvailabilityService deliverAvailabilityService(
            ar.edu.utn.frre.m3.application.port.AvailabilityDeliveryPort queue, ar.edu.utn.frre.m3.application.port.M4AvailabilityPort m4,Clock clock) {
        return new ar.edu.utn.frre.m3.application.usecase.DeliverAvailabilityService(queue,m4,clock);
    }
    // ─── Shared infrastructure ───────────────────────────────────────────────

    /** Contrato M3 2.0.0: OCUPADO guardado en la intención y avisado a M4 por la cola de salida. */
    @Bean
    public ar.edu.utn.frre.m3.application.usecase.DriverOccupancyService driverOccupancyService(DriverRepository drivers,
            AvailabilityIntentRepository intents, OutboxRepository outbox, AuditLogRepository audit, UnitOfWork transactions, Clock clock) {
        return new ar.edu.utn.frre.m3.application.usecase.DriverOccupancyService(drivers, intents, outbox, audit, transactions, clock);
    }

    /** Hallazgo A1: si un conductor DISPONIBLE pierde la habilitación, pasa a CONECTADO y M4 se entera. */
    @Bean
    public ar.edu.utn.frre.m3.application.usecase.DispatchabilityMonitorService dispatchabilityMonitorService(DriverRepository drivers,
            VehicleRepository vehicles, AvailabilityIntentRepository intents, OutboxRepository outbox, UnitOfWork transactions, Clock clock) {
        return new ar.edu.utn.frre.m3.application.usecase.DispatchabilityMonitorService(drivers, vehicles, intents, outbox, transactions, clock);
    }

    /** Contrato M3 2.0.0 · calificaciones al conductor que registra M6. */
    @Bean
    public ar.edu.utn.frre.m3.application.calificacion.DriverRatingService driverRatingService(
            ar.edu.utn.frre.m3.application.calificacion.DriverRatingRepository ratings,
            ar.edu.utn.frre.m3.application.solicitud.SolicitudRepository offers, DriverRepository drivers, Clock clock) {
        return new ar.edu.utn.frre.m3.application.calificacion.DriverRatingService(ratings, offers, drivers, clock);
    }

    @Bean
    public Clock systemClock() {
        return Clock.systemUTC();
    }

    // ─── HU-01 / HU-02: Driver License ───────────────────────────────────────

    @Bean
    public RegisterDriverLicenseUseCase registerDriverLicenseUseCase(
            DriverRepository driverRepository, DocumentRepository documentRepository,
            UnitOfWork unitOfWork, IdempotencyRepository idempotencyRepository) {
        return new RegisterDriverLicenseService(driverRepository, documentRepository,
                unitOfWork, idempotencyRepository);
    }

    // ─── HU-06: Register Vehicle Document ────────────────────────────────────

    @Bean
    public RegisterVehicleDocumentUseCase registerVehicleDocumentUseCase(
            DocumentRepository documentRepository,
            VehicleRepository vehicleRepository,
            UnitOfWork unitOfWork, DriverRepository drivers) {
        return new RegisterVehicleDocumentService(
                documentRepository,
                vehicleRepository,
                unitOfWork, drivers);
    }

    // ─── HU-03: Vehicle Query / Vehicles ─────────────────────────────────────

    @Bean
    public GetDriverVehiclesUseCase getDriverVehiclesUseCase(VehicleRepository vehicleRepository) {
        return new GetDriverVehiclesService(vehicleRepository);
    }

    @Bean
    public ar.edu.utn.frre.m3.application.port.in.GetDriverDispatchInfoUseCase getDriverDispatchInfoUseCase(
            DriverRepository driverRepository,
            AvailabilityIntentRepository availabilityIntentRepository,
            VehicleRepository vehicleRepository) {
        return new GetDriverDispatchInfoService(
                driverRepository,
                availabilityIntentRepository,
                vehicleRepository);
    }

    // ─── HU-10: Request Availability ─────────────────────────────────────────

    /** La pantalla "Disponibilidad" decide con la misma lógica que "Quedar disponible" (hallazgo E4). */
    @Bean
    public RequestAvailabilityUseCase requestAvailabilityUseCase(
            DriverRepository driverRepository,
            AvailabilityIntentRepository availabilityIntentRepository,
            VehicleRepository vehicles,
            IdempotencyRepository idempotencyRepository,
            UnitOfWork unitOfWork,
            UpdateDriverStateService updateDriverStateService) {
        return new RequestAvailabilityService(
                driverRepository,
                availabilityIntentRepository,
                vehicles,
                idempotencyRepository,
                unitOfWork,
                updateDriverStateService);
    }

    @Bean
    public ar.edu.utn.frre.m3.application.usecase.ContractOnboardingService contractOnboardingService(
            DriverRepository drivers,
            VehicleRepository vehicles,
            DocumentRepository documents,
            ar.edu.utn.frre.m3.application.port.QualificationRepository history,
            ar.edu.utn.frre.m3.application.usecase.DriverAccessService access,
            UnitOfWork transactions,
            Clock clock,
            ar.edu.utn.frre.m3.adapter.security.DevelopmentMode developmentMode) {
        return new ar.edu.utn.frre.m3.application.usecase.ContractOnboardingService(
                drivers, vehicles, documents, history, access, transactions, clock, developmentMode.enabled());
    }
}
