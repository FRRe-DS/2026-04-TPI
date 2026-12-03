import http from 'node:http';

const PORT = Number(process.env.PORT ?? 8080);

const TIPOS_POR_CONDUCTOR = {
    '1': 'AUTO',
    '2': 'MOTO',
    '3': 'AUTO'
};

const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);

    if (req.method === 'GET' && url.pathname === '/health') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'OK' }));
        return;
    }

    const match = url.pathname.match(/^\/conductores\/([^/]+)$/);
    if (req.method === 'GET' && match) {
        const id = decodeURIComponent(match[1]);
        const tipo = TIPOS_POR_CONDUCTOR[id] ?? 'AUTO';
        const vehiculoId = `veh-${id}`;

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
            JSON.stringify({
                id,
                habilitacion: 'APROBADA',
                id_vehiculo_activo: vehiculoId,
                vehiculos: [
                    {
                        id: vehiculoId,
                        tipo,
                        habilitacion: 'APROBADA'
                    }
                ]
            })
        );
        return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ detail: 'No encontrado' }));
});

server.listen(PORT, '0.0.0.0', () => {
    console.log(`[m3-simulador] escuchando en puerto ${PORT}`);
});