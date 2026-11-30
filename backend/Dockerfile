FROM node:20-alpine

WORKDIR /app

COPY package.json ./
RUN npm install --omit=dev

COPY . .

EXPOSE 3000

ENV SINGLE_PORT=true

CMD ["node", "src/index.js"]
