FROM node:20-alpine
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev
COPY index.html manifest.json ./
COPY css ./css
COPY js ./js
COPY server ./server
EXPOSE 8088
ENV PORT=8088
CMD ["node", "server/server.js"]
