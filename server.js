const express = require("express");

const app = express();
const PORT = process.env.PORT || 3000;
const OWNER = process.env.GITHUB_OWNER || "Rohansweb-codexamples";
const REPO = process.env.GITHUB_REPO || "Main";
const BRANCH = process.env.GITHUB_BRANCH || "main";
const API_KEY = process.env.PUBLISH_API_KEY;
const GITHUB_TOKEN = process.env.GITHUB_TOKEN;

app.disable("x-powered-by");
app.use((req, res, next) => {
  res.setHeader("Access-Control-Allow-Origin", process.env.ALLOWED_ORIGIN || "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Sprout-Key");
  res.setHeader("Vary", "Origin");
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});
app.use(express.json({ limit: "6mb" }));

const recentRequests = new Map();
function rateLimit(req, res, next) {
  const now = Date.now();
  const ip = req.ip || req.socket.remoteAddress || "unknown";
  const recent = (recentRequests.get(ip) || []).filter(time => now - time < 60_000);
  if (recent.length >= 12) return res.status(429).json({ error: "Too many publishing requests. Please wait a minute and try again." });
  recent.push(now);
  recentRequests.set(ip, recent);
  next();
}

app.get("/health", (req, res) => {
  res.json({ ok: true, service: "Sprout Publisher", configured: Boolean(API_KEY && GITHUB_TOKEN), publishKeyConfigured: Boolean(API_KEY), githubTokenConfigured: Boolean(GITHUB_TOKEN), target: OWNER + "/" + REPO, branch: BRANCH });
});

app.post("/publish", rateLimit, async (req, res) => {
  if (!API_KEY || !GITHUB_TOKEN) {
    return res.status(503).json({ error: "The publishing service has not been configured yet." });
  }

  const suppliedKey = req.get("X-Sprout-Key");
  if (!suppliedKey || suppliedKey !== API_KEY) {
    return res.status(401).json({ error: "Publishing key is missing or incorrect." });
  }

  const projectName = typeof req.body?.name === "string" ? req.body.name.trim() : "";
  const pages = Array.isArray(req.body?.pages) ? req.body.pages : [{ filename: "index.html", html: req.body?.html }];
  if (!projectName || projectName.length > 80) return res.status(400).json({ error: "Enter a project name between 1 and 80 characters." });
  if (!pages.length || pages.length > 40 || pages.some(p => !p || typeof p.html !== "string" || !p.html.trim() || p.html.length > 1_500_000 || !/^[a-z0-9-]+\.html$/i.test(p.filename || ""))) return res.status(400).json({ error: "Add valid pages (up to 40). Each page needs a safe .html filename and HTML content under 1.5 MB." });
  if (pages.reduce((sum,p)=>sum+p.html.length,0)>5_000_000) return res.status(400).json({ error: "The combined website is larger than the 5 MB publishing limit." });

  const baseSlug = (typeof req.body?.slug === "string" ? req.body.slug : projectName)
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);

  if (!baseSlug) return res.status(400).json({ error: "That project name cannot be used as a web address. Try another name." });

  const headers = {
    "Accept": "application/vnd.github+json",
    "Authorization": `Bearer ${GITHUB_TOKEN}`,
    "X-GitHub-Api-Version": "2022-11-28",
    "Content-Type": "application/json",
    "User-Agent": "Sprout-Publisher"
  };

  try {
    let slug = baseSlug;
    // A previously published project sends its saved slug so republishing updates that site.
    // A new project gets a free slug instead of overwriting somebody else's website.
    if (!req.body?.slug) {
      const rootUrl = `https://api.github.com/repos/${OWNER}/${REPO}/contents/sprout/${slug}?ref=${encodeURIComponent(BRANCH)}`;
      const rootCheck = await fetch(rootUrl, { headers });
      if (rootCheck.ok) {
        let suffix = 1;
        while (suffix < 10000) {
          const candidate = `${baseSlug}${suffix}`;
          const check = await fetch(`https://api.github.com/repos/${OWNER}/${REPO}/contents/sprout/${candidate}?ref=${encodeURIComponent(BRANCH)}`, { headers });
          if (check.status === 404) { slug = candidate; break; }
          if (!check.ok) throw new Error("GitHub could not check whether the website name is already taken.");
          suffix++;
        }
        if (suffix >= 10000) throw new Error("Could not find an available website address. Try a different name.");
      } else if (rootCheck.status !== 404) {
        throw new Error("GitHub could not check whether the website name is already taken.");
      }
    }
    const published = [];
    for (const page of pages) {
      const path = `sprout/${slug}/${page.filename}`;
      const apiUrl = `https://api.github.com/repos/${OWNER}/${REPO}/contents/${path}`;
      const existingResponse = await fetch(apiUrl + `?ref=${encodeURIComponent(BRANCH)}`, { headers });
      let sha;
      if (existingResponse.ok) sha = (await existingResponse.json()).sha;
      else if (existingResponse.status !== 404) {
        const detail = await existingResponse.text();
        console.error("GitHub lookup failed:", existingResponse.status, detail);
        let reason = "GitHub could not check the destination repository.";
        try { const parsed = JSON.parse(detail); if (parsed.message) reason += " GitHub says: " + parsed.message; } catch {}
        return res.status(502).json({ error: "GitHub error (" + existingResponse.status + "): " + reason, destination: OWNER + "/" + REPO + "/" + path });
      }
      const commitResponse = await fetch(apiUrl, {
        method: "PUT",
        headers,
        body: JSON.stringify({
          message: `Publish Sprout page: ${projectName} / ${page.filename}`,
          content: Buffer.from(page.html, "utf8").toString("base64"),
          branch: BRANCH,
          ...(sha ? { sha } : {})
        })
      });
      const result = await commitResponse.json();
      if (!commitResponse.ok) {
        console.error("GitHub publish failed:", commitResponse.status, result);
        let reason = result?.message || "GitHub rejected the page publish.";
        if (Array.isArray(result?.errors)) reason += " " + result.errors.map(item => item.message || item.code || "").filter(Boolean).join("; ");
        return res.status(502).json({ error: "GitHub error (" + commitResponse.status + "): " + reason, destination: OWNER + "/" + REPO + "/" + path });
      }
      published.push(page.filename);
    }
    const siteUrl = process.env.PUBLISHED_BASE_URL || "https://home.rohansweb.co.uk/Main";
    res.json({
      ok: true,
      name: projectName,
      slug,
      url: `${siteUrl.replace(/\/$/, "")}/sprout/${slug}/`,
      pages: published
    });
  } catch (error) {
    console.error("Publish error:", error);
    res.status(500).json({ error: "The publishing service encountered an unexpected error." });
  }
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`Sprout Publisher listening on port ${PORT}`);
});
