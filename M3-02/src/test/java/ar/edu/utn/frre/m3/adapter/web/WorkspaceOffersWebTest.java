package ar.edu.utn.frre.m3.adapter.web;

import ar.edu.utn.frre.m3.adapter.integration.ServiceTokenProvider;
import ar.edu.utn.frre.m3.adapter.persistence.entity.DriverJpaEntity;
import ar.edu.utn.frre.m3.adapter.persistence.entity.VehicleJpaEntity;
import ar.edu.utn.frre.m3.adapter.persistence.repository.SpringDataDriverRepository;
import ar.edu.utn.frre.m3.adapter.persistence.repository.SpringDataVehicleRepository;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpServer;
import jakarta.persistence.EntityManager;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.UUID;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.annotation.Transactional;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.not;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/**
 * T8 · Web del conductor alineada con el contrato: los pedidos son las solicitudes guardadas (M3 2.0.0), aceptar usa la
 * misma regla que la API (confirma con M5) y "Iniciar"/"Finalizar" se sacaron (son acciones del conductor contra M6 con su
 * propio token). En su lugar, "Quedar disponible" hace lo mismo que PATCH /estado con DISPONIBLE.
 */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
@Transactional
class WorkspaceOffersWebTest {

    static final HttpServer M5 = startM5();

    static HttpServer startM5() {
        try {
            HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
            server.createContext("/api/v1/ofertas", e -> {
                e.getRequestBody().readAllBytes();
                byte[] body = "{\"repetida\":false}".getBytes(StandardCharsets.UTF_8);
                e.getResponseHeaders().set("Content-Type", "application/json");
                e.sendResponseHeaders(200, body.length); e.getResponseBody().write(body); e.close();
            });
            server.start();
            return server;
        } catch (java.io.IOException ex) { throw new IllegalStateException(ex); }
    }

    @DynamicPropertySource
    static void m5(DynamicPropertyRegistry r) {
        r.add("m3.integration.m5-base-url", () -> "http://127.0.0.1:" + M5.getAddress().getPort());
    }

    @AfterAll static void stop() { M5.stop(0); }

    @Autowired MockMvc mvc;
    @Autowired SpringDataDriverRepository drivers;
    @Autowired SpringDataVehicleRepository vehicles;
    @Autowired EntityManager entities;
    @Autowired ar.edu.utn.frre.m3.application.port.DocumentRepository documents;
    @Autowired ar.edu.utn.frre.m3.application.solicitud.SolicitudRepository offers;
    @MockBean ServiceTokenProvider tokens;

    UUID ana, car, offer;
    String subject;

    @BeforeEach
    void anaHasAPendingOffer() throws Exception {
        when(tokens.token(anyString())).thenReturn("token-m3");
        ana = UUID.randomUUID(); car = UUID.randomUUID(); subject = "ana-" + ana;
        Instant now = Instant.now();
        drivers.saveAndFlush(new DriverJpaEntity(ana, subject, "Ana", "APPROVED", 1L, now, now));
        vehicles.saveAndFlush(new VehicleJpaEntity(car, ana, "AUTO", "AUTO", "AR", "WEB123", "Fiat", "Cronos", 2023, "APPROVED", 1L, now, now));
        ar.edu.utn.frre.m3.support.ApprovedDocuments.save(documents, ana, car);
        mvc.perform(patch("/api/v1/conductores/" + ana + "/estado").with(user(subject)).contentType("application/json")
                .content("{\"estado\":\"DISPONIBLE\",\"id_vehiculo_activo\":\"" + car + "\"}")).andExpect(status().isOk());
        entities.flush();
        offer = UUID.randomUUID();
        var origen = new ar.edu.utn.frre.m3.application.solicitud.PuntoViaje(-27.4511, -58.9867, "Av. 9 de Julio 500");
        var destino = new ar.edu.utn.frre.m3.application.solicitud.PuntoViaje(-27.4698, -58.8306, "Av. Sarmiento 1200");
        offers.insert(new ar.edu.utn.frre.m3.application.solicitud.Solicitud(
                offer, ana, UUID.randomUUID(), UUID.randomUUID(), UUID.randomUUID(), "PASAJEROS",
                origen, destino, ar.edu.utn.frre.m3.application.solicitud.EstadoSolicitud.PENDIENTE,
                now.plusSeconds(60).truncatedTo(ChronoUnit.MILLIS), null, null, now, 0, "AUTO"));
        entities.flush();
    }

    String estadoDeAna() throws Exception {
        return new ObjectMapper().readTree(mvc.perform(get("/api/v1/conductores/" + ana + "/estado").with(user(subject)))
                .andReturn().getResponse().getContentAsString()).get("estado").asText();
    }

    @Test @DisplayName("/ui/offers lista las solicitudes guardadas con su origen y destino")
    void offersPageListsContractOffers() throws Exception {
        mvc.perform(get("/ui/offers").with(user(subject).roles("DRIVER")))
                .andExpect(status().isOk())
                .andExpect(content().string(containsString("Av. 9 de Julio 500")))
                .andExpect(content().string(containsString("Av. Sarmiento 1200")));
    }

    @Test @DisplayName("Aceptar desde la web confirma con M5 y deja a Ana OCUPADA")
    void acceptingFromTheWebUsesTheSameRules() throws Exception {
        mvc.perform(post("/ui/offers/" + offer + "/decision").with(user(subject).roles("DRIVER")).with(csrf()).param("decision", "ACEPTADO"))
                .andExpect(status().is3xxRedirection());
        entities.flush();
        assertEquals(ar.edu.utn.frre.m3.application.solicitud.EstadoSolicitud.ACEPTADO, offers.findById(offer).orElseThrow().estado());
        assertEquals("OCUPADO", estadoDeAna());
    }

    @Test @DisplayName("Rechazar desde la web guarda RECHAZADO")
    void rejectingFromTheWeb() throws Exception {
        mvc.perform(post("/ui/offers/" + offer + "/decision").with(user(subject).roles("DRIVER")).with(csrf()).param("decision", "RECHAZADO"))
                .andExpect(status().is3xxRedirection());
        entities.flush();
        assertEquals(ar.edu.utn.frre.m3.application.solicitud.EstadoSolicitud.RECHAZADO, offers.findById(offer).orElseThrow().estado());
    }

    @Test @DisplayName("/ui/trip muestra la oferta aceptada y 'Quedar disponible', sin 'Iniciar' ni 'Finalizar'")
    void tripPageShowsAcceptedOfferAndAvailableButton() throws Exception {
        mvc.perform(post("/ui/offers/" + offer + "/decision").with(user(subject).roles("DRIVER")).with(csrf()).param("decision", "ACEPTADO"));
        entities.flush();
        mvc.perform(get("/ui/trip").with(user(subject).roles("DRIVER")))
                .andExpect(status().isOk())
                .andExpect(content().string(containsString("Quedar disponible")))
                .andExpect(content().string(containsString("Av. Sarmiento 1200")))
                .andExpect(content().string(not(containsString("Iniciar viaje"))))
                .andExpect(content().string(not(containsString("Finalizar viaje"))));
    }

    @Test @DisplayName("'Quedar disponible' libera a Ana (DISPONIBLE)")
    void becomeAvailableButtonReleasesTheDriver() throws Exception {
        mvc.perform(post("/ui/offers/" + offer + "/decision").with(user(subject).roles("DRIVER")).with(csrf()).param("decision", "ACEPTADO"));
        entities.flush();
        assertEquals("OCUPADO", estadoDeAna());
        mvc.perform(post("/ui/trip/available").with(user(subject).roles("DRIVER")).with(csrf())).andExpect(status().is3xxRedirection());
        entities.flush();
        assertEquals("DISPONIBLE", estadoDeAna());
    }

    @Test @DisplayName("Las rutas viejas de iniciar y finalizar ya no existen")
    void oldTripActionsAreGone() throws Exception {
        mvc.perform(post("/ui/trip/trip-42/start").with(user(subject).roles("DRIVER")).with(csrf())).andExpect(status().is4xxClientError());
        mvc.perform(post("/ui/trip/trip-42/complete").with(user(subject).roles("DRIVER")).with(csrf())).andExpect(status().is4xxClientError());
    }
}
