package ar.edu.utn.frre.m3.config;

import ar.edu.utn.frre.m3.application.port.AuditLogRepository;
import ar.edu.utn.frre.m3.application.port.DocumentRepository;
import ar.edu.utn.frre.m3.application.port.DriverRepository;
import ar.edu.utn.frre.m3.application.port.QualificationRepository;
import ar.edu.utn.frre.m3.application.port.UnitOfWork;
import ar.edu.utn.frre.m3.application.port.VehicleRepository;
import ar.edu.utn.frre.m3.application.usecase.DispatchabilityMonitorService;
import ar.edu.utn.frre.m3.application.usecase.DocumentExpiryService;
import java.time.Clock;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/** Control de vencimientos de documentos (RF-3.3): lo corre el {@code DispatchabilityWorker} cada 15 minutos. */
@Configuration
public class DocumentExpiryConfig {

    @Bean
    public DocumentExpiryService documentExpiryService(DriverRepository drivers, VehicleRepository vehicles,
            DocumentRepository documents, QualificationRepository history, AuditLogRepository audit, UnitOfWork transactions,
            DispatchabilityMonitorService dispatchability, Clock clock) {
        return new DocumentExpiryService(drivers, vehicles, documents, history, audit, transactions, dispatchability, clock);
    }
}
