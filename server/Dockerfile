# Use an official Node.js runtime as a parent image
FROM node:18-alpine

# Create and set the working directory inside the container
WORKDIR /app

# Copy the server's package configuration (if any) and install dependencies
# The server currently has no production dependencies, but this
# ensures that future additions are installed automatically.
COPY package.json ./
RUN npm install --production || true

# Copy the remainder of the server source code into the container
COPY . ./

# Expose the port that the backend listens on
EXPOSE 3000

# Start the backend server
CMD ["node", "server.js"]