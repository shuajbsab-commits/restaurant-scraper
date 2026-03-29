# Playwright official image — has Chromium pre-installed
FROM mcr.microsoft.com/playwright:v1.50.0-jammy

WORKDIR /app

COPY package*.json ./
RUN npm install

# Install Playwright browsers inside container
RUN npx playwright install chromium

COPY src/ ./src/

EXPOSE 3001

CMD ["node", "src/index.js"]
