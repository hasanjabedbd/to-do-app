import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const envPort = Number(process.env.PORT);
const nginxPort = Number(process.env.NGINX_PORT);
const PORT =
  Number(process.env.DEFAULT_APP_PORT) ||
  (envPort && envPort !== nginxPort ? envPort : 3000);
const HOST = "0.0.0.0";

const GEMINI_MODEL = "gemini-2.5-flash";
const GEMINI_URL = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;
const MAX_ITEMS = 8;

app.use(express.json({ limit: "256kb" }));

// Public Firebase client config read from environment (empty when unconfigured)
app.get("/api/config", (_req, res) => {
  const apiKey = (process.env.FIREBASE_API_KEY || "").trim();
  if (!apiKey || apiKey.startsWith("YOUR_")) {
    return res.json({ config: null, recaptchaSiteKey: "" });
  }

  return res.json({
    config: {
      apiKey,
      authDomain: (process.env.FIREBASE_AUTH_DOMAIN || "").trim(),
      projectId: (process.env.FIREBASE_PROJECT_ID || "").trim(),
      storageBucket: (process.env.FIREBASE_STORAGE_BUCKET || "").trim(),
      messagingSenderId: (process.env.FIREBASE_MESSAGING_SENDER_ID || "").trim(),
      appId: (process.env.FIREBASE_APP_ID || "").trim(),
    },
    recaptchaSiteKey: (process.env.RECAPTCHA_SITE_KEY || "").trim(),
  });
});

// Server-side proxy for Gemini task extraction (keeps API key off the browser)
app.post("/api/extract-tasks", async (req, res) => {
  const apiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (!apiKey || apiKey.startsWith("YOUR_")) {
    return res.json({ fallback: true });
  }

  const title = typeof req.body?.title === "string" ? req.body.title.slice(0, 200) : "";
  const text = typeof req.body?.text === "string" ? req.body.text.slice(0, 50000) : "";
  if (!text.trim()) {
    return res.status(400).json({ error: "No tasks found in this note." });
  }

  const prompt =
    `Turn this note into a short, actionable to-do list.\n` +
    `Return a concise title and 2 to ${MAX_ITEMS} tasks. Each task should be a short imperative phrase. ` +
    `Write in the same language as the note. Don't invent tasks that aren't implied by the note.\n\n` +
    `Note title: ${title || "(none)"}\n\nNote text:\n${text}`;

  try {
    const response = await fetch(GEMINI_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: {
          responseMimeType: "application/json",
          responseSchema: {
            type: "OBJECT",
            properties: {
              title: { type: "STRING" },
              items: { type: "ARRAY", items: { type: "STRING" } },
            },
            required: ["title", "items"],
          },
        },
      }),
    });

    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      console.error(`Gemini request failed (${response.status}):`, detail.slice(0, 300));
      return res.status(502).json({ error: "AI request failed. Check GEMINI_API_KEY on the server." });
    }

    const data = await response.json();
    const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || "{}";
    const parsed = JSON.parse(rawText);

    const items = (Array.isArray(parsed.items) ? parsed.items : [])
      .map((s) => String(s).trim())
      .filter(Boolean)
      .slice(0, MAX_ITEMS);

    if (!items.length) {
      return res.status(422).json({ error: "No tasks found in this note." });
    }

    return res.json({
      title: String(parsed.title || "").trim() || `Tasks: ${title || "Untitled note"}`,
      items,
    });
  } catch (err) {
    console.error("Task extraction error:", err);
    return res.status(500).json({ error: "AI failed. Check GEMINI_API_KEY on the server." });
  }
});

// Serve only the public frontend files (never expose server.js, package.json, or dotfiles)
const PUBLIC_FILES = new Map([
  ["/", "index.html"],
  ["/index.html", "index.html"],
  ["/style.css", "style.css"],
  ["/app.js", "app.js"],
  ["/firebase-config.js", "firebase-config.js"],
  ["/ai.js", "ai.js"],
]);

app.get("/favicon.ico", (_req, res) => res.status(204).end());

app.use((req, res) => {
  if (req.method !== "GET" && req.method !== "HEAD") {
    return res.status(404).end();
  }
  const mapped = PUBLIC_FILES.get(req.path);
  if (mapped) {
    return res.sendFile(path.join(__dirname, mapped));
  }
  if (path.extname(req.path)) {
    return res.status(404).end();
  }
  return res.sendFile(path.join(__dirname, "index.html"));
});

const server = app.listen(PORT, HOST, () => {
  console.log(`Stash server running at http://${HOST}:${PORT}`);
});

server.on("error", (err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});

for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
  });
}
