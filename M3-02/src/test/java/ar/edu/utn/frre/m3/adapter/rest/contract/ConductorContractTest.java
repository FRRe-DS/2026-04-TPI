package ar.edu.utn.frre.m3.adapter.rest.contract;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.UUID;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.transaction.annotation.Transactional;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.nullValue;
import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/**
 * Contrato M3 3.0.1 · Alta de conductor, documentación, vehículos (incl. VTV y tipos-servicio) y habilitaciones.
 */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
@Transactional
class ConductorContractTest {

    @Autowired MockMvc mvc;
    private final ObjectMapper json = new ObjectMapper();

    ResultActions createDriver(String dni, String email) throws Exception {
        return mvc.perform(post("/api/v1/conductores")
                .with(user("op-user").roles("OPERATOR"))
                .contentType("application/json")
                .content("""
                    {"dni":"%s","nombre":"Ana","apellido":"Gómez","telefono":"+5491176543210","email":"%s"}"""
                        .formatted(dni, email)));
    }

    @Test @DisplayName("Onboarding completo 3.0.1: alta, licencia con URL normalizada, aprobación, vehículo, VTV/seguro/cédula y tipos-servicio")
    void fullOnboarding301Flow() throws Exception {
        String createdBody = createDriver("30123456", "ana.gomez@example.com")
                .andExpect(status().isCreated())
                .andExpect(header().string("Location", containsString("/api/v1/conductores/")))
                .andExpect(jsonPath("$.dni").value("30123456"))
                .andExpect(jsonPath("$.habilitacion").value("PENDIENTE"))
                .andExpect(jsonPath("$.estado").value("DESCONECTADO"))
                .andExpect(jsonPath("$.puntaje_promedio").value(nullValue()))
                .andExpect(jsonPath("$.cantidad_calificaciones").value(0))
                .andReturn().getResponse().getContentAsString();
        UUID driverId = UUID.fromString(json.readTree(createdBody).get("id").asText());

        // DNI duplicado -> 409 DNI_DUPLICADO
        createDriver("30123456", "otra@example.com")
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.codigo").value("DNI_DUPLICADO"));

        // Aprobar sin licencia vigente -> 422 LICENCIA_VIGENTE_REQUERIDA
        mvc.perform(post("/api/v1/conductores/" + driverId + "/habilitacion")
                        .with(user("op-user").roles("OPERATOR"))
                        .contentType("application/json")
                        .content("{\"accion\":\"APROBAR\",\"motivo\":\"Licencia ok\"}"))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.codigo").value("LICENCIA_VIGENTE_REQUERIDA"));

        // Cargar licencia con URL sin slash final -> normalizada a https://storage.example.com/
        mvc.perform(post("/api/v1/conductores/" + driverId + "/documentacion")
                        .with(user("op-user").roles("OPERATOR"))
                        .contentType("application/json")
                        .content("""
                            {"tipo":"LICENCIA","numero":"LIC-987","categoria":"B1","fecha_emision":"2026-01-01",
                             "fecha_vencimiento":"2030-01-01","url_archivo":"https://storage.example.com"}"""))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.tipo").value("LICENCIA"))
                .andExpect(jsonPath("$.categoria").value("B1"))
                .andExpect(jsonPath("$.url_archivo").value("https://storage.example.com/"))
                .andExpect(jsonPath("$.estado").value("VIGENTE"));

        // Aprobar conductor -> 200 eventos con ALTA + APROBAR
        mvc.perform(post("/api/v1/conductores/" + driverId + "/habilitacion")
                        .with(user("op-user").roles("OPERATOR"))
                        .contentType("application/json")
                        .content("{\"accion\":\"APROBAR\",\"motivo\":\"Documentación completa\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.id_conductor").value(driverId.toString()))
                .andExpect(jsonPath("$.estado").value("APROBADA"))
                .andExpect(jsonPath("$.eventos.length()").value(2))
                .andExpect(jsonPath("$.eventos[0].accion").value("ALTA"))
                .andExpect(jsonPath("$.eventos[0].estado_anterior").value(nullValue()))
                .andExpect(jsonPath("$.eventos[1].accion").value("APROBAR"))
                .andExpect(jsonPath("$.eventos[1].estado_nuevo").value("APROBADA"));

        // GET habilitación resumen
        mvc.perform(get("/api/v1/conductores/" + driverId + "/habilitacion")
                        .with(user("op-user").roles("OPERATOR")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.estado").value("APROBADA"))
                .andExpect(jsonPath("$.historial.length()").value(2));

        // Misma transición repetida -> 409 TRANSICION_INVALIDA
        mvc.perform(post("/api/v1/conductores/" + driverId + "/habilitacion")
                        .with(user("op-user").roles("OPERATOR"))
                        .contentType("application/json")
                        .content("{\"accion\":\"APROBAR\",\"motivo\":\"Repetido\"}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.codigo").value("TRANSICION_INVALIDA"));

        // Registrar vehículo -> 201 con tipos_serv habilitado: false
        String vehicleBody = mvc.perform(post("/api/v1/conductores/" + driverId + "/vehiculos")
                        .with(user("op-user").roles("OPERATOR"))
                        .contentType("application/json")
                        .content("""
                            {"tipo":"AUTO","patente":"AB123CD","marca":"Toyota","modelo":"Corolla","anio":2022,"tipos_serv":["PASAJEROS"]}"""))
                .andExpect(status().isCreated())
                .andExpect(header().string("Location", containsString("/vehiculos/")))
                .andExpect(jsonPath("$.habilitacion").value("PENDIENTE"))
                .andExpect(jsonPath("$.tipos_serv[0].tipo").value("PASAJEROS"))
                .andExpect(jsonPath("$.tipos_serv[0].habilitado").value(false))
                .andReturn().getResponse().getContentAsString();
        UUID vehicleId = UUID.fromString(json.readTree(vehicleBody).get("id").asText());

        // Patente duplicada -> 409 PATENTE_DUPLICADA
        mvc.perform(post("/api/v1/conductores/" + driverId + "/vehiculos")
                        .with(user("op-user").roles("OPERATOR"))
                        .contentType("application/json")
                        .content("""
                            {"tipo":"AUTO","patente":"ab 123 cd","marca":"Toyota","modelo":"Corolla","anio":2022,"tipos_serv":["PASAJEROS"]}"""))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.codigo").value("PATENTE_DUPLICADA"));

        // Cargar SEGURO, CEDULA_VERDE y VTV
        mvc.perform(post("/api/v1/conductores/" + driverId + "/vehiculos/" + vehicleId + "/documentacion")
                        .with(user("op-user").roles("OPERATOR"))
                        .contentType("application/json")
                        .content("""
                            {"tipo":"SEGURO","numero":"POL-1","entidad_emisora":"La Caja","fecha_emision":"2026-01-01",
                             "fecha_vencimiento":"2030-01-01","url_archivo":"https://docs.example.com/seguro.pdf"}"""))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.tipo").value("SEGURO"));
        mvc.perform(post("/api/v1/conductores/" + driverId + "/vehiculos/" + vehicleId + "/documentacion")
                        .with(user("op-user").roles("OPERATOR"))
                        .contentType("application/json")
                        .content("""
                            {"tipo":"CEDULA_VERDE","numero":"CED-1","fecha_emision":"2026-01-01",
                             "fecha_vencimiento":"2030-01-01","url_archivo":"https://docs.example.com/cedula.pdf"}"""))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.tipo").value("CEDULA_VERDE"));
        mvc.perform(post("/api/v1/conductores/" + driverId + "/vehiculos/" + vehicleId + "/documentacion")
                        .with(user("op-user").roles("OPERATOR"))
                        .contentType("application/json")
                        .content("""
                            {"tipo":"VTV","numero":"VTV-1","entidad_emisora":"Taller","fecha_emision":"2026-01-01",
                             "fecha_vencimiento":"2030-01-01","url_archivo":"https://docs.example.com/vtv.pdf"}"""))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.tipo").value("VTV"));

        // Aprobar vehículo -> 200 eventos y tipos-servicio pasa a habilitado: true
        mvc.perform(post("/api/v1/conductores/" + driverId + "/vehiculos/" + vehicleId + "/habilitacion")
                        .with(user("op-user").roles("OPERATOR"))
                        .contentType("application/json")
                        .content("{\"accion\":\"APROBAR\",\"motivo\":\"Todo en orden\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.id_vehiculo").value(vehicleId.toString()))
                .andExpect(jsonPath("$.estado").value("APROBADA"))
                .andExpect(jsonPath("$.eventos.length()").value(2));

        mvc.perform(get("/api/v1/conductores/" + driverId + "/vehiculos?tipo=AUTO&habilitacion=APROBADA")
                        .with(user("op-user").roles("OPERATOR")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(1))
                .andExpect(jsonPath("$[0].id").value(vehicleId.toString()));

        mvc.perform(get("/api/v1/conductores/" + driverId + "/vehiculos/" + vehicleId + "/tipos-servicio")
                        .with(user("op-user").roles("OPERATOR")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].tipo").value("PASAJEROS"))
                .andExpect(jsonPath("$[0].habilitado").value(true));

        JsonNode driverView = json.readTree(mvc.perform(get("/api/v1/conductores/" + driverId)
                        .with(user("op-user").roles("OPERATOR")))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
        assertEquals("B1", driverView.get("documentos").get(0).get("categoria").asText());
    }

    @Test @DisplayName("Validaciones 400/422 en alta de conductor y carga de documentación")
    void validations400And422() throws Exception {
        createDriver("123", "ana@example.com").andExpect(status().isBadRequest()).andExpect(jsonPath("$.codigo").value("SOLICITUD_INVALIDA"));
        createDriver("30123456", "no-email").andExpect(status().isBadRequest()).andExpect(jsonPath("$.codigo").value("SOLICITUD_INVALIDA"));

        String created = createDriver("31123456", "val@example.com").andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
        UUID driverId = UUID.fromString(json.readTree(created).get("id").asText());

        mvc.perform(post("/api/v1/conductores/" + driverId + "/documentacion")
                        .with(user("op-user").roles("OPERATOR"))
                        .contentType("application/json")
                        .content("""
                            {"tipo":"LICENCIA","numero":"L-1","fecha_emision":"2026-05-01",
                             "fecha_vencimiento":"2026-05-01","url_archivo":"https://docs.example.com/l.pdf"}"""))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.codigo").value("DATOS_INVALIDOS"));
    }
}
