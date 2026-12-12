FROM node:26-alpine

WORKDIR /app

COPY shared ./shared
COPY topupnet ./topupnet

ENV PORT=4003
EXPOSE 4003

CMD ["node", "topupnet/server.mjs"]
