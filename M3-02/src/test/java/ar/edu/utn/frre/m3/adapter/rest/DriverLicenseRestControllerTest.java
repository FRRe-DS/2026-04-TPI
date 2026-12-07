package ar.edu.utn.frre.m3.adapter.rest;

import ar.edu.utn.frre.m3.application.usecase.RegisterDriverLicenseCommand;
import ar.edu.utn.frre.m3.application.usecase.RegisterDriverLicenseUseCase;
import ar.edu.utn.frre.m3.domain.Document;
import ar.edu.utn.frre.m3.domain.Driver;
import ar.edu.utn.frre.m3.domain.QualificationStatus;
import ar.edu.utn.frre.m3.domain.ServiceType;
import java.time.Instant;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.stream.IntStream;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import static org.hamcrest.Matchers.hasLength;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/**
 * T9 · Contrato REST de la licencia de Ana: historial paginado por cursor de revisión y precondiciones
 * del alta (If-Match, Idempotency-Key). Los errores salen como {@code application/problem+json}.
 *
 * <p>Antes de T9 el GET del historial no lo ejecutaba ninguna prueba (25 de sus 32 ramas sin cubrir) y
 * del POST sólo se probaba el camino feliz contra la base de datos.
 */
class DriverLicenseRestControllerTest {

    static final Instant NOW = Instant.parse("2026-11-28T12:00:00Z");
    static final String PAYLOAD = """
            {"documentNumber":"LIC-123","issuedAt":"2026-01-01T00:00:00Z",
             "validUntil":"2027-01-01T00:00:00Z","serviceTypes":["AUTO"]}
            """;

    RegisterDriverLicenseUseCase licenses;
    MockMvc mvc;
    UUID anaId = UUID.randomUUID();
    String path = "/api/v1/drivers/" + anaId + "/documents";

    @BeforeEach
    void setUp() {
        licenses = mock(RegisterDriverLicenseUseCase.class);
        mvc = MockMvcBuilders.standaloneSetup(new DriverLicenseRestController(licenses))
                .setControllerAdvice(new GlobalRestExceptionHandler()).build();
        when(licenses.driver(anaId)).thenReturn(
                new Driver(anaId, "ana", "Ana", QualificationStatus.APPROVED, 7, NOW, NOW));
    }

    /** Historial de Ana con revisiones N..1, la más nueva primero (como lo devuelve el caso de uso). */
    void anaHasRevisions(int count) {
        List<Document> history = IntStream.iterate(count, r -> r >= 1, r -> r - 1)
                .mapToObj(r -> Document.createPendingLicense(anaId, "LIC-" + r, NOW.minusSeconds(86_400),
                        NOW.plusSeconds(86_400), Set.of(ServiceType.AUTO), null, r, 1))
                .toList();
        when(licenses.history(anaId)).thenReturn(history);
    }

    // ---- GET historial ------------------------------------------------------------------------

    @Test @DisplayName("Primera página: 2 de 5 revisiones, cursor a la última mostrada, ETag con la versión de Ana")
    void firstPageHasCursorAndETag() throws Exception {
        anaHasRevisions(5);
        mvc.perform(get(path).param("limit", "2").header("X-Correlation-ID", "corr-1"))
                .andExpect(status().isOk())
                .andExpect(header().string("ETag", "\"7\""))
                .andExpect(header().string("X-Correlation-ID", "corr-1"))
                .andExpect(jsonPath("$.items.length()").value(2))
                .andExpect(jsonPath("$.items[0].revision").value(5))
                .andExpect(jsonPath("$.items[1].revision").value(4))
                .andExpect(jsonPath("$.nextCursor").value("4"))
                .andExpect(jsonPath("$.items[0].documentNumber").doesNotExist());
    }

    @Test @DisplayName("Con cursor=4 sigue desde la revisión 3; la última página no trae cursor")
    void cursorContinuesAndLastPageHasNoCursor() throws Exception {
        anaHasRevisions(5);
        mvc.perform(get(path).param("limit", "2").param("cursor", "4"))
                .andExpect(jsonPath("$.items[0].revision").value(3))
                .andExpect(jsonPath("$.nextCursor").value("2"));
        mvc.perform(get(path).param("limit", "2").param("cursor", "2"))
                .andExpect(jsonPath("$.items.length()").value(1))
                .andExpect(jsonPath("$.items[0].revision").value(1))
                .andExpect(jsonPath("$.nextCursor").doesNotExist());
    }

    @Test @DisplayName("Sin parámetros: hasta 20 por página y genera un X-Correlation-ID si no vino")
    void defaultsAndGeneratedCorrelationId() throws Exception {
        anaHasRevisions(3);
        mvc.perform(get(path).header("X-Correlation-ID", " "))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(3))
                .andExpect(jsonPath("$.nextCursor").doesNotExist())
                .andExpect(header().string("X-Correlation-ID", hasLength(36)));
    }

    @Test @DisplayName("limit=0, limit=101, limit=abc o cursor=-1: 400 problem+json sin consultar el historial")
    void invalidPaginationIsBadRequest() throws Exception {
        String[][] cases = {{"limit", "0"}, {"limit", "101"}, {"limit", "abc"}, {"cursor", "-1"}};
        for (String[] bad : cases) {
            mvc.perform(get(path).param(bad[0], bad[1]))
                    .andExpect(status().isBadRequest())
                    .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON));
        }
        verify(licenses, never()).history(any());
    }

    // ---- POST alta de licencia: precondiciones -------------------------------------------------

    @Test @DisplayName("Alta válida: pasa la versión de If-Match sin comillas y devuelve 201 con Location y ETag")
    void validSubmissionDelegatesWithExpectedVersion() throws Exception {
        Document created = Document.createPendingLicense(anaId, "LIC-123", Instant.parse("2026-01-01T00:00:00Z"),
                Instant.parse("2027-01-01T00:00:00Z"), Set.of(ServiceType.AUTO), null, 1, 8);
        when(licenses.register(any())).thenReturn(created);

        mvc.perform(post(path).contentType(MediaType.APPLICATION_JSON).content(PAYLOAD)
                        .header("If-Match", "\"7\"").header("Idempotency-Key", "license-key-000001"))
                .andExpect(status().isCreated())
                .andExpect(header().string("Location", path + "/" + created.getId()))
                .andExpect(header().string("ETag", "\"8\""));

        var command = ArgumentCaptor.forClass(RegisterDriverLicenseCommand.class);
        verify(licenses).register(command.capture());
        assertEquals(7, command.getValue().expectedVersion());
        assertEquals(64, command.getValue().requestHash().length(), "huella SHA-256 en hexadecimal");
    }

    @Test @DisplayName("Sin If-Match: 428 Precondition Required")
    void missingIfMatchIs428() throws Exception {
        for (String ifMatch : new String[]{null, " "}) {
            var request = post(path).contentType(MediaType.APPLICATION_JSON).content(PAYLOAD)
                    .header("Idempotency-Key", "license-key-000001");
            if (ifMatch != null) request.header("If-Match", ifMatch);
            mvc.perform(request)
                    .andExpect(status().isPreconditionRequired())
                    .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON));
        }
        verify(licenses, never()).register(any());
    }

    @Test @DisplayName("If-Match que no es una versión positiva o Idempotency-Key fuera de 16..128: 400")
    void malformedPreconditionsAreBadRequest() throws Exception {
        String[][] cases = {{"\"0\"", "license-key-000001"}, {"\"*\"", "license-key-000001"},
                {"\"7\"", null}, {"\"7\"", "corta"}, {"\"7\"", "k".repeat(129)}};
        for (String[] bad : cases) {
            var request = post(path).contentType(MediaType.APPLICATION_JSON).content(PAYLOAD).header("If-Match", bad[0]);
            if (bad[1] != null) request.header("Idempotency-Key", bad[1]);
            mvc.perform(request).andExpect(status().isBadRequest());
        }
        verify(licenses, never()).register(any());
    }
}
