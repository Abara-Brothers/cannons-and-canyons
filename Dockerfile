FROM node:22-alpine
WORKDIR /app

# Install deps first for better layer caching
COPY package*.json ./
RUN npm install --omit=dev

COPY . .

ENV NODE_ENV=production
# Hosts inject PORT; server.js reads process.env.PORT (defaults to 3000)
EXPOSE 3000
# The heap is pinned at 256 MB, as render.yaml's startCommand pins it (ruling
# C10-N40): test/wb_load.mjs fails if the two disagree.
CMD ["node", "--max-old-space-size=256", "server.js"]
