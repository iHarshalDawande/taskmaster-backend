FROM node:20-alpine AS runtime

WORKDIR /app

# Create non-root user for container hardening
RUN addgroup -S taskmaster && adduser -S taskmaster -G taskmaster

COPY package.json tsconfig.json openapi.json ./
COPY prisma ./prisma
COPY src ./src

RUN chown -R taskmaster:taskmaster /app
USER taskmaster

ENV NODE_ENV=production
ENV PORT=3000
ENV DATA_STORE=memory

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1

CMD ["node", "src/server.js"]
