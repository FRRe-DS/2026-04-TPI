package ar.edu.utn.frre.m3.application.viaje;

import ar.edu.utn.frre.m3.application.location.GeoPosition;
import ar.edu.utn.frre.m3.application.location.LocationSimulationService;
import ar.edu.utn.frre.m3.application.port.UnitOfWork;
import ar.edu.utn.frre.m3.application.solicitud.EstadoSolicitud;
import ar.edu.utn.frre.m3.application.solicitud.PuntoViaje;
import ar.edu.utn.frre.m3.application.solicitud.Solicitud;
import ar.edu.utn.frre.m3.application.solicitud.SolicitudRepository;
import ar.edu.utn.frre.m3.application.usecase.DriverOccupancyService;
import ar.edu.utn.frre.m3.application.usecase.DriverOccupancyService.FinishTripResult;
import ar.edu.utn.frre.m3.domain.exception.DriverNotFoundException;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.function.BooleanSupplier;
import java.util.function.Supplier;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

/**
 * T8 · Eventos de viaje de M6 (contrato M6 3.0.0). Ana está OCUPADA con un viaje; M6 avisa por RabbitMQ que terminó o se
 * canceló. M3 la deja CONECTADA sólo si el aviso es de su viaje <b>actual</b>: un aviso atrasado del viaje anterior no
 * la libera en medio del siguiente. Si no se puede comprobar, no se libera (Ana sale con "Quedar disponible").
 */
class TripEventServiceTest {

    static final Instant NOW = Instant.parse("2026-12-01T18:00:00Z");
    final UUID ana = UUID.randomUUID();
    final UUID trip1 = UUID.randomUUID(), trip2 = UUID.randomUUID(), request = UUID.randomUUID();

    ProcessedEventRepository processed; TripLinkRepository links; SolicitudRepository offers;
    DriverOccupancyService occupancy; LocationSimulationService locations;
    TripEventService events;

    @BeforeEach
    void setUp() {
        processed = mock(ProcessedEventRepository.class); links = mock(TripLinkRepository.class);
        offers = mock(SolicitudRepository.class); occupancy = mock(DriverOccupancyService.class);
        locations = mock(LocationSimulationService.class);
        UnitOfWork inline = new UnitOfWork() {
            public <T> T executeInTransaction(Supplier<T> action) { return action.get(); }
            public void executeInTransaction(Runnable action) { action.run(); }
        };
        events = new TripEventService(processed, links, offers, occupancy, locations, inline, Clock.fixed(NOW, ZoneOffset.UTC));
        when(processed.markProcessed(any(), anyString(), any())).thenReturn(true);
        when(links.findByTripId(any())).thenReturn(Optional.empty());
        // Ana está OCUPADA: finishTrip libera sólo si la comprobación del viaje actual da verdadero.
        when(occupancy.finishTrip(eq(ana), any(), anyString())).thenAnswer(call ->
                ((BooleanSupplier) call.getArgument(1)).getAsBoolean() ? FinishTripResult.RELEASED : FinishTripResult.NOT_CURRENT_TRIP);
    }

    Solicitud accepted(UUID idViaje, UUID solicitudM5) {
        var punto = new PuntoViaje(-27.45, -58.98, null);
        return new Solicitud(UUID.randomUUID(), ana, UUID.randomUUID(), idViaje, solicitudM5, "PASAJEROS", punto, punto,
                EstadoSolicitud.ACEPTADO, NOW.plusSeconds(30), "ACEPTADO", NOW, NOW, 1);
    }

    void anaIsOn(Solicitud current) {
        when(offers.findByDriver(ana)).thenReturn(List.of(current));
    }

    TripEventOutcome completed(UUID tripId, GeoPosition end) {
        return events.tripFinished(UUID.randomUUID(), "TripCompleted", ana, tripId, null, end, "corr-9");
    }

    // ---- fin y cancelación ----------------------------------------------------------------------------------------

    @Test @DisplayName("Terminó su viaje actual: queda CONECTADA, sale del Set viejo y se guarda la ubicación final")
    void completedCurrentTripReleases() {
        anaIsOn(accepted(trip1, null));
        assertEquals(TripEventOutcome.RELEASED, completed(trip1, new GeoPosition(-27.46, -58.99)));
        verify(occupancy).finishTrip(eq(ana), any(), eq("corr-9"));
        verify(locations).setOccupied(ana, false);
        verify(locations).recordReportedLocation(ana, -27.46, -58.99);
    }

    @Test @DisplayName("Aviso atrasado del viaje anterior (otro eventId) mientras está en el siguiente: sigue OCUPADA")
    void lateEventOfPreviousTripKeepsAnaBusy() {
        anaIsOn(accepted(trip2, null));
        assertEquals(TripEventOutcome.NOT_CURRENT_TRIP, completed(trip1, null));
        verify(locations, never()).setOccupied(any(), anyBoolean());
    }

    @Test @DisplayName("Cancelación reconocida por el requestId (la oferta por lote todavía no tiene id_viaje)")
    void cancelledMatchedByRequestId() {
        anaIsOn(accepted(null, request));
        assertEquals(TripEventOutcome.RELEASED,
                events.tripFinished(UUID.randomUUID(), "TripCancelled", ana, trip1, request, null, "corr-9"));
        verify(locations, never()).recordReportedLocation(any(), anyDouble(), anyDouble());
    }

    @Test @DisplayName("Fin reconocido por el vínculo de TripCreated (solicitud de la oferta → viaje del evento)")
    void completedMatchedByTripLink() {
        anaIsOn(accepted(null, request));
        when(links.findByTripId(trip1)).thenReturn(Optional.of(new TripLink(request, trip1, ana, NOW)));
        assertEquals(TripEventOutcome.RELEASED, completed(trip1, null));
    }

    @Test @DisplayName("Un vínculo del mismo viaje pero de otro conductor no prueba nada: sigue OCUPADA")
    void tripLinkOfAnotherDriverIsNotProof() {
        anaIsOn(accepted(null, request));
        when(links.findByTripId(trip1)).thenReturn(Optional.of(new TripLink(request, trip1, UUID.randomUUID(), NOW)));
        assertEquals(TripEventOutcome.NOT_CURRENT_TRIP, completed(trip1, null));
    }

    @Test @DisplayName("No se puede comprobar (sin id_viaje ni vínculo): no se libera, Ana sale con el botón")
    void currentTripCannotBeProvenKeepsAnaBusy() {
        anaIsOn(accepted(null, request));
        assertEquals(TripEventOutcome.NOT_CURRENT_TRIP, completed(trip1, null));
    }

    @Test @DisplayName("OCUPADA por el flujo viejo, sin ninguna oferta ACEPTADO: no se libera")
    void busyWithoutAcceptedOfferKeepsAnaBusy() {
        when(offers.findByDriver(ana)).thenReturn(List.of());
        assertEquals(TripEventOutcome.NOT_CURRENT_TRIP, completed(trip1, null));
    }

    @Test @DisplayName("Evento repetido (mismo eventId): no se hace nada")
    void duplicateEventDoesNothing() {
        when(processed.markProcessed(any(), anyString(), any())).thenReturn(false);
        assertEquals(TripEventOutcome.DUPLICATE, completed(trip1, null));
        verifyNoInteractions(occupancy, locations);
    }

    @Test @DisplayName("No estaba OCUPADA (ya tocó Quedar disponible): no cambia")
    void notOccupiedIsReported() {
        when(occupancy.finishTrip(eq(ana), any(), anyString())).thenReturn(FinishTripResult.NOT_OCCUPIED);
        assertEquals(TripEventOutcome.NOT_OCCUPIED, completed(trip1, null));
        verifyNoInteractions(locations);
    }

    @Test @DisplayName("Conductor que M3 no conoce: se ignora")
    void unknownDriverIsIgnored() {
        when(occupancy.finishTrip(eq(ana), any(), anyString())).thenThrow(new DriverNotFoundException(ana));
        assertEquals(TripEventOutcome.UNKNOWN_DRIVER, completed(trip1, null));
    }

    @Test @DisplayName("Si guardar la ubicación final falla, Ana igual quedó liberada")
    void locationFailureDoesNotUndoRelease() {
        anaIsOn(accepted(trip1, null));
        when(locations.recordReportedLocation(any(), anyDouble(), anyDouble())).thenThrow(new IllegalStateException("M4 caído"));
        assertEquals(TripEventOutcome.RELEASED, completed(trip1, new GeoPosition(-27.46, -58.99)));
    }

    @Test @DisplayName("Sin correlationId, el aviso a M4 se correlaciona con el eventId")
    void eventIdIsTheDefaultCorrelation() {
        anaIsOn(accepted(trip1, null));
        UUID eventId = UUID.randomUUID();
        events.tripFinished(eventId, "TripCompleted", ana, trip1, null, null, " ");
        verify(occupancy).finishTrip(eq(ana), any(), eq(eventId.toString()));
    }

    // ---- TripCreated ----------------------------------------------------------------------------------------------

    @Test @DisplayName("TripCreated con la oferta ya ACEPTADO: guarda el vínculo y completa el id_viaje")
    void createdLinksAndFillsAcceptedOffer() {
        Solicitud offer = accepted(null, request);
        when(links.link(any())).thenReturn(true);
        when(offers.findAcceptedBySolicitudM5(ana, request)).thenReturn(Optional.of(offer));
        assertEquals(TripEventOutcome.LINKED, events.tripCreated(UUID.randomUUID(), ana, request, trip1));
        var saved = ArgumentCaptor.forClass(Solicitud.class);
        verify(offers).updateIfVersion(saved.capture(), eq(offer.version()));
        assertEquals(trip1, saved.getValue().idViaje());
        verify(links).link(new TripLink(request, trip1, ana, NOW));
    }

    @Test @DisplayName("TripCreated antes de que la oferta quede ACEPTADO: sólo guarda el vínculo")
    void createdBeforeAcceptanceOnlyLinks() {
        when(links.link(any())).thenReturn(true);
        when(offers.findAcceptedBySolicitudM5(ana, request)).thenReturn(Optional.empty());
        assertEquals(TripEventOutcome.LINKED, events.tripCreated(UUID.randomUUID(), ana, request, trip1));
        verify(offers, never()).updateIfVersion(any(), anyLong());
    }

    @Test @DisplayName("TripCreated repetido con otro eventId pero el mismo viaje: no es un conflicto")
    void createdRepeatedWithSameTripIsQuiet() {
        when(links.link(any())).thenReturn(false);
        when(links.findByRequestId(request)).thenReturn(Optional.of(new TripLink(request, trip1, ana, NOW)));
        when(offers.findAcceptedBySolicitudM5(ana, request)).thenReturn(Optional.of(accepted(trip1, request)));
        assertEquals(TripEventOutcome.LINKED, events.tripCreated(UUID.randomUUID(), ana, request, trip1));
        verify(offers, never()).updateIfVersion(any(), anyLong());
    }

    @Test @DisplayName("TripCreated que contradice un vínculo guardado (otro viaje para la misma solicitud): conflicto")
    void createdWithAnotherTripIsConflict() {
        when(links.link(any())).thenReturn(false);
        when(links.findByRequestId(request)).thenReturn(Optional.of(new TripLink(request, trip2, ana, NOW)));
        assertEquals(TripEventOutcome.LINK_CONFLICT, events.tripCreated(UUID.randomUUID(), ana, request, trip1));
        verify(offers, never()).updateIfVersion(any(), anyLong());
    }

    @Test @DisplayName("TripCreated repetido (mismo eventId): no se hace nada")
    void createdDuplicateDoesNothing() {
        when(processed.markProcessed(any(), anyString(), any())).thenReturn(false);
        assertEquals(TripEventOutcome.DUPLICATE, events.tripCreated(UUID.randomUUID(), ana, request, trip1));
        verifyNoInteractions(links);
    }
}
