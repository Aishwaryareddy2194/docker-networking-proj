const express = require("express");
const { Pool } = require("pg");
const { createClient } = require("redis");

const app = express();
app.use(express.json());

const pool = new Pool({
  host: process.env.DB_HOST || "postgres",
  port: Number(process.env.DB_PORT || 5432),
  database: process.env.DB_NAME || "taskdb",
  user: process.env.DB_USER || "appuser",
  password: process.env.DB_PASSWORD || "change_this_password"
});

const redis = createClient({
  socket: {
    host: process.env.REDIS_HOST || "redis",
    port: Number(process.env.REDIS_PORT || 6379)
  }
});

redis.on("error", (err) => console.error("Redis error:", err.message));

async function initialize() {
  await redis.connect();
  await pool.query(`
    CREATE TABLE IF NOT EXISTS tasks (
      id SERIAL PRIMARY KEY,
      title VARCHAR(160) NOT NULL,
      completed BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
}

app.get("/api/health", async (_req, res) => {
  try {
    await pool.query("SELECT 1");
    await redis.ping();
    res.json({ status: "healthy", postgres: "connected", redis: "connected" });
  } catch (error) {
    res.status(503).json({ status: "unhealthy", detail: error.message });
  }
});

app.get("/api/tasks", async (_req, res) => {
  try {
    const cached = await redis.get("tasks");
    if (cached) {
      return res.json({ tasks: JSON.parse(cached), source: "redis-cache" });
    }
    const result = await pool.query(
      "SELECT id, title, completed, created_at FROM tasks ORDER BY id DESC"
    );
    await redis.setEx("tasks", 30, JSON.stringify(result.rows));
    res.json({ tasks: result.rows, source: "postgresql" });
  } catch (error) {
    res.status(500).json({ error: "Could not load tasks", detail: error.message });
  }
});

app.post("/api/tasks", async (req, res) => {
  const title = String(req.body.title || "").trim();
  if (!title) return res.status(400).json({ error: "Task title is required" });
  if (title.length > 160) return res.status(400).json({ error: "Title must be 160 characters or fewer" });

  try {
    const result = await pool.query(
      "INSERT INTO tasks (title) VALUES ($1) RETURNING id, title, completed, created_at",
      [title]
    );
    await redis.del("tasks");
    res.status(201).json({ task: result.rows[0] });
  } catch (error) {
    res.status(500).json({ error: "Could not create task", detail: error.message });
  }
});

app.patch("/api/tasks/:id", async (req, res) => {
  try {
    const result = await pool.query(
      "UPDATE tasks SET completed = NOT completed WHERE id = $1 RETURNING id, title, completed, created_at",
      [Number(req.params.id)]
    );
    if (!result.rowCount) return res.status(404).json({ error: "Task not found" });
    await redis.del("tasks");
    res.json({ task: result.rows[0] });
  } catch (error) {
    res.status(500).json({ error: "Could not update task", detail: error.message });
  }
});

app.delete("/api/tasks/:id", async (req, res) => {
  try {
    const result = await pool.query("DELETE FROM tasks WHERE id = $1 RETURNING id", [Number(req.params.id)]);
    if (!result.rowCount) return res.status(404).json({ error: "Task not found" });
    await redis.del("tasks");
    res.json({ message: "Task deleted" });
  } catch (error) {
    res.status(500).json({ error: "Could not delete task", detail: error.message });
  }
});

const port = Number(process.env.PORT || 8080);
initialize()
  .then(() => {
    app.listen(port, "0.0.0.0", () => console.log(`API listening on ${port}`));
  })
  .catch((error) => {
    console.error("Startup failed:", error);
    process.exit(1);
  });

async function shutdown() {
  try {
    await redis.quit();
    await pool.end();
  } finally {
    process.exit(0);
  }
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
