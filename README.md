D&D Homebrew VTT

A modern, self-hosted Virtual Tabletop (VTT) built for Dungeons &
Dragons 5e (2024) and other tabletop RPGs.

Designed to be lightweight, fast and easy to self-host, this project
gives Dungeon Masters complete control over their games without relying
on third-party hosted services.

------------------------------------------------------------------------

Features

Current Features

-   Self-hosted VTT
-   Upload and manage battle maps
-   Token management
-   Initiative tracker
-   Fog of War
-   Distance measuring
-   Zoom and map navigation
-   Player and Dungeon Master roles
-   Real-time multiplayer
-   Cloudflare Tunnel support
-   Cloudflare R2 asset storage
-   Mobile friendly
-   Docker support
-   Secure HTTPS through Cloudflare
-   Modern React frontend
-   Node.js backend
-   Import Character sheets (WOTC 5e 2024 PDF only)
-   Spell templates
-   Dice rolling
-   World maps
-   Campaign management

Planned Features

-   Dynamic lighting
-   Animated effects
-   Audio support
-   Journals (More than just notes as that's a current feature)
-   Plugins
-   API support

Technology Stack

Frontend - React - TypeScript - PixiJS

Backend - Node.js - Express

Infrastructure - Docker - Docker Compose - Cloudflare Tunnel -
Cloudflare R2

Requirements

Minimum

-   Docker Desktop
-   Docker Compose
-   Node.js (if developing)
-   Git

Optional but Recommended

-   Cloudflare account
-   Registered domain
-   Cloudflare R2 Bucket

Without a domain and R2 bucket the application can still run locally,
however cloud access, secure remote hosting and cloud asset storage will
be unavailable.

Installation

1. Clone the Repository

    git clone https://github.com/Maxingitout/NicksVTT.git
    cd NicksVTT

  a.This folder can be renamed after download

2. Install Docker

    docker --version
    docker compose version

3. Create your Environment File

Rename:

    .env.example

to

    .env

Then edit the values.

Example:

    PORT=3000
    DATABASE_URL=
    JWT_SECRET=
    R2_ACCOUNT_ID=
    R2_ACCESS_KEY_ID=
    R2_SECRET_ACCESS_KEY=
    R2_BUCKET=
    R2_PUBLIC_URL=
    CLOUDFLARE_ZONE=

Never commit your completed .env file.

4. Configure Cloudflare Tunnel

Rename:

    cloudflared.example.yml

to

    cloudflared.yml

Example:

    tunnel: YOUR_TUNNEL_ID
    credentials-file: /etc/cloudflared/YOUR_TUNNEL_ID.json

    ingress:
      - hostname: play.example.com
        service: http://frontend:8080
      - service: http_status:404

Cloudflare Requirements

A registered domain is required for secure remote hosting.

A Cloudflare Tunnel connects your local server without opening router
ports.

A Cloudflare R2 bucket stores uploaded assets such as maps, tokens,
portraits and future campaign content.

Configure:

    R2_ACCOUNT_ID=
    R2_ACCESS_KEY_ID=
    R2_SECRET_ACCESS_KEY=
    R2_BUCKET=
    R2_PUBLIC_URL=

Running

    docker compose up --build
    docker compose up -d
    docker compose down

Updating

    git pull
    docker compose up --build -d

Development

    npm install
    npm run dev
    npm run start

Folder Structure

    project/
    ├── backend/
    ├── frontend/
    ├── cloudflared.yml
    ├── docker-compose.yml
    ├── .env
    ├── README.md
    └── uploads/

Security

Never upload: - .env - Tunnel credentials - API keys - JWT secrets - R2
secrets

Troubleshooting

Images not loading: - Check R2 credentials - Bucket permissions - Public
URL - CORS settings

Tunnel offline: - Check tunnel is running - Verify credentials JSON -
Verify hostname - Check DNS

Useful commands:

    docker compose ps
    docker compose logs
    docker compose down
    docker compose up --build

Contributing

Fork the repository, create a feature branch, then submit a Pull
Request.

License

MIT License.

Notes

The project works locally with Docker only.

For the full production experience—including HTTPS, secure remote access
and cloud asset storage—you should configure: - A Cloudflare-managed
domain - A Cloudflare Tunnel - A Cloudflare R2 bucket
