FROM node:26-alpine

WORKDIR /app

COPY shared ./shared
COPY electroco ./electroco

ENV PORT=4001
EXPOSE 4001

CMD ["node", "electroco/server.mjs"]
