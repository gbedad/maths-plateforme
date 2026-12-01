FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
# Seule dépendance du serveur : qrcode (cartes élèves). node:sqlite est intégré ; wrangler et xlsx ne servent qu'en développement.
COPY src ./src
COPY public ./public
COPY migrations ./migrations
USER node
ENV DATA_DIR=/data PORT=3000
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:3000/healthz || exit 1
CMD ["node", "--disable-warning=ExperimentalWarning", "src/node/server.js"]
