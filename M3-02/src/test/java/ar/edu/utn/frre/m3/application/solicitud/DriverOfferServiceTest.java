package ar.edu.utn.frre.m3.application.solicitud;

import ar.edu.utn.frre.m3.application.exception.DriverAccessDeniedException;
import ar.edu.utn.frre.m3.application.exception.SolicitudDuplicadaException;
import ar.edu.utn.frre.m3.application.exception.SolicitudVencidaException;
import ar.edu.utn.frre.m3.application.exception.TransicionInvalidaException;
import ar.edu.utn.frre.m3.application.port.DriverRepository;
import ar.edu.utn.frre.m3.application.port.UnitOfWork;
import ar.edu.utn.frre.m3.application.usecase.DriverAccessService;
import ar.edu.utn.frre.m3.application.usecase.DriverOccupancyService;
import ar.edu.utn.frre.m3.application.usecase.DriverOperationalStatusService;
import ar.edu.utn.frre.m3.domain.Driver;
import ar.edu.utn.frre.m3.domain.DriverOperationalState;
import ar.edu.utn.frre.m3.domain.QualificationStatus;
import ar.edu.utn.frre.m3.domain.exception.DomainValidationException;
import ar.edu.utn.frre.m3.domain.exception.DriverNotFoundException;
import ar.edu.utn.frre.m3.domain.exception.DriverNotQualifiedException;
import ar.edu.utn.frre.m3.domain.exception.IntegrationUnavailableException;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Supplier;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

/**
 * T8 · Solicitudes según el contrato M3 2.0.0 y la ruta de lotes acordada con M5 (1.5.3, 29/11).
 * M5 ofrece; Ana acepta o rechaza; al aceptar, M3 confirma con M5 y recién con el OK pasa a OCUPADO.
 */
class DriverOfferServiceTest {

    static final Instant NOW = Instant.parse("2026-11-29T15:00:00Z");
    static final PuntoViaje ORIGEN = new PuntoViaje(-27.4511, -58.9867, "Av. 9 de Julio 500");
    static final PuntoViaje DESTINO = new PuntoViaje(-27.4698, -58.8306, "Av. Sarmiento 1200");

    UUID ana = UUID.randomUUID();
    InMemorySolicitudes repo; DriverRepository drivers; DriverOperationalStatusService status; DriverAccessService access;
    M5OfferResponsePort m5; DriverOccupancyService occupancy; DriverOfferService service;

    /** Imita la tabla driver_offers, con el "update si la versión no cambió" que usa la aceptación. */
    static final class InMemorySolicitudes implements SolicitudRepository {
        final Map<UUID, Solicitud> rows = new ConcurrentHashMap<>();
        public Optional<Solicitud> findById(UUID id) { return Optional.ofNullable(rows.get(id)); }
        public Optional<Solicitud> findByIdSolicitudM5(UUID id) { return rows.values().stream().filter(s -> s.idSolicitudM5().equals(id)).findFirst(); }
        public Optional<Solicitud> findByDriverAndViaje(UUID driver, UUID viaje) {
            return rows.values().stream().filter(s -> s.driverId().equals(driver) && viaje.equals(s.idViaje())).findFirst();
        }
        public List<Solicitud> findByDriver(UUID driver) { return rows.values().stream().filter(s -> s.driverId().equals(driver)).toList(); }
        public void insert(Solicitud s) { rows.put(s.id(), s); }
        public synchronized boolean updateIfVersion(Solicitud updated, long expected) {
            Solicitud current = rows.get(updated.id());
            if (current == null || current.version() != expected) return false;
            rows.put(updated.id(), updated); return true;
        }
        public boolean existsAccepted(UUID driver, UUID idViajeOSolicitud) {
            return rows.values().stream().anyMatch(s -> s.driverId().equals(driver) && s.estado() == EstadoSolicitud.ACEPTADO
                    && (idViajeOSolicitud.equals(s.idViaje()) || idViajeOSolicitud.equals(s.solicitudIdM5())));
        }
    }

    @BeforeEach
    void setUp() {
        repo = new InMemorySolicitudes(); drivers = mock(DriverRepository.class); status = mock(DriverOperationalStatusService.class);
        access = mock(DriverAccessService.class); m5 = mock(M5OfferResponsePort.class); occupancy = mock(DriverOccupancyService.class);
        UnitOfWork inline = new UnitOfWork() {
            public <T> T executeInTransaction(Supplier<T> action) { return action.get(); }
            public void executeInTransaction(Runnable action) { action.run(); }
        };
        service = new DriverOfferService(repo, drivers, status, access, m5, occupancy, inline, Clock.fixed(NOW, ZoneOffset.UTC));
        when(drivers.findById(any())).thenAnswer(c -> Optional.of(new Driver(c.getArgument(0), "s", "N", QualificationStatus.APPROVED, 1, NOW, NOW)));
        when(drivers.findByIdWithPessimisticLock(any())).thenAnswer(c -> drivers.findById(c.getArgument(0)));
        anaIs(DriverOperationalState.AVAILABLE);
        when(occupancy.occupyIfFree(any(), any())).thenReturn(true);
    }

    void anaIs(DriverOperationalState state) { driverIs(ana, state); }
    void driverIs(UUID driver, DriverOperationalState state) {
        when(status.status(driver)).thenReturn(new DriverOperationalStatusService.Status(driver, state, UUID.randomUUID(), NOW, 1));
    }
    NuevaSolicitud nueva(UUID idM5, UUID viaje, Instant vence) {
        return new NuevaSolicitud(idM5, viaje, null, "PASAJEROS", ORIGEN, DESTINO, vence);
    }
    Solicitud ofrecida() { return service.receive(ana, nueva(UUID.randomUUID(), UUID.randomUUID(), NOW.plusSeconds(30))); }

    // ---- Recepción individual (contrato) ----------------------------------------------------------

    @Test @DisplayName("M5 ofrece un viaje a Ana DISPONIBLE: queda PENDIENTE, sin respuesta")
    void receiveStoresPendingOffer() {
        Solicitud s = ofrecida();
        assertEquals(EstadoSolicitud.PENDIENTE, s.estado());
        assertNull(s.respuesta()); assertNull(s.horaRta());
        assertEquals(s, repo.rows.get(s.id()));
    }

    @Test @DisplayName("Reenvío idéntico: la misma oferta, sin crear otra")
    void identicalResendReturnsTheSameOffer() {
        UUID idM5 = UUID.randomUUID(), viaje = UUID.randomUUID();
        Solicitud first = service.receive(ana, nueva(idM5, viaje, NOW.plusSeconds(30)));
        assertEquals(first.id(), service.receive(ana, nueva(idM5, viaje, NOW.plusSeconds(30))).id());
        assertEquals(1, repo.rows.size());
    }

    @Test @DisplayName("Mismo id de M5 o mismo viaje con otros datos: SOLICITUD_DUPLICADA")
    void duplicatesWithOtherDataConflict() {
        UUID idM5 = UUID.randomUUID(), viaje = UUID.randomUUID();
        service.receive(ana, nueva(idM5, viaje, NOW.plusSeconds(30)));
        assertThrows(SolicitudDuplicadaException.class, () -> service.receive(ana, nueva(idM5, viaje, NOW.plusSeconds(60))));
        assertThrows(SolicitudDuplicadaException.class, () -> service.receive(ana, nueva(UUID.randomUUID(), viaje, NOW.plusSeconds(60))));
    }

    @Test @DisplayName("Ana no está DISPONIBLE: 422 CONDUCTOR_NO_HABILITADO")
    void driverNotAvailableIsRejected() {
        anaIs(DriverOperationalState.CONNECTED);
        assertThrows(DriverNotQualifiedException.class, this::ofrecida);
    }

    @Test @DisplayName("La oferta llega vencida: 422 DATOS_INVALIDOS")
    void expiredOnArrivalIsRejected() {
        assertThrows(DomainValidationException.class, () -> service.receive(ana, nueva(UUID.randomUUID(), UUID.randomUUID(), NOW)));
    }

    // ---- Recepción por lote (acuerdo con M5) ------------------------------------------------------

    LoteOfertas lote(UUID solicitudM5, Instant vence, LoteOfertas.Oferta... ofertas) {
        return new LoteOfertas(solicitudM5, -27.4511, -58.9867, -27.4698, -58.8306, "AUTO", List.of(ofertas), vence);
    }

    @Test @DisplayName("Lote de M5: una solicitud por oferta, con el solicitud_id de M5 y PASAJEROS por defecto")
    void batchStoresOneOfferPerDriver() {
        UUID beto = UUID.randomUUID(); driverIs(beto, DriverOperationalState.AVAILABLE);
        UUID solicitudM5 = UUID.randomUUID(), o1 = UUID.randomUUID(), o2 = UUID.randomUUID();
        List<Solicitud> stored = service.receiveBatch(lote(solicitudM5, NOW.plusSeconds(30), new LoteOfertas.Oferta(o1, ana), new LoteOfertas.Oferta(o2, beto)));
        assertEquals(2, stored.size());
        Solicitud deAna = repo.findByIdSolicitudM5(o1).orElseThrow();
        assertEquals(ana, deAna.driverId());
        assertEquals(solicitudM5, deAna.solicitudIdM5());
        assertNull(deAna.idViaje(), "M5 todavía no tiene viaje en M6");
        assertEquals("PASAJEROS", deAna.tipoServicio());
        assertNull(deAna.origen().direccion());
    }

    @Test @DisplayName("Lote reenviado idéntico: no crea nada nuevo")
    void identicalBatchResendCreatesNothing() {
        UUID solicitudM5 = UUID.randomUUID(), o1 = UUID.randomUUID();
        service.receiveBatch(lote(solicitudM5, NOW.plusSeconds(30), new LoteOfertas.Oferta(o1, ana)));
        service.receiveBatch(lote(solicitudM5, NOW.plusSeconds(30), new LoteOfertas.Oferta(o1, ana)));
        assertEquals(1, repo.rows.size());
    }

    @Test @DisplayName("oferta_id repetido con otros datos: 409 para todo el lote, no se guarda nada")
    void conflictingBatchStoresNothing() {
        UUID beto = UUID.randomUUID(); driverIs(beto, DriverOperationalState.AVAILABLE);
        UUID o1 = UUID.randomUUID();
        service.receiveBatch(lote(UUID.randomUUID(), NOW.plusSeconds(30), new LoteOfertas.Oferta(o1, ana)));
        UUID nueva = UUID.randomUUID();
        assertThrows(SolicitudDuplicadaException.class, () -> service.receiveBatch(lote(UUID.randomUUID(), NOW.plusSeconds(30),
                new LoteOfertas.Oferta(nueva, beto), new LoteOfertas.Oferta(o1, ana))));
        assertTrue(repo.findByIdSolicitudM5(nueva).isEmpty());
    }

    @Test @DisplayName("Lote con conductor no disponible se guarda igual; conductor inexistente falla 404 sin guardar nada")
    void batchAcceptsBusyDriverAndFailsAllOnMissingDriver() {
        UUID beto = UUID.randomUUID(); driverIs(beto, DriverOperationalState.BUSY);
        UUID o1 = UUID.randomUUID(), o2 = UUID.randomUUID();
        List<Solicitud> stored = service.receiveBatch(lote(UUID.randomUUID(), NOW.plusSeconds(30),
                new LoteOfertas.Oferta(o1, ana), new LoteOfertas.Oferta(o2, beto)));
        assertEquals(2, stored.size());
        assertTrue(repo.findByIdSolicitudM5(o2).isPresent());

        UUID faltante = UUID.randomUUID(), o3 = UUID.randomUUID(), o4 = UUID.randomUUID();
        when(drivers.findById(faltante)).thenReturn(Optional.empty());
        assertThrows(DriverNotFoundException.class, () -> service.receiveBatch(lote(UUID.randomUUID(), NOW.plusSeconds(30),
                new LoteOfertas.Oferta(o3, ana), new LoteOfertas.Oferta(o4, faltante))));
        assertTrue(repo.findByIdSolicitudM5(o3).isEmpty());
    }

    @Test @DisplayName("Reenvío idéntico ya vencido sigue devolviendo 200 sin crear duplicados")
    void expiredIdenticalResendStillSucceeds() {
        UUID sol = UUID.randomUUID(), o1 = UUID.randomUUID();
        Instant past = NOW.minusSeconds(10);
        var original = new Solicitud(UUID.randomUUID(), ana, o1, null, sol, "PASAJEROS",
                new PuntoViaje(-27.4511, -58.9867, null), new PuntoViaje(-27.4698, -58.8306, null),
                EstadoSolicitud.PENDIENTE, past, null, null, past.minusSeconds(30), 0, "AUTO");
        repo.insert(original);
        List<Solicitud> res = service.receiveBatch(lote(sol, past, new LoteOfertas.Oferta(o1, ana)));
        assertEquals(1, res.size());
    }

    @Test @DisplayName("Lote vencido o vacío: se rechaza entero")
    void expiredOrEmptyBatchIsRejected() {
        assertThrows(DomainValidationException.class, () -> service.receiveBatch(lote(UUID.randomUUID(), NOW, new LoteOfertas.Oferta(UUID.randomUUID(), ana))));
        assertThrows(IllegalArgumentException.class, () -> service.receiveBatch(lote(UUID.randomUUID(), NOW.plusSeconds(30))));
    }

    // ---- Listado ------------------------------------------------------------------------------------

    @Test @DisplayName("Listar marca VENCIDA a la pendiente cuyo plazo pasó, y filtra por estado")
    void listMarksExpiredAndFilters() {
        Solicitud vigente = ofrecida();
        Solicitud vieja = new Solicitud(UUID.randomUUID(), ana, UUID.randomUUID(), UUID.randomUUID(), null, "PASAJEROS", ORIGEN, DESTINO,
                EstadoSolicitud.PENDIENTE, NOW.minusSeconds(1), null, null, NOW.minusSeconds(60), 0);
        repo.insert(vieja);
        assertEquals(List.of(vieja.id()), service.list(ana, EstadoSolicitud.VENCIDA).stream().map(Solicitud::id).toList());
        assertEquals(List.of(vigente.id()), service.list(ana, EstadoSolicitud.PENDIENTE).stream().map(Solicitud::id).toList());
        assertEquals(EstadoSolicitud.VENCIDA, repo.rows.get(vieja.id()).estado());
        assertEquals(2, service.list(ana, null).size());
    }

    // ---- Respuesta del conductor --------------------------------------------------------------------

    @Test @DisplayName("Rechazar: se guarda sin consultar a M5 (contrato M3 2.0.0)")
    void rejectingDoesNotCallM5() {
        Solicitud s = ofrecida();
        Solicitud answered = service.respond(s.id(), "RECHAZADO", NOW.plusSeconds(5));
        assertEquals(EstadoSolicitud.RECHAZADO, answered.estado());
        assertEquals("RECHAZADO", answered.respuesta());
        assertEquals(NOW.plusSeconds(5), answered.horaRta());
        verifyNoInteractions(m5, occupancy);
    }

    @Test @DisplayName("Aceptar: confirma con M5 (oferta_id y solicitud_id) y recién ahí pasa a OCUPADO")
    void acceptingConfirmsWithM5AndOccupies() {
        UUID solicitudM5 = UUID.randomUUID(), o1 = UUID.randomUUID();
        service.receiveBatch(lote(solicitudM5, NOW.plusSeconds(30), new LoteOfertas.Oferta(o1, ana)));
        Solicitud s = repo.findByIdSolicitudM5(o1).orElseThrow();
        Solicitud answered = service.respond(s.id(), "ACEPTADO", NOW.plusSeconds(3));
        assertEquals(EstadoSolicitud.ACEPTADO, answered.estado());
        verify(m5).confirmAcceptance(o1, solicitudM5, ana);
        verify(occupancy).occupyIfFree(eq(ana), anyString());
    }

    @Test @DisplayName("M5 no valida la aceptación: 409 y la oferta sigue PENDIENTE, Ana no queda ocupada")
    void m5RefusesAcceptance() {
        Solicitud s = ofrecida();
        doThrow(new OfferNotValidatedException("ya asignada")).when(m5).confirmAcceptance(any(), any(), any());
        assertThrows(TransicionInvalidaException.class, () -> service.respond(s.id(), "ACEPTADO", NOW));
        assertEquals(EstadoSolicitud.PENDIENTE, repo.rows.get(s.id()).estado());
        verifyNoInteractions(occupancy);
    }

    @Test @DisplayName("M5 no responde: 502 y la oferta sigue PENDIENTE")
    void m5Unavailable() {
        Solicitud s = ofrecida();
        doThrow(new IntegrationUnavailableException("timeout")).when(m5).confirmAcceptance(any(), any(), any());
        assertThrows(IntegrationUnavailableException.class, () -> service.respond(s.id(), "ACEPTADO", NOW));
        assertEquals(EstadoSolicitud.PENDIENTE, repo.rows.get(s.id()).estado());
        verifyNoInteractions(occupancy);
    }

    @Test @DisplayName("Oferta vencida: 410 SOLICITUD_VENCIDA y queda VENCIDA")
    void expiredOfferIsGone() {
        Solicitud vieja = new Solicitud(UUID.randomUUID(), ana, UUID.randomUUID(), UUID.randomUUID(), null, "PASAJEROS", ORIGEN, DESTINO,
                EstadoSolicitud.PENDIENTE, NOW, null, null, NOW.minusSeconds(60), 0);
        repo.insert(vieja);
        assertThrows(SolicitudVencidaException.class, () -> service.respond(vieja.id(), "ACEPTADO", NOW));
        assertEquals(EstadoSolicitud.VENCIDA, repo.rows.get(vieja.id()).estado());
        verifyNoInteractions(m5);
    }

    @Test @DisplayName("Responder dos veces: 409 TRANSICION_INVALIDA")
    void answeringTwiceConflicts() {
        Solicitud s = ofrecida();
        service.respond(s.id(), "RECHAZADO", NOW);
        assertThrows(TransicionInvalidaException.class, () -> service.respond(s.id(), "ACEPTADO", NOW));
    }

    @Test @DisplayName("Oferta de otro conductor: 403")
    void anotherDriversOfferIsForbidden() {
        Solicitud s = ofrecida();
        doThrow(new DriverAccessDeniedException("no")).when(access).own(ana);
        assertThrows(DriverAccessDeniedException.class, () -> service.respond(s.id(), "RECHAZADO", NOW));
    }

    @Test @DisplayName("Respuesta que no es ACEPTADO ni RECHAZADO: 400")
    void invalidAnswerIsBadRequest() {
        Solicitud s = ofrecida();
        assertThrows(IllegalArgumentException.class, () -> service.respond(s.id(), "TAL VEZ", NOW));
    }

    @Test @DisplayName("Ana ya no está DISPONIBLE (por ejemplo, OCUPADA): 409 sin llamar a M5")
    void acceptWhileNotAvailableConflictsWithoutCallingM5() {
        Solicitud s = ofrecida();
        anaIs(DriverOperationalState.BUSY);
        assertThrows(TransicionInvalidaException.class, () -> service.respond(s.id(), "ACEPTADO", NOW));
        verifyNoInteractions(m5);
    }

    @Test @DisplayName("Dos aceptaciones simultáneas de Ana: sólo una gana, la otra recibe 409")
    void onlyOneOfTwoConcurrentAcceptancesWins() throws Exception {
        Solicitud a = ofrecida(), b = ofrecida();
        CountDownLatch bothAtM5 = new CountDownLatch(2);
        doAnswer(inv -> { bothAtM5.countDown(); bothAtM5.await(2, TimeUnit.SECONDS); return null; })
                .when(m5).confirmAcceptance(any(), any(), any());
        AtomicBoolean free = new AtomicBoolean(true);
        when(occupancy.occupyIfFree(eq(ana), anyString())).thenAnswer(inv -> free.getAndSet(false));

        ExecutorService pool = Executors.newFixedThreadPool(2);
        Future<?> fa = pool.submit(() -> service.respond(a.id(), "ACEPTADO", NOW));
        Future<?> fb = pool.submit(() -> service.respond(b.id(), "ACEPTADO", NOW));
        int conflicts = 0;
        for (Future<?> f : List.of(fa, fb)) {
            try { f.get(5, TimeUnit.SECONDS); } catch (ExecutionException ex) {
                assertInstanceOf(TransicionInvalidaException.class, ex.getCause()); conflicts++;
            }
        }
        pool.shutdownNow();
        assertEquals(1, conflicts);
        assertEquals(1, repo.rows.values().stream().filter(s -> s.estado() == EstadoSolicitud.ACEPTADO).count());
    }

    @Test @DisplayName("Solicitud inexistente: 404")
    void unknownOfferIsNotFound() {
        assertThrows(NoSuchElementException.class, () -> service.respond(UUID.randomUUID(), "ACEPTADO", NOW));
    }
}
