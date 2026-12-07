package ar.edu.utn.frre.m3.adapter.web;

import ar.edu.utn.frre.m3.adapter.persistence.entity.DriverJpaEntity;
import ar.edu.utn.frre.m3.adapter.persistence.repository.SpringDataDriverRepository;
import java.time.Instant;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.annotation.Transactional;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.not;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles({"test", "defensa"})
@Transactional
class DemoRatingsWebTest {
    @Autowired MockMvc mvc;
    @Autowired SpringDataDriverRepository drivers;
    UUID driverId;
    String subject;

    @BeforeEach void seed() {
        driverId = UUID.randomUUID();
        subject = "rating-demo-" + driverId;
        drivers.saveAndFlush(new DriverJpaEntity(driverId, subject, "Conductor de prueba", "APPROVED", 1L, Instant.now(), Instant.now()));
    }

    @Test void completedClientTripCanBeRatedOnceForTheLoggedInDriver() throws Exception {
        String trip = "demo-completado-1-" + driverId;
        mvc.perform(get("/ui/customer-ratings").with(user(subject).roles("DRIVER")))
                .andExpect(status().isOk()).andExpect(content().string(containsString(trip)));
        mvc.perform(post("/ui/customer-ratings").with(user(subject).roles("DRIVER")).with(csrf())
                .param("tripId", trip).param("score", "5").param("comment", "Buen viaje").param("idempotencyKey", UUID.randomUUID().toString()))
                .andExpect(status().is3xxRedirection()).andExpect(flash().attribute("success", "Valoración registrada."));
        mvc.perform(post("/ui/customer-ratings").with(user(subject).roles("DRIVER")).with(csrf())
                .param("tripId", trip).param("score", "5").param("comment", "Buen viaje").param("idempotencyKey", UUID.randomUUID().toString()))
                .andExpect(status().is3xxRedirection()).andExpect(flash().attributeExists("error"));
        mvc.perform(post("/ui/customer-ratings").with(user(subject).roles("DRIVER")).with(csrf())
                .param("tripId", "demo-pendiente-1-" + driverId).param("score", "5").param("idempotencyKey", UUID.randomUUID().toString()))
                .andExpect(status().is3xxRedirection()).andExpect(flash().attributeExists("error"));
    }

    @Test void screenDoesNotOfferTheRemovedDriverRatingSimulation() throws Exception {
        mvc.perform(get("/ui/customer-ratings").with(user(subject).roles("DRIVER")))
                .andExpect(status().isOk())
                .andExpect(content().string(containsString("Valorar un cliente")))
                .andExpect(content().string(not(containsString("Simular valoración recibida por el conductor"))));
        mvc.perform(post("/ui/customer-ratings/demo-conductor").with(user(subject).roles("DRIVER")).with(csrf())
                .param("trip", "1").param("score", "4"))
                .andExpect(status().isNotFound());
    }
}
