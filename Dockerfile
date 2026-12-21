FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y sqlite3 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev && chown node /app
COPY *.js migration.sql ./
COPY public public
USER node
EXPOSE 3000
CMD ["npm","start"]
