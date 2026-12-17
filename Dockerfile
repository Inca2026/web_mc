FROM node:22-slim

WORKDIR /repo

# Install lightweight upload/server tools in root
RUN npm init -y && npm install express multer adm-zip

# Copy the webcraft26 folder and install its dependencies
COPY webcraft26/ ./webcraft26/
RUN cd webcraft26 && npm install

# Copy the root server script
COPY server.js ./server.js

EXPOSE 8080
CMD ["node", "server.js"]
