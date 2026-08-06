## Build stage: compile the React/Vite application
FROM node:18-alpine AS build
WORKDIR /app

# Copy only the package files and HTML entry first to install dependencies
COPY package.json index.html ./
COPY vite.config.ts ./
COPY tsconfig.json ./

# Install dependencies
RUN npm install

# Copy the rest of the client source code
COPY src ./src

# Build the production-optimized frontend
RUN npm run build

## Production stage: serve the built assets via Nginx
FROM nginx:alpine

# Copy the compiled frontend from the build stage to Nginx's default html directory
COPY --from=build /app/dist /usr/share/nginx/html

# Copy our custom Nginx configuration which proxies API requests to the backend
COPY nginx.conf /etc/nginx/conf.d/default.conf

# Expose port 80 for HTTP
EXPOSE 80

# Start Nginx in the foreground
CMD ["nginx", "-g", "daemon off;"]