const express = require("express");
const { chromium } = require("playwright");

const app = express();
app.use(express.json({ limit: "2mb" }));

const API_KEY = process.env.SCRAPER_API_KEY || "dev-key";

// ── Auth middleware ──────────────────────────────────────────────────────
function auth(req, res, next) {
  const key = req.headers["x-api-key"] || req.body?.apiKey;
  if (key !== API_KEY) return res.status(401).json({ error: "Unauthorized" });
  next();
}

// ── Menu-related keywords to look for in navigation ──────────────────────
const MENU_KEYWORDS = [
  "speisekarte", "menu", "karte", "essen", "food",
  "carta", "menukaart", "speisen", "gerichte",
];

function looksLikeMenuLink(text = "", href = "") {
  const combined = (text + " " + href).toLowerCase();
  return MENU_KEYWORDS.some((k) => combined.includes(k));
}

// ── Core scrape function ──────────────────────────────────────────────────
async function scrapePage(url) {
  const browser = await chromium.launch({
    args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"],
  });

  try {
    const context = await browser.newContext({
      userAgent:
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
      locale: "de-CH",
    });
    const page = await context.newPage();

    // Block images/fonts to speed up loading
    await page.route("**/*.{png,jpg,jpeg,gif,svg,woff,woff2,ttf}", (r) => r.abort());

    await page.goto(url, { waitUntil: "networkidle", timeout: 30000 });

    // Extract JSON-LD from current page (before navigation)
    const getJsonLd = () =>
      page.evaluate(() =>
        Array.from(document.querySelectorAll('script[type="application/ld+json"]'))
          .map((s) => s.textContent)
          .join("\n")
      );

    const getText = () => page.evaluate(() => document.body.innerText);

    let jsonLd = await getJsonLd();
    let text = await getText();

    // Try to navigate to menu sub-page if found in nav links
    const navLinks = await page.evaluate(() =>
      Array.from(document.querySelectorAll("a[href]")).map((a) => ({
        text: a.innerText.trim(),
        href: a.href,
      }))
    );

    const menuLink = navLinks.find((l) => looksLikeMenuLink(l.text, l.href));

    if (menuLink && menuLink.href && menuLink.href !== url) {
      try {
        await page.goto(menuLink.href, { waitUntil: "networkidle", timeout: 20000 });
        const menuJsonLd = await getJsonLd();
        const menuText = await getText();
        // Combine: menu page takes priority
        jsonLd = (menuJsonLd || jsonLd);
        text = menuText.length > text.length ? menuText : text;
      } catch {
        // Keep original page content
      }
    }

    await browser.close();

    return {
      text: text.slice(0, 15000),
      jsonLd: jsonLd.slice(0, 4000),
      menuLinkFound: menuLink?.href || null,
    };
  } catch (err) {
    await browser.close();
    throw err;
  }
}

// ── Routes ────────────────────────────────────────────────────────────────
app.get("/health", (_req, res) => res.json({ ok: true, service: "restaurant-scraper" }));

app.post("/scrape", auth, async (req, res) => {
  const { url } = req.body;
  if (!url) return res.status(400).json({ error: "url is required" });

  console.log(`[scrape] ${url}`);
  try {
    const result = await scrapePage(url);
    console.log(`[scrape] OK — text=${result.text.length} jsonLd=${result.jsonLd.length} menuLink=${result.menuLinkFound}`);
    res.json(result);
  } catch (err) {
    console.error(`[scrape] ERROR ${url}:`, err.message);
    res.status(500).json({ error: err.message });
  }
});

const PORT = process.env.PORT || 3001;
app.listen(PORT, () => console.log(`restaurant-scraper listening on :${PORT}`));
