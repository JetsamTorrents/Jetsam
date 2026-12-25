# Jetsam

[![Jetsam](https://img.shields.io/badge/Jetsam-self--hosted-8b5cf6)](https://github.com/JetsamTorrents/Jetsam)

Jetsam is a self-hosted media catalogue and player.

## Quick Deploy

Jetsam is currently self-hosted. Follow the setup instructions before exposing an instance publicly.

- [Self-hosting and deployment](https://github.com/JetsamTorrents/Jetsam/blob/main/ops/README-auto-deploy.md)
- [Configuration example](https://github.com/JetsamTorrents/Jetsam/blob/main/server/.env.example)

## Links And Resources

| Resource | Link | Source Code |
| -------- | ---- | ----------- |
| Repository | [Jetsam](https://github.com/JetsamTorrents/Jetsam) | [source code](https://github.com/JetsamTorrents/Jetsam) |
| Frontend | [frontend](https://github.com/JetsamTorrents/Jetsam/tree/main/frontend) | [source code](https://github.com/JetsamTorrents/Jetsam/tree/main/frontend/src) |
| Backend | [backend](https://github.com/JetsamTorrents/Jetsam/tree/main/server) | [source code](https://github.com/JetsamTorrents/Jetsam/tree/main/server/src) |
| Feature Roadmap | [roadmap](https://github.com/JetsamTorrents/Jetsam/blob/main/docs/FEATURE_PARITY.md) | [source](https://github.com/JetsamTorrents/Jetsam/blob/main/docs/FEATURE_PARITY.md) |
| Production Deploy | [deployment](https://github.com/JetsamTorrents/Jetsam/blob/main/ops/README-auto-deploy.md) | [source](https://github.com/JetsamTorrents/Jetsam/tree/main/ops) |
| Issues | [issue tracker](https://github.com/JetsamTorrents/Jetsam/issues) | |

## Running Locally

The frontend and backend are separate packages, so install and run each one in its own terminal.

**Backend**

```bash
git clone https://github.com/JetsamTorrents/Jetsam.git
cd Jetsam/server
npm ci
npm start
```

The API runs at `http://127.0.0.1:8787` by default.

**Frontend**

Open another terminal:

```bash
cd Jetsam/frontend
npm ci
npm run dev
```

Then visit [http://localhost:5173](http://localhost:5173).

## Updating a Jetsam Instance

To update a local clone from the upstream repository:

```bash
git remote add upstream https://github.com/JetsamTorrents/Jetsam.git
git fetch upstream
git checkout main
git merge upstream/main
# Fix any merge conflicts, if present.
git add .
git commit -m "Update Jetsam"
git push
```

If your instance uses a fork, push to your own remote after merging. Review configuration and release notes before deploying an update.

## Configuration

Copy the settings you need from [server/.env.example](https://github.com/JetsamTorrents/Jetsam/blob/main/server/.env.example) into your process manager's environment. Jetsam does not automatically load a `.env` file.

SQLite is the default database. MySQL, MariaDB, and PostgreSQL are also supported. Redis and automatic FFmpeg setup are optional.

For production deployment, reverse-proxy the frontend and API over HTTPS and configure WebSocket forwarding. See the [deployment notes](https://github.com/JetsamTorrents/Jetsam/blob/main/ops/README-auto-deploy.md).

## License

[GNU General Public License v3.0 or later](LICENSE).
