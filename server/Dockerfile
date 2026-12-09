FROM node:22-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY index.js ./
ENV PORT=9000
EXPOSE 9000
USER node
CMD ["node", "index.js"]
