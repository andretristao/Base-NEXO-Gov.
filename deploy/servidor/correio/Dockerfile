# Relé de e-mail: recebe JSON do sistema pela rede interna e envia por SMTP (Oracle Email Delivery ou outro).
FROM node:22-bookworm-slim
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY servidor.mjs ./
USER node
CMD ["node", "servidor.mjs"]
