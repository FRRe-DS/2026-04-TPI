import { defineConfig } from 'vitest/config';
import { loadEnv } from 'vite';
import { fileURLToPath } from 'node:url';

// Raíz del repo: así Vitest funciona igual aunque se lo invoque desde src/ u otra carpeta.
const raiz = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig(({ mode }) => {
    // Lee .env, .env.local y .env.test de la raíz. Solo las variables ORS_*:
    // no queremos que JWT_*, REDIS_URL, etc. del .env cambien el comportamiento de los tests unitarios.
    // Si ORS_API_KEY ya está definida en la terminal o en CI, esa tiene prioridad sobre el archivo.
    const envOrs = loadEnv(mode, raiz, 'ORS_');

    return {
        root: raiz,
        test: {
            projects: [
                {
                    extends: true,
                    test: {
                        name: 'unitarias',
                        include: ['tests/**/*.test.ts'],
                        exclude: ['tests/**/*-externo.test.ts', 'tests/**/*-redis.test.ts']
                    }
                },
                {
                    extends: true,
                    test: {
                        name: 'externas',
                        include: ['tests/**/*-externo.test.ts'],
                        env: envOrs,
                        // Red real: más margen que ORS_TIMEOUT_MS (4 s) y un reintento por cortes momentáneos
                        testTimeout: 15000,
                        retry: 1
                    }
                },
                {
                    extends: true,
                    test: {
                        name: 'redis',
                        include: ['tests/**/*-redis.test.ts'],
                        // Pruebas contra Redis real en Docker (incluye esperas cortas de TTL)
                        testTimeout: 15000
                    }
                }
            ]
        }
    };
});