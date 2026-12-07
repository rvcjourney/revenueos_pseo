# PSEO Agent backend (Express API + background jobs).
#
# Includes Chromium for Playwright, which captures client sites' design
# (siteShell.js), takes website snapshots and runs live-page checks.
FROM node:22-bookworm-slim

ENV NODE_ENV=production \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright

WORKDIR /app

# Dependencies first, so code changes don't reinstall them.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev \
 && npx playwright install --with-deps chromium \
 && chown -R node:node /ms-playwright \
 && rm -rf /root/.npm /var/lib/apt/lists/*

COPY --chown=node:node . .

# Run as the unprivileged "node" user. Playwright launches Chromium with
# --no-sandbox by default, which is what containers need.
USER node

EXPOSE 3001
CMD ["node", "index.js"]
