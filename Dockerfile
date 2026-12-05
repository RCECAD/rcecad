FROM node:24-alpine AS build
WORKDIR /app
RUN npm install -g bun@1.2.17
COPY package.json ./
# bun.lock is gitignored, so CI resolves from package.json ranges; --ignore-scripts skips the husky hook (no .git here).
RUN bun install --ignore-scripts
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN bun run build

FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
COPY --from=build /app/public ./public
USER node
EXPOSE 3000
CMD ["node", "server.js"]
