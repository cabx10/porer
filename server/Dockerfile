FROM node:20-alpine
RUN apk add --no-cache openssl
WORKDIR /app

COPY package*.json ./
RUN npm install

COPY prisma ./prisma
RUN npx prisma generate

COPY . .

EXPOSE 4000
CMD ["sh", "-c", "[ -f src/adminEmails.ts ] || cp src/adminEmails.ts.example src/adminEmails.ts; npx prisma generate && npx prisma migrate deploy && npm run dev"]
