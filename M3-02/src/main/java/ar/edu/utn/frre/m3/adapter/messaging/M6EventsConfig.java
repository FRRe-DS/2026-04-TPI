package ar.edu.utn.frre.m3.adapter.messaging;

import ar.edu.utn.frre.m3.application.viaje.TripEventService;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.springframework.amqp.AmqpRejectAndDontRequeueException;
import org.springframework.amqp.core.BindingBuilder;
import org.springframework.amqp.core.Declarable;
import org.springframework.amqp.core.Declarables;
import org.springframework.amqp.core.Queue;
import org.springframework.amqp.core.QueueBuilder;
import org.springframework.amqp.core.TopicExchange;
import org.springframework.amqp.rabbit.config.RetryInterceptorBuilder;
import org.springframework.amqp.rabbit.config.SimpleRabbitListenerContainerFactory;
import org.springframework.amqp.rabbit.connection.ConnectionFactory;
import org.springframework.amqp.rabbit.retry.RejectAndDontRequeueRecoverer;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.retry.backoff.ExponentialBackOffPolicy;
import org.springframework.retry.policy.SimpleRetryPolicy;

/**
 * T8 · RabbitMQ para los eventos de viaje de M6. Existe sólo con {@code M6_EVENTS_ENABLED=true}: apagado, M3 no declara
 * colas, no crea el consumidor y no abre ninguna conexión.
 *
 * <p>Declara el exchange topic de M6 (por defecto {@code m6.events}, el del contrato M6 3.0.0; declararlo igual que M6 no
 * cambia nada si ya existe), la cola propia {@code m3.trips} enlazada a cada clave configurada, y la cola de fallidos
 * {@code m3.trips.dlq}. Un error temporal (por ejemplo la base) se reintenta con esperas de 1 s, 5 s y 25 s; después, o
 * si el mensaje no se puede leer, va a la cola de fallidos. Para reprocesarla: consola de RabbitMQ, cola
 * {@code m3.trips.dlq}, "Move messages" a {@code m3.trips} (es seguro: M3 sólo libera el viaje actual).
 */
@Configuration(proxyBeanMethods = false)
@ConditionalOnProperty(name = "m3.integration.m6-events-enabled", havingValue = "true")
public class M6EventsConfig {

    @Bean
    public Declarables m6EventsTopology(@Value("${m3.integration.m6-events.exchange:m6.events}") String exchangeName,
            @Value("${m3.integration.m6-events.queue:m3.trips}") String queueName,
            @Value("${m3.integration.m6-events.routing-keys:trip.created,trip.completed,trip.cancelled}") String[] routingKeys) {
        TopicExchange exchange = new TopicExchange(exchangeName, true, false);
        Queue queue = QueueBuilder.durable(queueName).deadLetterExchange("").deadLetterRoutingKey(queueName + ".dlq").build();
        Queue deadLetters = QueueBuilder.durable(queueName + ".dlq").build();
        List<Declarable> topology = new ArrayList<>(List.of(exchange, queue, deadLetters));
        for (String key : routingKeys) {
            if (!key.isBlank()) topology.add(BindingBuilder.bind(queue).to(exchange).with(key.trim()));
        }
        return new Declarables(topology);
    }

    @Bean
    public SimpleRabbitListenerContainerFactory m6EventsContainerFactory(ConnectionFactory connections) {
        SimpleRabbitListenerContainerFactory factory = new SimpleRabbitListenerContainerFactory();
        factory.setConnectionFactory(connections);
        factory.setDefaultRequeueRejected(false);
        ExponentialBackOffPolicy waits = new ExponentialBackOffPolicy();
        waits.setInitialInterval(1_000);
        waits.setMultiplier(5);
        waits.setMaxInterval(30_000);
        // 4 intentos en total; un mensaje ilegible (AmqpRejectAndDontRequeueException) no se reintenta.
        SimpleRetryPolicy attempts = new SimpleRetryPolicy(4, Map.of(AmqpRejectAndDontRequeueException.class, false), true, true);
        factory.setAdviceChain(RetryInterceptorBuilder.stateless()
                .retryPolicy(attempts)
                .backOffPolicy(waits)
                .recoverer(new RejectAndDontRequeueRecoverer())
                .build());
        return factory;
    }

    @Bean
    public M6TripEventsListener m6TripEventsListener(TripEventService events, ObjectMapper json) {
        return new M6TripEventsListener(events, json);
    }
}
