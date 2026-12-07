package ar.edu.utn.frre.m3.adapter.security;
import ar.edu.utn.frre.m3.adapter.persistence.entity.DriverJpaEntity;
import ar.edu.utn.frre.m3.adapter.persistence.repository.SpringDataDriverRepository;
import com.nimbusds.jose.*;
import com.nimbusds.jose.crypto.RSASSASigner;
import com.nimbusds.jose.jwk.*;
import com.nimbusds.jose.jwk.gen.RSAKeyGenerator;
import com.nimbusds.jwt.*;
import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.*;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.*;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.annotation.Transactional;
import static org.hamcrest.Matchers.containsString;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;
@SpringBootTest(properties={"spring.datasource.url=jdbc:h2:mem:m3_security;MODE=PostgreSQL;DB_CLOSE_DELAY=-1"})
@AutoConfigureMockMvc @ActiveProfiles({"test","production"}) @Transactional
class ProductionSecurityTest {
    static final RSAKey KEY; static final HttpServer JWKS; static final String ISSUER="https://m1.example.test/realms/m3";
    static {
        try {
            KEY=new RSAKeyGenerator(2048).keyID("test-key").generate();
            JWKS=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
            JWKS.createContext("/jwks",exchange->{
                byte[] body=new JWKSet(KEY.toPublicJWK()).toString().getBytes(StandardCharsets.UTF_8);
                exchange.getResponseHeaders().set("Content-Type","application/json");exchange.sendResponseHeaders(200,body.length);exchange.getResponseBody().write(body);exchange.close();
            });JWKS.start();
        } catch(Exception ex) { throw new ExceptionInInitializerError(ex); }
    }
    @DynamicPropertySource static void properties(DynamicPropertyRegistry r) {
        r.add("OIDC_ISSUER",()->ISSUER);r.add("OIDC_JWKS_URI",()->"http://127.0.0.1:"+JWKS.getAddress().getPort()+"/jwks");r.add("OIDC_AUDIENCE",()->"m3-service");
    }
    @AfterAll static void stop() { JWKS.stop(0); }
    @Test void entryPageIsPublicAndM3EntryStartsTheM1Login() throws Exception {
        mvc.perform(get("/")).andExpect(status().isOk())
            .andExpect(content().string(containsString("/oauth2/authorization/keycloak")));
        mvc.perform(get("/ingresar")).andExpect(status().is3xxRedirection()).andExpect(redirectedUrl("/"));
    }
    @Autowired MockMvc mvc;
    @Autowired SpringDataDriverRepository drivers;
    UUID driver; String path;
    @BeforeEach void seed() {
        driver=UUID.randomUUID();path="/api/v1/drivers/"+driver;
        drivers.saveAndFlush(new DriverJpaEntity(driver,"owner","Security test","PENDING",1L,Instant.now(),Instant.now()));
    }
    String token(String sub,String audience,String scope,String role,Instant expires,RSAKey key) throws Exception {
        var claims=new JWTClaimsSet.Builder().issuer(ISSUER).subject(sub).audience(audience).issueTime(Date.from(Instant.now())).expirationTime(Date.from(expires))
            .claim("scope",scope).claim("typ","Bearer").claim("realm_access",Map.of("roles",role.isBlank()?List.of():List.of(role))).build();
        var jwt=new SignedJWT(new JWSHeader.Builder(JWSAlgorithm.RS256).keyID(KEY.getKeyID()).build(),claims);jwt.sign(new RSASSASigner(key));return jwt.serialize();
    }
    String token(String sub,String role) throws Exception { return token(sub,"m3-service","",role,Instant.now().plusSeconds(300),KEY); }
    String tokenWithM1RolesClaim(String sub,String role) throws Exception {
        var claims=new JWTClaimsSet.Builder().issuer(ISSUER).subject(sub).audience("m3-service").issueTime(Date.from(Instant.now()))
            .expirationTime(Date.from(Instant.now().plusSeconds(300))).claim("scope","").claim("typ","Bearer").claim("roles",List.of(role)).build();
        var jwt=new SignedJWT(new JWSHeader.Builder(JWSAlgorithm.RS256).keyID(KEY.getKeyID()).build(),claims);jwt.sign(new RSASSASigner(KEY));return jwt.serialize();
    }
    @Test void requiresValidSignatureAudienceExpiryAndIgnoresDevelopmentHeaders() throws Exception {
        mvc.perform(get(path).header("X-Dev-Subject","owner").header("X-Dev-Roles","ADMIN")).andExpect(status().isUnauthorized()).andExpect(content().contentTypeCompatibleWith("application/problem+json"));
        mvc.perform(get(path).header("Authorization","Bearer "+token("owner","DRIVER"))).andExpect(status().isOk());
        for(String invalid:List.of(token("owner","wrong-audience","","DRIVER",Instant.now().plusSeconds(300),KEY),
                token("owner","m3-service","","DRIVER",Instant.now().minusSeconds(300),KEY),
                token("owner","m3-service","","DRIVER",Instant.now().plusSeconds(300),new RSAKeyGenerator(2048).generate())))
            mvc.perform(get(path).header("Authorization","Bearer "+invalid)).andExpect(status().isUnauthorized());
        mvc.perform(get(path).header("Authorization","Bearer "+token("stranger","DRIVER")).header("X-Dev-Subject","owner").header("X-Dev-Roles","ADMIN")).andExpect(status().isForbidden());
    }
    @Test void tokenWithoutAudienceIsUnauthorizedNotServerError() throws Exception {
        var claims=new JWTClaimsSet.Builder().issuer(ISSUER).subject("owner").issueTime(Date.from(Instant.now()))
            .expirationTime(Date.from(Instant.now().plusSeconds(300))).claim("scope","").claim("typ","Bearer")
            .claim("realm_access",Map.of("roles",List.of("DRIVER"))).build();
        var jwt=new SignedJWT(new JWSHeader.Builder(JWSAlgorithm.RS256).keyID(KEY.getKeyID()).build(),claims);jwt.sign(new RSASSASigner(KEY));
        mvc.perform(get(path).header("Authorization","Bearer "+jwt.serialize()))
            .andExpect(status().isUnauthorized());
    }
    @Test void operatorCanRegisterDriverForAnotherSubjectWhileDriverCannot() throws Exception {
        String targetSub = "nuevo-conductor-" + UUID.randomUUID();
        String payload = "{\"identitySubject\":\"" + targetSub + "\",\"name\":\"Conductor Carga\"}";
        mvc.perform(post("/api/v1/drivers").header("Authorization","Bearer "+token("other-driver","DRIVER"))
                .contentType("application/json").content(payload))
            .andExpect(status().isForbidden());
        mvc.perform(post("/api/v1/drivers").header("Authorization","Bearer "+token("m3-operator","OPERATOR"))
                .contentType("application/json").content(payload))
            .andExpect(status().isCreated());
    }
    @Test void technicalScopesAndHumanRolesAreSeparated() throws Exception {
        String technical=token("m4","m3-service","m3:eligibility:read","",Instant.now().plusSeconds(300),KEY);
        mvc.perform(get("/api/v1/integration/drivers/"+driver+"/eligibility").header("Authorization","Bearer "+technical)).andExpect(status().isOk());
        mvc.perform(get(path).header("Authorization","Bearer "+technical)).andExpect(status().isForbidden());
        mvc.perform(get("/api/v1/integration/drivers/"+driver+"/eligibility").header("Authorization","Bearer "+token("owner","DRIVER"))).andExpect(status().isForbidden());
    }
    @Test void m6TripCompletionRequiresItsDedicatedTechnicalScope() throws Exception {
        String path="/api/v1/integration/m6/trips/completed";
        mvc.perform(post(path).header("Authorization","Bearer "+token("m6","m3-service","","",Instant.now().plusSeconds(300),KEY))
                .contentType("application/json").content("{}"))
            .andExpect(status().isForbidden());
        mvc.perform(post(path).header("Authorization","Bearer "+token("m6","m3-service","m6:trip:completed:write","",Instant.now().plusSeconds(300),KEY))
                .contentType("application/json").content("{}"))
            .andExpect(status().isBadRequest()).andExpect(content().contentTypeCompatibleWith("application/problem+json"));
    }
    @Test void m5OfferNotificationRequiresItsDedicatedTechnicalScope() throws Exception {
        String path="/api/v1/integration/m5/offers";
        mvc.perform(post(path).header("Authorization","Bearer "+token("m5","m3-service","","",Instant.now().plusSeconds(300),KEY))
                .contentType("application/json").content("{}"))
            .andExpect(status().isForbidden());
        mvc.perform(post(path).header("Authorization","Bearer "+token("m5","m3-service","m5:offers:write","",Instant.now().plusSeconds(300),KEY))
                .contentType("application/json").content("{}"))
            .andExpect(status().isBadRequest()).andExpect(content().contentTypeCompatibleWith("application/problem+json"));
    }
    @Test void m4ServiceIdentityReadsContractStateButHumansOnlyTheirOwn() throws Exception {
        String estado="/api/v1/conductores/"+driver+"/estado";
        String m4=token("service-account-grupo-03","m3-service","","ubicacion-be",Instant.now().plusSeconds(300),KEY);
        mvc.perform(get(estado).header("Authorization","Bearer "+m4)).andExpect(status().isOk())
            .andExpect(jsonPath("$.estado").value("DESCONECTADO")).andExpect(jsonPath("$.id_conductor").value(driver.toString()));
        mvc.perform(get("/api/v1/conductores/"+UUID.randomUUID()+"/estado").header("Authorization","Bearer "+m4))
            .andExpect(status().isNotFound()).andExpect(content().contentTypeCompatibleWith("application/problem+json"))
            .andExpect(jsonPath("$.codigo").value("NO_ENCONTRADO"));
        mvc.perform(get(path).header("Authorization","Bearer "+m4)).andExpect(status().isForbidden());
        mvc.perform(get(estado).header("Authorization","Bearer "+token("owner","DRIVER"))).andExpect(status().isOk());
        mvc.perform(get(estado).header("Authorization","Bearer "+token("stranger","DRIVER")))
            .andExpect(status().isForbidden()).andExpect(jsonPath("$.codigo").value("ACCESO_PROHIBIDO"));
        mvc.perform(get(estado).header("Authorization","Bearer "+token("other-module","m3-service","","clientes-be",Instant.now().plusSeconds(300),KEY)))
            .andExpect(status().isForbidden());
    }
    @Test void m5ServiceIdentityOfTheSharedRealmDeliversOffersAndReadsDispatchInfo() throws Exception {
        String m5=token("service-account-grupo-04","m3-service","","solicitud-be",Instant.now().plusSeconds(300),KEY);
        mvc.perform(post("/api/v1/integration/m5/offers").header("Authorization","Bearer "+m5).contentType("application/json").content("{}"))
            .andExpect(status().isBadRequest());
        mvc.perform(post("/api/v1/integration/drivers/dispatch-info").header("Authorization","Bearer "+m5)
                .contentType("application/json").content("{\"conductor_id\":\""+driver+"\"}"))
            .andExpect(status().isOk()).andExpect(jsonPath("$.conductor_id").value(driver.toString()));
        String m4=token("service-account-grupo-03","m3-service","","ubicacion-be",Instant.now().plusSeconds(300),KEY);
        mvc.perform(post("/api/v1/integration/m5/offers").header("Authorization","Bearer "+m4).contentType("application/json").content("{}"))
            .andExpect(status().isForbidden());
    }
    String conductorToken(String sub,String idConductor) throws Exception {
        var claims=new JWTClaimsSet.Builder().issuer(ISSUER).subject(sub).audience("m3-service").issueTime(Date.from(Instant.now()))
            .expirationTime(Date.from(Instant.now().plusSeconds(300))).claim("scope","").claim("typ","Bearer")
            .claim("realm_access",Map.of("roles",List.of("conductor"))).claim("id_conductor",idConductor).build();
        var jwt=new SignedJWT(new JWSHeader.Builder(JWSAlgorithm.RS256).keyID(KEY.getKeyID()).build(),claims);jwt.sign(new RSASSASigner(KEY));return jwt.serialize();
    }
    /** Contrato M3 2.0.0: 401 y 403 llevan el esquema Error {codigo, mensaje}. */
    @Test void unauthenticatedContractCallHasCodigoNoAutenticado() throws Exception {
        mvc.perform(get("/api/v1/conductores/"+driver+"/estado")).andExpect(status().isUnauthorized())
            .andExpect(jsonPath("$.codigo").value("NO_AUTENTICADO")).andExpect(jsonPath("$.mensaje").isString());
    }
    /** Contrato M3 2.0.0: el rol conductor se identifica con el claim id_conductor; otro conductor recibe 403. */
    @Test void driverClaimIdConductorMustMatchThePath() throws Exception {
        String estado="/api/v1/conductores/"+driver+"/estado";
        mvc.perform(get(estado).header("Authorization","Bearer "+conductorToken("cualquier-sub",driver.toString())))
            .andExpect(status().isOk()).andExpect(jsonPath("$.id_conductor").value(driver.toString()));
        mvc.perform(get(estado).header("Authorization","Bearer "+conductorToken("owner",UUID.randomUUID().toString())))
            .andExpect(status().isForbidden()).andExpect(jsonPath("$.codigo").value("ACCESO_PROHIBIDO"));
    }
    /** PATCH /estado: sólo el propio conductor o un operador; una identidad de servicio no. */
    @Test void serviceIdentityCannotPatchState() throws Exception {
        String m4=token("service-account-grupo-03","m3-service","","ubicacion-be",Instant.now().plusSeconds(300),KEY);
        mvc.perform(patch("/api/v1/conductores/"+driver+"/estado").header("Authorization","Bearer "+m4)
                .contentType("application/json").content("{\"estado\":\"CONECTADO\"}"))
            .andExpect(status().isForbidden()).andExpect(jsonPath("$.codigo").value("ACCESO_PROHIBIDO"));
    }
    @Test void otherDriverCannotPatchStateButOwnerCan() throws Exception {
        mvc.perform(patch("/api/v1/conductores/"+driver+"/estado").header("Authorization","Bearer "+token("stranger","DRIVER"))
                .contentType("application/json").content("{\"estado\":\"CONECTADO\"}"))
            .andExpect(status().isForbidden()).andExpect(jsonPath("$.codigo").value("ACCESO_PROHIBIDO"));
        mvc.perform(patch("/api/v1/conductores/"+driver+"/estado").header("Authorization","Bearer "+token("owner","DRIVER"))
                .contentType("application/json").content("{\"estado\":\"CONECTADO\"}"))
            .andExpect(status().isOk()).andExpect(jsonPath("$.estado").value("CONECTADO"));
    }
    /** Ofertas: sólo M5 (servicio) las entrega por lote; un conductor no. Sólo el propio conductor lista sus ofertas. */
    @Test void onlyServiceCanDeliverOffers() throws Exception {
        String conductor=token("owner","DRIVER");
        mvc.perform(post("/api/v1/solicitudes/ofertas/lotes").header("Authorization","Bearer "+conductor).contentType("application/json").content("{}"))
            .andExpect(status().isForbidden()).andExpect(jsonPath("$.codigo").value("ACCESO_PROHIBIDO"));
        String m4=token("service-account-grupo-03","m3-service","","ubicacion-be",Instant.now().plusSeconds(300),KEY);
        mvc.perform(post("/api/v1/solicitudes/ofertas/lotes").header("Authorization","Bearer "+m4).contentType("application/json").content("{}"))
            .andExpect(status().isForbidden());
        String m5=token("service-account-grupo-04","m3-service","","solicitud-be",Instant.now().plusSeconds(300),KEY);
        mvc.perform(post("/api/v1/solicitudes/ofertas/lotes").header("Authorization","Bearer "+m5).contentType("application/json").content("{}"))
            .andExpect(status().isBadRequest());
    }
    @Test void serviceCannotListOffersAndOwnerCan() throws Exception {
        String m5=token("service-account-grupo-04","m3-service","","solicitud-be",Instant.now().plusSeconds(300),KEY);
        mvc.perform(get("/api/v1/conductores/"+driver+"/solicitudes").header("Authorization","Bearer "+m5)).andExpect(status().isForbidden());
        mvc.perform(get("/api/v1/conductores/"+driver+"/solicitudes").header("Authorization","Bearer "+token("owner","DRIVER"))).andExpect(status().isOk());
        mvc.perform(get("/api/v1/conductores/"+driver+"/solicitudes").header("Authorization","Bearer "+token("stranger","DRIVER"))).andExpect(status().isForbidden());
    }
    /** Calificaciones: al conductor las registra M6/M2 (servicio); al cliente la registra el propio conductor u operador. */
    @Test void driverCannotRateHimselfButM6Can() throws Exception {
        String body="{\"id_viaje\":\""+UUID.randomUUID()+"\",\"puntaje\":5}";
        mvc.perform(post("/api/v1/conductores/"+driver+"/calificaciones").header("Authorization","Bearer "+token("owner","DRIVER"))
                .contentType("application/json").content(body))
            .andExpect(status().isForbidden()).andExpect(jsonPath("$.codigo").value("ACCESO_PROHIBIDO"));
        String m6=token("service-account-grupo-05","m3-service","","viajes-be",Instant.now().plusSeconds(300),KEY);
        mvc.perform(post("/api/v1/conductores/"+driver+"/calificaciones").header("Authorization","Bearer "+m6)
                .contentType("application/json").content(body))
            .andExpect(status().isCreated());
        mvc.perform(post("/api/v1/conductores/"+UUID.randomUUID()+"/calificaciones").header("Authorization","Bearer "+m6)
                .contentType("application/json").content(body))
            .andExpect(status().isNotFound()).andExpect(jsonPath("$.codigo").value("NO_ENCONTRADO"));
        String clientRating="{\"id_viaje\":\""+UUID.randomUUID()+"\",\"id_cliente\":\""+UUID.randomUUID()+"\",\"puntaje_cli\":5}";
        mvc.perform(post("/api/v1/conductores/"+driver+"/calificaciones-cliente").header("Authorization","Bearer "+m6)
                .contentType("application/json").content(clientRating))
            .andExpect(status().isForbidden());
        mvc.perform(post("/api/v1/conductores/"+driver+"/calificaciones-cliente").header("Authorization","Bearer "+token("stranger","DRIVER"))
                .contentType("application/json").content(clientRating))
            .andExpect(status().isForbidden());
        mvc.perform(post("/api/v1/conductores/"+driver+"/calificaciones-cliente").header("Authorization","Bearer "+token("owner","DRIVER"))
                .contentType("application/json").content(clientRating))
            .andExpect(status().isCreated());
    }
    /** Contrato 3.0.1 · Habilitación sólo para operador; vehículos y tipos-servicio para servicio o propio conductor. */
    @Test void onboardingAndQualificationSecurity301(@Autowired ar.edu.utn.frre.m3.adapter.persistence.repository.SpringDataVehicleRepository vehicles) throws Exception {
        UUID car=UUID.randomUUID();
        vehicles.saveAndFlush(new ar.edu.utn.frre.m3.adapter.persistence.entity.VehicleJpaEntity(car,driver,"AUTO","AUTO","AR","SEC301","Fiat","Uno",2020,"PENDING",1L,Instant.now(),Instant.now()));
        String m4=token("service-account-grupo-03","m3-service","","ubicacion-be",Instant.now().plusSeconds(300),KEY);
        String action="{\"accion\":\"OBSERVAR\",\"motivo\":\"Falta revisar\"}";
        mvc.perform(post("/api/v1/conductores/"+driver+"/habilitacion").header("Authorization","Bearer "+token("owner","DRIVER"))
                .contentType("application/json").content(action)).andExpect(status().isForbidden());
        mvc.perform(post("/api/v1/conductores/"+driver+"/habilitacion").header("Authorization","Bearer "+m4)
                .contentType("application/json").content(action)).andExpect(status().isForbidden());
        mvc.perform(post("/api/v1/conductores/"+driver+"/vehiculos/"+car+"/habilitacion").header("Authorization","Bearer "+token("owner","DRIVER"))
                .contentType("application/json").content(action)).andExpect(status().isForbidden());
        mvc.perform(post("/api/v1/conductores/"+driver+"/vehiculos/"+car+"/habilitacion").header("Authorization","Bearer "+token("op-1","OPERATOR"))
                .contentType("application/json").content(action)).andExpect(status().isOk());
        mvc.perform(get("/api/v1/conductores/"+driver+"/vehiculos").header("Authorization","Bearer "+m4)).andExpect(status().isOk());
        mvc.perform(get("/api/v1/conductores/"+driver+"/vehiculos/"+car+"/tipos-servicio").header("Authorization","Bearer "+m4)).andExpect(status().isOk());
        mvc.perform(get("/api/v1/conductores/"+driver+"/vehiculos/"+car+"/tipos-servicio").header("Authorization","Bearer "+token("stranger","DRIVER"))).andExpect(status().isForbidden());
        mvc.perform(post("/api/v1/conductores").header("Authorization","Bearer "+m4).contentType("application/json").content("{}")).andExpect(status().isForbidden());
    }
    /** GET /conductores: operador o servicio; un conductor no puede listar a todos. */
    @Test void driverCannotListAllDriversButServiceCan() throws Exception {
        mvc.perform(get("/api/v1/conductores").header("Authorization","Bearer "+token("owner","DRIVER")))
            .andExpect(status().isForbidden()).andExpect(jsonPath("$.codigo").value("ACCESO_PROHIBIDO"));
        String m4=token("service-account-grupo-03","m3-service","","ubicacion-be",Instant.now().plusSeconds(300),KEY);
        mvc.perform(get("/api/v1/conductores").header("Authorization","Bearer "+m4)).andExpect(status().isOk());
        mvc.perform(get("/api/v1/conductores/"+driver).header("Authorization","Bearer "+m4)).andExpect(status().isOk());
        mvc.perform(get("/api/v1/conductores/"+driver).header("Authorization","Bearer "+token("owner","DRIVER"))).andExpect(status().isOk());
        mvc.perform(get("/api/v1/conductores/"+driver).header("Authorization","Bearer "+token("stranger","DRIVER"))).andExpect(status().isForbidden());
    }
    /** Hallazgo M3 del informe: la seguridad de /ubicacion y /vehiculos/{id} con token de servicio no tenía prueba. */
    @Test void serviceCanReadLocationAndVehicle(@Autowired ar.edu.utn.frre.m3.adapter.persistence.repository.SpringDataVehicleRepository vehicles) throws Exception {
        UUID car=UUID.randomUUID();
        vehicles.saveAndFlush(new ar.edu.utn.frre.m3.adapter.persistence.entity.VehicleJpaEntity(car,driver,"AUTO","AUTO","AR","SEC123","Fiat","Uno",2020,"APPROVED",1L,Instant.now(),Instant.now()));
        String m4=token("service-account-grupo-03","m3-service","","ubicacion-be",Instant.now().plusSeconds(300),KEY);
        mvc.perform(get("/api/v1/conductores/"+driver+"/ubicacion").header("Authorization","Bearer "+m4)).andExpect(status().isOk());
        mvc.perform(get("/api/v1/conductores/"+driver+"/vehiculos/"+car).header("Authorization","Bearer "+m4)).andExpect(status().isOk())
            .andExpect(jsonPath("$.patente").value("SEC123"));
        mvc.perform(get("/api/v1/conductores/"+driver+"/ubicacion").header("Authorization","Bearer "+token("stranger","DRIVER"))).andExpect(status().isForbidden());
    }
    @Test void acceptsM1TopLevelRolesClaim() throws Exception {
        mvc.perform(get(path).header("Authorization","Bearer "+tokenWithM1RolesClaim("owner","DRIVER"))).andExpect(status().isOk());
    }
    @Test void webRequiresLoginUsesPkceAndRejectsMutationsWithoutCsrf() throws Exception {
        mvc.perform(get("/ui/profile").header("X-Dev-Subject","owner")).andExpect(status().is3xxRedirection());
        mvc.perform(get("/oauth2/authorization/keycloak")).andExpect(status().is3xxRedirection())
            .andExpect(header().string("Location",containsString("code_challenge="))).andExpect(header().string("Location",containsString("code_challenge_method=S256")));
        mvc.perform(post("/ui/register").param("name","Intruso")).andExpect(status().isForbidden());
        mvc.perform(get("/css/workspace.css")).andExpect(status().isOk());
    }
}
