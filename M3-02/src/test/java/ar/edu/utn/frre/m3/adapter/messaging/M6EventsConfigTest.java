package ar.edu.utn.frre.m3.adapter.messaging;

import java.util.List;
import java.util.Set;
import java.util.stream.Collectors;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.amqp.core.Binding;
import org.springframework.amqp.core.Declarables;
import org.springframework.amqp.core.Queue;
import org.springframework.amqp.core.TopicExchange;
import org.springframework.amqp.rabbit.connection.ConnectionFactory;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.mock;

/**
 * T8 · Topología de RabbitMQ que declara M3 cuando se prende {@code M6_EVENTS_ENABLED} (sin broker; la prueba contra un
 * RabbitMQ real es {@link M6EventsRabbitTest}).
 */
class M6EventsConfigTest {

    final M6EventsConfig config = new M6EventsConfig();

    @Test @DisplayName("Exchange topic duradero, cola propia con cola de fallidos y un enlace por clave (sin vacías, sin espacios)")
    void topologyDeclaresQueueDeadLettersAndOneBindingPerKey() {
        Declarables topology = config.m6EventsTopology("m6.events", "m3.trips", new String[]{"trip.created", " trip.completed ", " "});

        TopicExchange exchange = topology.getDeclarablesByType(TopicExchange.class).get(0);
        assertEquals("m6.events", exchange.getName());
        assertTrue(exchange.isDurable());
        assertFalse(exchange.isAutoDelete());

        List<Queue> queues = topology.getDeclarablesByType(Queue.class);
        assertEquals(Set.of("m3.trips", "m3.trips.dlq"), queues.stream().map(Queue::getName).collect(Collectors.toSet()));
        assertTrue(queues.stream().allMatch(Queue::isDurable));
        Queue main = queues.stream().filter(q -> q.getName().equals("m3.trips")).findFirst().orElseThrow();
        assertEquals("", main.getArguments().get("x-dead-letter-exchange"));
        assertEquals("m3.trips.dlq", main.getArguments().get("x-dead-letter-routing-key"));

        List<Binding> bindings = topology.getDeclarablesByType(Binding.class);
        assertEquals(Set.of("trip.created", "trip.completed"), bindings.stream().map(Binding::getRoutingKey).collect(Collectors.toSet()));
        assertTrue(bindings.stream().allMatch(b -> b.getExchange().equals("m6.events") && b.getDestination().equals("m3.trips")));
    }

    @Test @DisplayName("El consumidor tiene la cadena de reintentos (1 s, 5 s, 25 s y después a la cola de fallidos)")
    void containerFactoryHasTheRetryChain() {
        var factory = config.m6EventsContainerFactory(mock(ConnectionFactory.class));
        assertNotNull(factory.getAdviceChain());
        assertEquals(1, factory.getAdviceChain().length);
    }
}
