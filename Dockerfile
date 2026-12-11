FROM node:24-bookworm-slim

WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

COPY backend/ ./backend/
COPY frontend/ ./frontend/
COPY docs/study/chartreview-first-visit.html ./docs/study/
COPY database/queries/002_evaluate_forecast_predictions.sql ./database/queries/

RUN mkdir -p /app/ml/.data && chown node:node /app/ml/.data
RUN install -d -m 1777 /app/.news-data

USER node
EXPOSE 8765
CMD ["node", "backend/server.js"]
