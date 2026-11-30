FROM node:22-slim

ENV NODE_ENV=production \
    FRONT_PORT=3005
WORKDIR /app

COPY front/package.json front/package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

COPY --chown=node:node front/servidor.js ./servidor.js
COPY --chown=node:node front/css ./css
COPY --chown=node:node front/js ./js
COPY --chown=node:node front/*.html ./

USER node
EXPOSE 3005
CMD ["node", "servidor.js"]
