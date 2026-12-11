FROM node:22-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY server.js ./
COPY public ./public
ARG COMMIT_SHA=unknown
ENV COMMIT_SHA=$COMMIT_SHA NODE_ENV=production
USER node
CMD ["node", "server.js"]
