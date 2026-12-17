FROM node:26-alpine AS builder

WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY . .
# Generates Prisma Client into src/generated/prisma (via prebuild) and compiles NestJS into dist/
RUN npm run build

FROM builder AS migrator

ENV NODE_ENV=production

# One-shot migration runner using local Prisma CLI and prisma7.config.ts.
# Never resets the database; applies only pending migrations safely.
CMD ["./node_modules/.bin/prisma", "migrate", "deploy"]

FROM node:26-alpine AS production

WORKDIR /app

ENV NODE_ENV=production

COPY package*.json ./
RUN npm ci --omit=dev --omit=optional && npm cache clean --force

COPY --from=builder /app/dist ./dist

EXPOSE 3000

CMD ["node", "dist/main.js"]
