/* ==========================================================================
   ai.js — AI features for Stash (proxied through server /api/extract-tasks)

   extractTasks(note) resolves to { title: string, items: string[] };
   app.js turns that into a new To-Do card.

   When GEMINI_API_KEY is not configured on the server, the simple offline
   splitter is used instead.
   ========================================================================== */

const MAX_ITEMS = 8;

/* ---------- Offline fallback (no server key yet) ---------- */
async function extractOffline(note) {
  await new Promise((r) => setTimeout(r, 800));
  const items = (note.text || "")
    .split(/[\n.;!?]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 2)
    .map((s) => s.charAt(0).toUpperCase() + s.slice(1))
    .slice(0, MAX_ITEMS);
  if (!items.length) throw new Error("No tasks found in this note.");
  return { title: `Tasks: ${note.title?.trim() || "Untitled note"}`, items };
}

/* ---------- Public API ---------- */
export async function extractTasks(note) {
  try {
    const res = await fetch("/api/extract-tasks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: note.title || "", text: note.text || "" }),
    });
    const data = await res.json().catch(() => ({}));
    if (data.fallback) return extractOffline(note);
    if (!res.ok) throw new Error(data.error || "AI failed. Check GEMINI_API_KEY on the server.");
    return data;
  } catch (err) {
    console.error("Gemini task extraction failed:", err);
    if (err.message === "No tasks found in this note.") throw err;
    throw new Error(err.message || "AI failed. Check GEMINI_API_KEY on the server.");
  }
}
