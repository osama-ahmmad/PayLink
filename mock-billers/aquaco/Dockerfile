FROM node:26-alpine

WORKDIR /app

COPY shared ./shared
COPY aquaco ./aquaco

ENV PORT=4002
EXPOSE 4002

CMD ["node", "aquaco/server.mjs"]
