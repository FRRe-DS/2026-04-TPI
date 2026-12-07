package ar.edu.utn.frre.m3.adapter.rest.contract;

import ar.edu.utn.frre.m3.adapter.persistence.entity.DriverJpaEntity;
import ar.edu.utn.frre.m3.adapter.persistence.entity.VehicleJpaEntity;
import ar.edu.utn.frre.m3.adapter.persistence.repository.SpringDataDriverRepository;
import ar.edu.utn.frre.m3.adapter.persistence.repository.SpringDataVehicleRepository;
import ar.edu.utn.frre.m3.application.port.DocumentRepository;
import ar.edu.utn.frre.m3.domain.Document;
import ar.edu.utn.frre.m3.domain.DocumentType;
import ar.edu.utn.frre.m3.domain.ReviewDecision;
import ar.edu.utn.frre.m3.domain.ServiceType;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.persistence.EntityManager;
import java.time.Instant;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.annotation.Transactional;
import static org.hamcrest.Matchers.nullValue;
import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/**
 * Contrato M3 2.0.0 · {@code GET /conductores} (filtros) y {@code GET /conductores/{id}}: los lee M4 para conocer a los
 * conductores con su ubicación guardada. Respuesta {@code ConductorConUbicacion}.
 */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
@Transactional
class DriverDirectoryContractTest {

    static final Set<String> CONDUCTOR_CON_UBICACION = Set.of("id", "dni", "nombre", "apellido", "telefono", "email", "documentos",
            "vehiculos", "habilitacion", "estado", "puntaje_promedio", "cantidad_calificaciones", "id_vehiculo_activo",
            "latitud", "longitud", "fecha_act_ubic");

    @Autowired MockMvc mvc;
    @Autowired SpringDataDriverRepository drivers;
    @Autowired SpringDataVehicleRepository vehicles;
    @Autowired DocumentRepository documents;
    @Autowired EntityManager entities;

    UUID ana, car, moto, beto;

    @BeforeEach
    void seed() throws Exception {
        Instant now = Instant.now();
        ana = UUID.randomUUID(); car = UUID.randomUUID(); moto = UUID.randomUUID(); beto = UUID.randomUUID();
        var entity = new DriverJpaEntity(ana, "ana-" + ana, "Ana Gómez", "APPROVED", 1L, now, now);
        entity.setFirstName("Ana"); entity.setLastName("Gómez"); entity.setDni("30123456");
        entity.setPhone("+5491176543210"); entity.setEmail("ana.gomez@example.com");
        drivers.saveAndFlush(entity);
        var auto = new VehicleJpaEntity(car, ana, "AUTO", "AUTO", "AR", "AB123CD", "Toyota", "Corolla", 2022, "APPROVED", 1L, now, now);
        auto.setServiceCategories("STANDARD");   // pasajeros
        vehicles.saveAndFlush(auto);
        var motoEntity = new VehicleJpaEntity(moto, ana, "MOTO", "MOTO", "AR", "A123BCD", "Honda", "Wave", 2021, "PENDING", 1L, now, now);
        motoEntity.setServiceCategories("DELIVERY"); // envíos, pero la moto está pendiente
        vehicles.saveAndFlush(motoEntity);
        var license = Document.createPendingLicense(ana, "LIC-12345678", now.minusSeconds(86_400), now.plusSeconds(86_400 * 365),
                Set.of(ServiceType.AUTO), "https://storage.example.com/licencias/1.pdf", 1, 1);
        license.review(ReviewDecision.APPROVED, "ok", "operator", 1); documents.save(license);
        ar.edu.utn.frre.m3.support.ApprovedDocuments.save(documents, ana, car);
        // Beto: perfil viejo, sin DNI, teléfono ni email; pendiente y desconectado.
        drivers.saveAndFlush(new DriverJpaEntity(beto, "beto-" + beto, "Beto", "PENDING", 1L, now, now));
        entities.flush();
        mvc.perform(patch("/api/v1/conductores/" + ana + "/estado").with(user("ana-" + ana)).contentType("application/json")
                .content("{\"estado\":\"DISPONIBLE\",\"id_vehiculo_activo\":\"" + car + "\",\"latitud\":-27.4511,\"longitud\":-58.9867}"))
                .andExpect(status().isOk());
        entities.flush();
    }

    JsonNode json(String url) throws Exception {
        return new ObjectMapper().readTree(mvc.perform(get(url).with(user("operador").roles("OPERATOR")))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString(java.nio.charset.StandardCharsets.UTF_8));
    }

    Set<String> ids(JsonNode list) {
        Set<String> out = new HashSet<>(); list.forEach(n -> out.add(n.get("id").asText())); return out;
    }

    @Test @DisplayName("GET /conductores/{id}: ConductorConUbicacion con las claves exactas del contrato")
    void getDriverReturnsConductorConUbicacion() throws Exception {
        JsonNode ana = json("/api/v1/conductores/" + this.ana);
        Set<String> keys = new HashSet<>(); ana.fieldNames().forEachRemaining(keys::add);
        assertEquals(CONDUCTOR_CON_UBICACION, keys);
        assertEquals("30123456", ana.get("dni").asText());
        assertEquals("Ana", ana.get("nombre").asText());
        assertEquals("Gómez", ana.get("apellido").asText());
        assertEquals("APROBADA", ana.get("habilitacion").asText());
        assertEquals("DISPONIBLE", ana.get("estado").asText());
        assertEquals(car.toString(), ana.get("id_vehiculo_activo").asText());
        assertEquals(-27.4511, ana.get("latitud").asDouble());
        assertTrue(ana.get("fecha_act_ubic").asText().endsWith("Z"));
        assertTrue(ana.get("puntaje_promedio").isNull());
        assertEquals(0, ana.get("cantidad_calificaciones").asInt());
        assertEquals(2, ana.get("vehiculos").size());
        JsonNode auto = ana.get("vehiculos").get(0).get("id").asText().equals(car.toString()) ? ana.get("vehiculos").get(0) : ana.get("vehiculos").get(1);
        assertEquals(Set.of("id", "tipo", "patente", "marca", "modelo", "anio", "habilitacion"), fields(auto));
        assertEquals("AB123CD", auto.get("patente").asText());
        assertEquals("APROBADA", auto.get("habilitacion").asText());
    }

    static Set<String> fields(JsonNode n) { Set<String> k = new HashSet<>(); n.fieldNames().forEachRemaining(k::add); return k; }

    @Test @DisplayName("La licencia aparece como DocumentoConductor (tipo LICENCIA, categoria null, VIGENTE)")
    void licenseAppearsAsDocumentoConductor() throws Exception {
        JsonNode doc = json("/api/v1/conductores/" + ana).get("documentos").get(0);
        assertEquals("LICENCIA", doc.get("tipo").asText());
        assertEquals("LIC-12345678", doc.get("numero").asText());
        assertTrue(doc.get("categoria").isNull());
        assertEquals("https://storage.example.com/licencias/1.pdf", doc.get("url_archivo").asText());
        assertEquals(ana.toString(), doc.get("id_conductor").asText());
        assertEquals("VIGENTE", doc.get("estado").asText());
        assertTrue(doc.get("fecha_emision").asText().matches("\\d{4}-\\d{2}-\\d{2}"));
    }

    @Test @DisplayName("Filtros combinados con 'y': estado, habilitado, tipo de vehículo y tipo de servicio")
    void filtersCombineWithAnd() throws Exception {
        assertTrue(ids(json("/api/v1/conductores?estado=DISPONIBLE&habilitado=true&tipo_vehiculo=AUTO&tipo_servicio=PASAJEROS")).contains(ana.toString()));
        assertFalse(ids(json("/api/v1/conductores?estado=DISPONIBLE")).contains(beto.toString()));
        assertTrue(ids(json("/api/v1/conductores?habilitado=false")).contains(beto.toString()));
        assertFalse(ids(json("/api/v1/conductores?habilitado=false")).contains(ana.toString()));
        assertTrue(ids(json("/api/v1/conductores?tipo_vehiculo=MOTO")).contains(ana.toString()));
        assertFalse(ids(json("/api/v1/conductores?estado=DESCONECTADO")).contains(ana.toString()));
    }

    @Test @DisplayName("tipo_servicio exige un vehículo APROBADO con ese servicio (la moto pendiente no cuenta)")
    void tipoServicioNeedsAnApprovedVehicleWithThatService() throws Exception {
        assertFalse(ids(json("/api/v1/conductores?tipo_servicio=ENVIOS")).contains(ana.toString()));
        assertFalse(ids(json("/api/v1/conductores?tipo_servicio=PASAJEROS")).contains(beto.toString()));
    }

    @Test @DisplayName("El parámetro disponible (de la 1.0.0) ya no existe: 400")
    void disponibleParameterIs400() throws Exception {
        mvc.perform(get("/api/v1/conductores?disponible=true").with(user("operador").roles("OPERATOR")))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.codigo").value("SOLICITUD_INVALIDA"));
    }

    @Test @DisplayName("latitud sin longitud o fuera de rango: 400; juntas y en rango no filtran")
    void coordinatesAreValidatedButDoNotFilter() throws Exception {
        mvc.perform(get("/api/v1/conductores?latitud=-27").with(user("operador").roles("OPERATOR"))).andExpect(status().isBadRequest());
        mvc.perform(get("/api/v1/conductores?latitud=-95&longitud=-58").with(user("operador").roles("OPERATOR"))).andExpect(status().isBadRequest());
        assertTrue(ids(json("/api/v1/conductores?latitud=10&longitud=10")).contains(ana.toString()));
    }

    @Test @DisplayName("Valores fuera del enum en los filtros: 400")
    void invalidEnumFiltersAre400() throws Exception {
        mvc.perform(get("/api/v1/conductores?estado=VOLANDO").with(user("operador").roles("OPERATOR"))).andExpect(status().isBadRequest());
        mvc.perform(get("/api/v1/conductores?tipo_vehiculo=CAMION").with(user("operador").roles("OPERATOR"))).andExpect(status().isBadRequest());
    }

    @Test @DisplayName("Perfil viejo sin DNI, teléfono ni email: aparece con nulls, sin error 500")
    void legacyDriverWithoutPersonalInfoIsListedWithNulls() throws Exception {
        mvc.perform(get("/api/v1/conductores/" + beto).with(user("operador").roles("OPERATOR")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.dni").value(nullValue()))
                .andExpect(jsonPath("$.telefono").value(nullValue()))
                .andExpect(jsonPath("$.email").value(nullValue()))
                .andExpect(jsonPath("$.estado").value("DESCONECTADO"))
                .andExpect(jsonPath("$.latitud").value(nullValue()))
                .andExpect(jsonPath("$.documentos.length()").value(0));
    }

    @Test @DisplayName("Conductor inexistente: 404 NO_ENCONTRADO")
    void unknownDriverIs404() throws Exception {
        mvc.perform(get("/api/v1/conductores/" + UUID.randomUUID()).with(user("operador").roles("OPERATOR")))
                .andExpect(status().isNotFound()).andExpect(jsonPath("$.codigo").value("NO_ENCONTRADO"));
    }

    @Test @DisplayName("GET /vehiculos/{id}: seguro → SEGURO y cédula → CEDULA_VERDE")
    void vehicleDocumentsMapKnownTypes() throws Exception {
        JsonNode docs = json("/api/v1/conductores/" + ana + "/vehiculos/" + car).get("documentos");
        Set<String> tipos = new HashSet<>(); docs.forEach(d -> tipos.add(d.get("tipo").asText()));
        assertEquals(Set.of("SEGURO", "CEDULA_VERDE"), tipos);
    }
}
