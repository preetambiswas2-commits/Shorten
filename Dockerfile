FROM node:24-slim

WORKDIR /app

COPY package.json server.js ./
COPY lib ./lib
COPY public ./public

RUN mkdir -p /data && chown -R node:node /app /data

ENV NODE_ENV=production \
    PORT=3000 \
    DB_PATH=/data/links.db

USER node
VOLUME ["/data"]
EXPOSE 3000

CMD ["node", "server.js"]
