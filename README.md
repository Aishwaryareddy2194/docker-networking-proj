# Flowboard — Docker Networking & Persistent Volumes

A small full-stack task manager for Assignment 4.

## Architecture

- **Frontend:** Nginx serves the HTML/CSS/JavaScript UI. Host port `3000` is the only published application port.
- **API:** Node.js + Express listens on container port `8080`.
- **Database:** PostgreSQL listens on internal port `5432`; data is stored in the `postgres-data` named volume.
- **Cache:** Redis listens on internal port `6379`.

Networks:
- `frontend-net`: frontend + API
- `backend-net`: API + PostgreSQL + Redis (`internal: true`)

The API is attached to both networks so it can receive frontend requests and reach the data services. PostgreSQL and Redis are not published to the host.

## Requirements

Docker Engine and Docker Compose plugin.

## Start the application

From this directory:

```bash
docker compose up -d --build
docker compose ps
```

Open **http://localhost:3000** in your browser. Add a few tasks and mark one complete.

## Inspect networks and volume

```bash
docker network ls
docker network inspect docker-networking-assignment_frontend-net
docker network inspect docker-networking-assignment_backend-net
docker volume ls
docker volume inspect docker-networking-assignment_postgres-data
```

Compose may prefix resource names with the project directory name. Use the actual names shown by `docker network ls` / `docker volume ls`.

## Connectivity checks

Frontend container to API (Nginx proxies `/api/` to the API service):

```bash
docker exec assignment-frontend wget -qO- http://api:8080/api/health
```

API health check confirms both PostgreSQL and Redis connections:

```bash
docker exec assignment-api node -e "fetch('http://localhost:8080/api/health').then(r=>r.text()).then(console.log)"
```

Expected response resembles:

```json
{"status":"healthy","postgres":"connected","redis":"connected"}
```

Redis direct availability check:

```bash
docker exec assignment-redis redis-cli ping
```

Expected: `PONG`.

PostgreSQL check:

```bash
docker exec assignment-postgres psql -U appuser -d taskdb -c "SELECT current_database();"
```

Check published ports:

```bash
docker compose ps
```

Only the frontend should show a host port mapping (`0.0.0.0:3000->80/tcp`). API, PostgreSQL and Redis should have no host-published ports.

## Persistence test

1. Open the UI at `http://localhost:3000`.
2. Add a task with a unique title, for example `VOLUME-PERSISTENCE-TEST`.
3. Verify it exists in PostgreSQL:

```bash
docker exec assignment-postgres psql -U appuser -d taskdb -c "SELECT * FROM tasks WHERE title='VOLUME-PERSISTENCE-TEST';"
```

4. Remove and recreate only the PostgreSQL container:

```bash
docker compose stop postgres
docker compose rm -f postgres
docker compose up -d postgres
```

5. Wait until PostgreSQL is ready:

```bash
docker compose exec postgres pg_isready -U appuser -d taskdb
```

6. Query the same row again:

```bash
docker exec assignment-postgres psql -U appuser -d taskdb -c "SELECT * FROM tasks WHERE title='VOLUME-PERSISTENCE-TEST';"
```

The row should still exist because the same named volume is mounted into the recreated database container.

**Important:** Do not run `docker compose down -v` during this test. The `-v` option removes Compose-managed named volumes and would delete this persistent data.

## Backup and restore

Create a logical PostgreSQL backup on the host:

```bash
docker exec assignment-postgres pg_dump -U appuser -d taskdb > backup.sql
```

Restore into the database (for a clean restore, restore into an empty database):

```bash
cat backup.sql | docker exec -i assignment-postgres psql -U appuser -d taskdb
```

Store backups somewhere separate from the Docker volume. A named volume protects against container replacement, but it does not protect against host disk failure, accidental volume deletion, or database corruption.

## Useful cleanup

Stop and remove containers/networks, while preserving the named volume:

```bash
docker compose down
```

Remove containers, networks **and the named volume** (destructive):

```bash
docker compose down -v
```

## Security and production notes

- The sample database password is for a local classroom demonstration only. Change it before any real deployment.
- The frontend is the only service with a published host port.
- The backend network is marked `internal: true` to isolate the data services from external networks.
- `depends_on` with health conditions waits for dependencies during initial startup; applications should still handle transient connection failures.
- Redis is configured with append-only persistence for its own cache data, but Redis persistence is not required for the PostgreSQL volume test.
