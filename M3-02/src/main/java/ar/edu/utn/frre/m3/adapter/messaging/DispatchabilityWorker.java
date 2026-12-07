package ar.edu.utn.frre.m3.adapter.messaging;

import ar.edu.utn.frre.m3.application.usecase.DispatchabilityMonitorService;
import ar.edu.utn.frre.m3.application.usecase.DocumentExpiryService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * Corre cada {@code m3.dispatchability.check-ms} (15 minutos por defecto): primero el control de vencimientos de
 * documentos (habilitación → OBSERVADA) y después el control de aptitud (DISPONIBLE → CONECTADO).
 */
@Component
@ConditionalOnProperty(name = "m3.dispatchability.enabled", havingValue = "true", matchIfMissing = true)
public class DispatchabilityWorker {

    private static final Logger log = LoggerFactory.getLogger(DispatchabilityWorker.class);
    private final DispatchabilityMonitorService monitor;
    private final DocumentExpiryService expiry;

    public DispatchabilityWorker(DispatchabilityMonitorService monitor, DocumentExpiryService expiry) {
        this.monitor = monitor;
        this.expiry = expiry;
    }

    @Scheduled(fixedDelayString = "${m3.dispatchability.check-ms:900000}", initialDelayString = "${m3.dispatchability.check-ms:900000}")
    public void run() {
        var lapsed = expiry.observeLapsed();
        if (lapsed.observed() > 0) log.info("[VENCIMIENTOS] {} habilitación(es) pasaron a OBSERVADA por documentos vencidos", lapsed.observed());
        if (lapsed.failed() > 0) log.warn("[VENCIMIENTOS] {} habilitación(es) no se pudieron observar; se reintenta en la próxima pasada", lapsed.failed());
        int changed = monitor.downgradeUndispatchable();
        if (changed > 0) log.info("[APTITUD] {} conductor(es) pasaron a CONECTADO por perder la habilitación", changed);
    }
}
