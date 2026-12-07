package ar.edu.utn.frre.m3.adapter.messaging;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.amqp.rabbit.listener.RabbitListenerEndpointRegistry;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.actuate.health.HealthContributorRegistry;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.ApplicationContext;
import org.springframework.test.context.ActiveProfiles;
import static org.junit.jupiter.api.Assertions.*;

/**
 * T8 · Eventos de M6 por RabbitMQ, con el interruptor apagado ({@code M6_EVENTS_ENABLED=false}, el valor por defecto).
 *
 * <p>Sin broker, M3 tiene que arrancar igual que antes: sin consumidor de la cola {@code m3.trips} y sin que el chequeo
 * de salud mire RabbitMQ. Si no, Azure marcaría a M3 como caído mientras M6 y DevOps no den el broker.
 */
@SpringBootTest
@ActiveProfiles("test")
class M6EventsDisabledTest {

    @Autowired ApplicationContext context;
    @Autowired RabbitListenerEndpointRegistry listeners;
    @Autowired HealthContributorRegistry health;

    @Test @DisplayName("Apagado: no se crea el consumidor de eventos de M6 ni ningún contenedor de RabbitMQ")
    void noListenerWhenDisabled() {
        assertFalse(context.containsBean("m6TripEventsListener"));
        assertTrue(listeners.getListenerContainers().isEmpty());
    }

    @Test @DisplayName("Apagado: el chequeo de salud no incluye RabbitMQ")
    void healthIgnoresRabbitWhenDisabled() {
        assertNull(health.getContributor("rabbit"));
    }
}
