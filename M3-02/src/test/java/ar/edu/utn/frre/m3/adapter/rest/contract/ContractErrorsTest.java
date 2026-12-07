package ar.edu.utn.frre.m3.adapter.rest.contract;

import java.util.UUID;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/**
 * Formato de error del contrato M3 2.0.0 ({@code Error {codigo, mensaje}}) dentro de problem+json (AGENTS.md),
 * y rutas inexistentes: antes respondían 500 (hallazgo H-01), lo que M4, M5 y M6 leerían como "M3 caído".
 */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
class ContractErrorsTest {

    @Autowired MockMvc mvc;

    @Test @DisplayName("Ruta que no existe: 404 NO_ENCONTRADO, no 500")
    void unknownRouteIs404NotFoundNot500() throws Exception {
        mvc.perform(get("/api/v1/no-existe"))
                .andExpect(status().isNotFound())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.codigo").value("NO_ENCONTRADO"))
                .andExpect(jsonPath("$.mensaje").isString());
    }

    @Test @DisplayName("Método no soportado en una ruta del contrato: 405, no 500")
    void unsupportedMethodIs405() throws Exception {
        mvc.perform(delete("/api/v1/conductores/" + UUID.randomUUID() + "/estado"))
                .andExpect(status().isMethodNotAllowed())
                .andExpect(jsonPath("$.codigo").value("METODO_NO_PERMITIDO"));
    }

    @Test @DisplayName("Conductor inexistente en una operación del contrato: 404 con codigo y mensaje")
    void contractNotFoundKeepsCodigoAndMensaje() throws Exception {
        mvc.perform(get("/api/v1/conductores/" + UUID.randomUUID() + "/estado"))
                .andExpect(status().isNotFound())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.codigo").value("NO_ENCONTRADO"))
                .andExpect(jsonPath("$.mensaje").isString());
    }

    @Test @DisplayName("Id que no es UUID en una operación del contrato: 400 SOLICITUD_INVALIDA")
    void malformedIdIsBadRequest() throws Exception {
        mvc.perform(get("/api/v1/conductores/no-es-uuid/estado"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.codigo").value("SOLICITUD_INVALIDA"));
    }
}
