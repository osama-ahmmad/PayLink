FROM node:26-alpine

WORKDIR /app

ENV NODE_ENV=production

# Copy dependency files
COPY package*.json ./

# Install production dependencies
RUN npm ci --omit=dev && npm cache clean --force

# Copy application files
COPY index.js ./
COPY babel.config.json ./
COPY src ./src

# Application port
EXPOSE 3000

# Start application
CMD ["node", "index.js"]
