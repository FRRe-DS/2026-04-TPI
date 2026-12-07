package ar.edu.utn.frre.m3.config;

import ar.edu.utn.frre.m3.application.location.LocationSimulationService;
import ar.edu.utn.frre.m3.application.port.AvailabilityIntentRepository;
import ar.edu.utn.frre.m3.application.port.DocumentRepository;
import ar.edu.utn.frre.m3.application.port.DriverRepository;
import ar.edu.utn.frre.m3.application.port.M4LocationPort;
import ar.edu.utn.frre.m3.application.port.M5OfferPort;
import ar.edu.utn.frre.m3.application.port.M6TripLifecyclePort;
import ar.edu.utn.frre.m3.application.port.VehicleRepository;
import ar.edu.utn.frre.m3.application.trip.DriverTripWorkflowService;
import ar.edu.utn.frre.m3.application.usecase.DriverOperationalStatusService;
import java.time.Clock;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration
public class LocationSimulationConfig {
    @Bean
    public LocationSimulationService locationSimulationService(AvailabilityIntentRepository intents,
            DriverRepository drivers, VehicleRepository vehicles, M4LocationPort m4, Clock clock,
            @Value("${location-simulator.max-step-meters:35}") double maxStepMeters,
            ar.edu.utn.frre.m3.application.port.DriverLocationRepository locations) {
        return new LocationSimulationService(intents, drivers, vehicles, m4, clock, maxStepMeters, locations);
    }

    /** Lecturas que M4 hace a M3 (contrato M3 2.0.0); usa el estado de ocupación y la ubicación del simulador. */
    @Bean
    public DriverOperationalStatusService driverOperationalStatusService(DriverRepository drivers,
            AvailabilityIntentRepository intents, VehicleRepository vehicles, DocumentRepository documents,
            LocationSimulationService locations, Clock clock) {
        return new DriverOperationalStatusService(drivers, intents, vehicles, documents, locations, clock);
    }

    @Bean
    public DriverTripWorkflowService driverTripWorkflowService(DriverRepository drivers,
            AvailabilityIntentRepository availability, M5OfferPort m5, M6TripLifecyclePort m6,
            LocationSimulationService locations, Clock clock) {
        return new DriverTripWorkflowService(drivers, availability, m5, m6, locations, clock);
    }

    /** Contrato M3 2.0.0 · PATCH /conductores/{id}/estado. */
    @Bean
    public ar.edu.utn.frre.m3.application.usecase.UpdateDriverStateService updateDriverStateService(DriverRepository drivers,
            VehicleRepository vehicles, AvailabilityIntentRepository intents, ar.edu.utn.frre.m3.application.port.OutboxRepository outbox,
            ar.edu.utn.frre.m3.application.port.AuditLogRepository audit, ar.edu.utn.frre.m3.application.port.UnitOfWork transactions,
            ar.edu.utn.frre.m3.application.usecase.DriverOccupancyService occupancy, LocationSimulationService locations,
            DriverOperationalStatusService status, Clock clock, DocumentRepository documents) {
        return new ar.edu.utn.frre.m3.application.usecase.UpdateDriverStateService(drivers, vehicles, intents, outbox, audit,
                transactions, occupancy, locations, status, clock, documents);
    }

    /** T8 · Solicitudes del contrato M3 2.0.0 y lotes de M5 1.5.3; al aceptar confirma con M5 y ocupa al conductor. */
    @Bean
    public ar.edu.utn.frre.m3.application.solicitud.DriverOfferService driverOfferService(
            ar.edu.utn.frre.m3.application.solicitud.SolicitudRepository repo, DriverRepository drivers,
            DriverOperationalStatusService status, ar.edu.utn.frre.m3.application.usecase.DriverAccessService access,
            ar.edu.utn.frre.m3.application.solicitud.M5OfferResponsePort m5,
            ar.edu.utn.frre.m3.application.usecase.DriverOccupancyService occupancy,
            ar.edu.utn.frre.m3.application.port.UnitOfWork transactions, Clock clock) {
        return new ar.edu.utn.frre.m3.application.solicitud.DriverOfferService(repo, drivers, status, access, m5, occupancy, transactions, clock);
    }

    /** T8 · Eventos de viaje de M6 por RabbitMQ (el consumidor sólo existe con M6_EVENTS_ENABLED=true). */
    @Bean
    public ar.edu.utn.frre.m3.application.viaje.TripEventService tripEventService(
            ar.edu.utn.frre.m3.application.viaje.ProcessedEventRepository processed,
            ar.edu.utn.frre.m3.application.viaje.TripLinkRepository links,
            ar.edu.utn.frre.m3.application.solicitud.SolicitudRepository offers,
            ar.edu.utn.frre.m3.application.usecase.DriverOccupancyService occupancy, LocationSimulationService locations,
            ar.edu.utn.frre.m3.application.port.UnitOfWork transactions, Clock clock) {
        return new ar.edu.utn.frre.m3.application.viaje.TripEventService(processed, links, offers, occupancy, locations, transactions, clock);
    }

    /** Contrato M3 2.0.0 · GET /conductores y GET /conductores/{id}. */
    @Bean
    public ar.edu.utn.frre.m3.application.usecase.DriverDirectoryService driverDirectoryService(DriverRepository drivers,
            VehicleRepository vehicles, DocumentRepository documents, DriverOperationalStatusService status,
            ar.edu.utn.frre.m3.application.calificacion.DriverRatingService ratings) {
        return new ar.edu.utn.frre.m3.application.usecase.DriverDirectoryService(drivers, vehicles, documents, status, ratings);
    }
}
