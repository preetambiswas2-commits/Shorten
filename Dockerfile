FROM node:24-slim

WORKDIR /app

COPY package.json server.js ./
COPY lib ./lib
COPY public ./public

ENV NODE_ENV=production \
    PORT=3000 \
    DB_PATH=/data/links.db

VOLUME ["/data"]
EXPOSE 3000

CMD ["node", "server.js"]
