import express from "express";
import http from "http";
import path from "path";
import fs from "fs";
import crypto from "crypto";
import { fileURLToPath } from "url";
import { Server } from "socket.io";
import { createClient } from "@supabase/supabase-js";
import {
  TikTokLiveClient,
  EventType,
  GiftStreakTracker,
  ProfileCache,
  fetchRoomInfo
} from "piratetok-live-js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const dataDir = path.join(__dirname, "data");
const storePath = path.join(dataDir, "giftgavel-store.json");
const legacyStatsPath = path.join(dataDir, "stats.json");
fs.mkdirSync(dataDir, { recursive: true });

const app = express();
app.disable("x-powered-by");
app.set("trust proxy", 1);
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: false } });

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "0.0.0.0";
const CONNECT_COOLDOWN_MS = 10000;
const VIEWER_POLL_MS = 20000;
const CREATOR_ESTIMATE_LOW = 0.00525;
const CREATOR_ESTIMATE_HIGH = 0.00525;
const MAX_ROULETTE_ENTRIES_PER_USER = 5000;
const ROULETTE_SPIN_MS = 4300;

const ACCESS_CODE = String(process.env.ACCESS_CODE || "").trim();
const SESSION_SECRET = String(
  process.env.SESSION_SECRET ||
  crypto.createHash("sha256").update(`giftgavel-session:${ACCESS_CODE}`).digest("hex")
);
const ACCESS_COOKIE = "gg_access";
const SESSION_COOKIE = "gg_session";
const ADMIN_COOKIE = "gg_admin";
const ACCESS_COOKIE_VALUE = crypto.createHmac("sha256", SESSION_SECRET).update(`giftgavel-access:${ACCESS_CODE}`).digest("hex");

const ADMIN_PANEL_KEY = String(process.env.ADMIN_PANEL_KEY || "").trim();

const LICENSE_ENFORCEMENT = String(process.env.LICENSE_ENFORCEMENT || "true").toLowerCase() !== "false";
const LICENSE_BYPASS_USERS = new Set(
  String(process.env.LICENSE_BYPASS_USERS || "")
    .split(",")
    .map(value => value.trim().toLowerCase())
    .filter(Boolean)
);
const ADMIN_USERS = new Set(
  String(process.env.ADMIN_USERS || process.env.LICENSE_BYPASS_USERS || "")
    .split(",")
    .map(value => value.trim().toLowerCase())
    .filter(Boolean)
);
const SELLAUTH_STORE_URL = String(process.env.SELLAUTH_STORE_URL || "").trim();

const STRIPE_SECRET_KEY = String(process.env.STRIPE_SECRET_KEY || "").trim();
const STRIPE_WEBHOOK_SECRET = String(process.env.STRIPE_WEBHOOK_SECRET || "").trim();
const STRIPE_PRICE_ID = String(process.env.STRIPE_PRICE_ID || "").trim();
const GIFTGAVEL_PRICE_LABEL = String(process.env.GIFTGAVEL_PRICE_LABEL || "GiftGavel License").replace(/\s+/g, " ").trim().slice(0, 60);
const GIFTGAVEL_LICENSE_PLAN = String(process.env.GIFTGAVEL_LICENSE_PLAN || "standard").replace(/[^a-z0-9_-]/gi, "").toLowerCase().slice(0, 40) || "standard";
const PUBLIC_BASE_URL = String(process.env.PUBLIC_BASE_URL || "").trim().replace(/\/$/, "");

const SUPABASE_URL = String(process.env.SUPABASE_URL || "").trim();
const SUPABASE_SERVICE_ROLE_KEY = String(process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
const supabase = SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY
  ? createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false }
    })
  : null;

// V36 license foundation. Keep this secret server-side. Before selling keys,
// set LICENSE_KEY_PEPPER to its own long random value in Render.
const LICENSE_KEY_PEPPER = String(process.env.LICENSE_KEY_PEPPER || SESSION_SECRET);

const profileCache = new ProfileCache({ ttlMs: 300_000 });

function firstForwardedValue(value) {
  return String(value || "").split(",")[0].trim();
}
function requestOrigin(req) {
  // Render (and most hosted reverse proxies) terminates HTTPS before forwarding
  // the request to Node. Prefer the original forwarded values so a legitimate
  // same-origin POST is not mistaken for a cross-site request.
  const forwardedProto = firstForwardedValue(req.headers["x-forwarded-proto"]);
  const proto = forwardedProto || (isSecureRequest(req) ? "https" : "http");
  const forwardedHost = firstForwardedValue(req.headers["x-forwarded-host"]);
  const host = forwardedHost || String(req.get("host") || "").trim();
  return `${proto}://${host}`;
}
function sameOriginRequest(req) {
  const fetchSite = String(req.get("sec-fetch-site") || "").toLowerCase();
  if (fetchSite === "cross-site") return false;

  const origin = String(req.get("origin") || "").trim();
  // Older clients and normal top-level navigations may omit Origin. Sec-Fetch-Site
  // still blocks browser cross-site submissions above; non-browser requests need
  // the signed/session gates on the protected route itself.
  if (!origin || origin === "null") return true;

  try {
    const incoming = new URL(origin);
    const allowedOrigins = new Set();

    const effective = requestOrigin(req);
    if (effective && !effective.endsWith("://")) allowedOrigins.add(new URL(effective).origin);

    if (PUBLIC_BASE_URL) {
      try { allowedOrigins.add(new URL(PUBLIC_BASE_URL).origin); } catch {}
    }

    if (allowedOrigins.has(incoming.origin)) return true;

    // Some reverse proxies rewrite scheme information while preserving the public
    // host. A browser-supplied same-origin Fetch Metadata header plus an exact host
    // match is safe to accept and fixes hosted form posts without opening CORS.
    if (fetchSite === "same-origin") {
      const publicHosts = new Set([
        firstForwardedValue(req.headers["x-forwarded-host"]),
        String(req.get("host") || "").trim()
      ].filter(Boolean).map(value => value.toLowerCase()));
      if (publicHosts.has(incoming.host.toLowerCase())) return true;
    }

    return false;
  } catch {
    return false;
  }
}
function requireSameOrigin(req, res, next) {
  if (!sameOriginRequest(req)) return res.status(403).json({ ok: false, error: "Cross-site request blocked." });
  next();
}

app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()");
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
  res.setHeader("Content-Security-Policy", [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "frame-ancestors 'self'",
    "form-action 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com data:",
    "img-src 'self' data: https:",
    "connect-src 'self' ws: wss: https://api.stripe.com",
    "frame-src 'self'"
  ].join("; "));
  if (isSecureRequest(req)) res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  next();
});

// Stripe must receive the exact raw request body for webhook signature verification.
app.post("/api/stripe/webhook", express.raw({ type: "application/json", limit: "250kb" }), async (req, res) => {
  if (!STRIPE_WEBHOOK_SECRET) return res.status(503).send("Stripe webhook is not configured.");
  try {
    const signature = String(req.headers["stripe-signature"] || "");
    const event = verifyStripeWebhook(req.body, signature);
    if (event.type === "checkout.session.completed") {
      await handleStripeCheckoutCompleted(event.data?.object || {}, event.id || "");
    } else if (event.type === "charge.refunded") {
      const charge = event.data?.object || {};
      const fullyRefunded = Boolean(charge.refunded) || (Number(charge.amount_refunded) >= Number(charge.amount) && Number(charge.amount) > 0);
      if (fullyRefunded) await revokeStripeLicenseByPaymentIntent(charge.payment_intent, "refunded");
    } else if (event.type === "charge.dispute.created") {
      const dispute = event.data?.object || {};
      if (dispute.payment_intent) await revokeStripeLicenseByPaymentIntent(dispute.payment_intent, "disputed");
    }
    return res.json({ received: true });
  } catch (err) {
    console.error("[stripe] webhook failed:", err?.message || err);
    return res.status(400).send(`Webhook Error: ${cleanText(err?.message || err, 180)}`);
  }
});

app.use(express.urlencoded({ extended: false }));
app.use(express.json({ limit: "100kb" }));

function cleanText(value, max = 120) {
  return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
}

const MAX_PASSWORD_LENGTH = 128;
const rateBuckets = new Map();
function clientIp(req) {
  return String(req.headers["x-forwarded-for"] || req.socket?.remoteAddress || "unknown").split(",")[0].trim().slice(0, 80);
}
function rateLimit(name, limit, windowMs) {
  return (req, res, next) => {
    const now = Date.now();
    const key = `${name}:${clientIp(req)}`;
    const current = rateBuckets.get(key);
    if (!current || current.resetAt <= now) {
      rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }
    current.count += 1;
    if (current.count > limit) {
      const retry = Math.max(1, Math.ceil((current.resetAt - now) / 1000));
      res.set("Retry-After", String(retry));
      if (req.path.startsWith("/api/")) return res.status(429).json({ ok: false, error: "Too many attempts. Try again shortly." });
      return res.status(429).send("Too many attempts. Try again shortly.");
    }
    return next();
  };
}

const rateBucketCleanup = setInterval(() => {
  const now = Date.now();
  for (const [key, bucket] of rateBuckets.entries()) {
    if (!bucket || bucket.resetAt <= now) rateBuckets.delete(key);
  }
}, 15 * 60 * 1000);
rateBucketCleanup.unref?.();

function safeInt(value, fallback = 0, min = 0, max = 999999999) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function normalizeTikTokUsername(value) {
  return cleanText(value, 80).replace(/^@+/, "");
}

function profileKey(username = "") {
  return normalizeTikTokUsername(username).toLowerCase();
}

function normalizeAccountUsername(value = "") {
  return cleanText(value, 32).toLowerCase().replace(/[^a-z0-9_.-]/g, "");
}

function normalizeEmail(value = "") {
  const email = String(value || "").trim().toLowerCase().slice(0, 160);
  if (!email) return "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return "";
  return email;
}

function normalizeLicenseKey(value = "") {
  return String(value || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 80);
}

function licenseKeyHash(value = "") {
  const normalized = normalizeLicenseKey(value);
  if (!normalized) return "";
  return crypto.createHmac("sha256", LICENSE_KEY_PEPPER).update(normalized).digest("hex");
}

function randomId(bytes = 12) {
  return crypto.randomBytes(bytes).toString("hex");
}

function randomOverlayKey() {
  return crypto.randomBytes(18).toString("base64url");
}

function timingSafeStringEqual(a, b) {
  const left = Buffer.from(String(a), "utf8");
  const right = Buffer.from(String(b), "utf8");
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function avatarFromUser(user) {
  if (!user) return "";
  const candidates = [
    user.profilePictureUrl, user.avatarUrl, user.avatar,
    user.avatarLarge, user.avatarLarger, user.avatarMedium, user.avatarThumb,
    user.profilePicture,
    user.avatarThumb?.urlList?.[0], user.avatarMedium?.urlList?.[0],
    user.avatarLarger?.urlList?.[0], user.profilePicture?.urls?.[0],
    user.profilePicture?.urlList?.[0]
  ];
  for (const value of candidates) {
    if (typeof value === "string" && /^https?:\/\//i.test(value)) return value;
    if (Array.isArray(value) && typeof value[0] === "string") return value[0];
    if (value?.urlList?.[0]) return value.urlList[0];
  }
  return "";
}

function parseCookies(header = "") {
  const cookies = {};
  for (const part of String(header || "").split(";")) {
    const index = part.indexOf("=");
    if (index === -1) continue;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (key) cookies[key] = decodeURIComponent(value);
  }
  return cookies;
}

function isSecureRequest(req) {
  return req.secure || String(req.headers["x-forwarded-proto"] || "").toLowerCase() === "https";
}

function cookieString(name, value, req, maxAgeSec, sameSite = "Lax") {
  const safeSameSite = ["Lax", "Strict", "None"].includes(sameSite) ? sameSite : "Lax";
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    "Path=/", "HttpOnly", `SameSite=${safeSameSite}`, `Max-Age=${maxAgeSec}`, "Priority=High"
  ];
  if (isSecureRequest(req)) parts.push("Secure");
  return parts.join("; ");
}

function clearCookieString(name, req, sameSite = "Lax") {
  const parts = [`${name}=`, "Path=/", "HttpOnly", `SameSite=${sameSite}`, "Max-Age=0", "Priority=High"];
  if (isSecureRequest(req)) parts.push("Secure");
  return parts.join("; ");
}

function isAccessCookieHeader(header = "") {
  return parseCookies(header)[ACCESS_COOKIE] === ACCESS_COOKIE_VALUE;
}

function isAccessRequest(req) {
  return isAccessCookieHeader(req.headers.cookie || "");
}

function accessCodeMatches(value = "") {
  return Boolean(ACCESS_CODE) && timingSafeStringEqual(value, ACCESS_CODE);
}

function makeSessionToken(account) {
  const accountId = String(account?.id || "");
  const expiresAt = Date.now() + 7 * 24 * 60 * 60 * 1000;
  const nonce = crypto.randomBytes(10).toString("base64url");
  const body = `${accountId}.${expiresAt}.${nonce}`;
  const signature = crypto.createHmac("sha256", SESSION_SECRET).update(`${body}.${account?.passwordHash || ""}`).digest("base64url");
  return `${body}.${signature}`;
}

function verifySessionToken(token = "") {
  const parts = String(token).split(".");
  if (parts.length !== 4) return null;
  const [accountId, expiresRaw, nonce, signature] = parts;
  const expiresAt = Number(expiresRaw);
  const account = store?.accounts?.[accountId];
  if (!accountId || !nonce || !account || !Number.isFinite(expiresAt) || Date.now() > expiresAt) return null;
  const body = `${accountId}.${expiresRaw}.${nonce}`;
  const expected = crypto.createHmac("sha256", SESSION_SECRET).update(`${body}.${account.passwordHash || ""}`).digest("base64url");
  if (!timingSafeStringEqual(signature, expected)) return null;
  return accountId;
}

function defaultTikTokProfile(username = "") {
  return {
    username: normalizeTikTokUsername(username),
    totalRealCoins: 0,
    totalRealGifts: 0,
    lives: [],
    coinEvents: []
  };
}

function defaultStats() {
  return {
    usdPerCoin: 0.00525,
    viewerCoinCostUsd: 0.0105,
    platformFeeRate: 0.50,
    profiles: {},
    current: null,
    lastProfile: ""
  };
}

function defaultSettings() {
  return {
    title: "LIVE AUCTION",
    durationSec: 60,
    minGiftCoins: 0,
    snipeSec: 25,
    vouchesEnabled: false,
    vouchesCount: 0,
    rouletteCoinsPerEntry: 10,
    rouletteRoundSec: 15
  };
}

function defaultStore() {
  return { version: 38, accounts: {}, legacyStats: null };
}

function normalizeTikTokProfile(username, raw = {}) {
  return {
    username: normalizeTikTokUsername(raw.username || username),
    totalRealCoins: Math.max(0, Number(raw.totalRealCoins) || 0),
    totalRealGifts: Math.max(0, Number(raw.totalRealGifts) || 0),
    lives: Array.isArray(raw.lives) ? raw.lives.slice(0, 250) : [],
    coinEvents: Array.isArray(raw.coinEvents)
      ? raw.coinEvents.map(event => ({
          at: Number(event.at) || 0,
          coins: Math.max(0, Number(event.coins) || 0),
          gifts: Math.max(0, Number(event.gifts) || 0)
        })).filter(event => event.at > 0 && event.coins > 0).slice(-20000)
      : []
  };
}

function normalizeStats(raw = {}) {
  const out = defaultStats();
  out.usdPerCoin = 0.00525;
  out.viewerCoinCostUsd = Math.max(0, Number(raw.viewerCoinCostUsd) || out.viewerCoinCostUsd);
  out.platformFeeRate = Math.max(0, Number(raw.platformFeeRate) || out.platformFeeRate);
  out.current = raw.current && typeof raw.current === "object" ? { ...raw.current } : null;
  out.lastProfile = normalizeTikTokUsername(raw.lastProfile || raw.current?.username || "");
  const profiles = raw.profiles && typeof raw.profiles === "object" ? raw.profiles : {};
  for (const [key, value] of Object.entries(profiles)) {
    const normalizedKey = profileKey(key || value?.username);
    if (normalizedKey) out.profiles[normalizedKey] = normalizeTikTokProfile(key, value);
  }
  if (!Object.keys(out.profiles).length && Array.isArray(raw.lives)) {
    for (const live of raw.lives) {
      const username = normalizeTikTokUsername(live?.username);
      if (!username) continue;
      const key = profileKey(username);
      if (!out.profiles[key]) out.profiles[key] = defaultTikTokProfile(username);
      const p = out.profiles[key];
      p.lives.push(live);
      p.totalRealCoins += Math.max(0, Number(live.realCoins) || 0);
      p.totalRealGifts += Math.max(0, Number(live.realGifts) || 0);
    }
  }

  // Older GiftGavel builds already stored stats by TikTok username, but some
  // accounts did not preserve which profile was selected after a deploy.
  // Infer the most recently active profile so its history comes back instantly.
  if (!out.lastProfile && Object.keys(out.profiles).length) {
    const profilesByActivity = Object.values(out.profiles)
      .map(profile => {
        const eventAt = profile.coinEvents.reduce(
          (best, event) => Math.max(best, Number(event.at) || 0),
          0
        );
        const liveAt = profile.lives.reduce(
          (best, live) => Math.max(
            best,
            Number(live.endedAt) || 0,
            Number(live.lastSeenAt) || 0,
            Number(live.startedAt) || 0
          ),
          0
        );
        return { profile, at: Math.max(eventAt, liveAt) };
      })
      .sort((a, b) => b.at - a.at);

    out.lastProfile = normalizeTikTokUsername(
      profilesByActivity[0]?.profile?.username || ''
    );
  }

  return out;
}

function normalizeAccount(raw = {}) {
  return {
    id: String(raw.id || randomId()),
    username: normalizeAccountUsername(raw.username || "user"),
    email: normalizeEmail(raw.email || ""),
    displayName: cleanText(raw.displayName || raw.username || "User", 32),
    passwordSalt: String(raw.passwordSalt || ""),
    passwordHash: String(raw.passwordHash || ""),
    overlayKey: String(raw.overlayKey || randomOverlayKey()),
    createdAt: Number(raw.createdAt) || Date.now(),
    settings: { ...defaultSettings(), ...(raw.settings && typeof raw.settings === "object" ? raw.settings : {}) },
    stats: normalizeStats(raw.stats || {})
  };
}

function normalizeStore(raw = {}) {
  const out = defaultStore();
  out.legacyStats = raw.legacyStats && typeof raw.legacyStats === "object" ? normalizeStats(raw.legacyStats) : null;
  const accounts = raw.accounts && typeof raw.accounts === "object" ? raw.accounts : {};
  for (const [id, value] of Object.entries(accounts)) {
    const account = normalizeAccount({ ...value, id });
    out.accounts[account.id] = account;
  }
  return out;
}

function loadLocalStore() {
  try {
    if (fs.existsSync(storePath)) return normalizeStore(JSON.parse(fs.readFileSync(storePath, "utf8")));
  } catch (err) {
    console.error("[store] local load failed:", err);
  }
  const fresh = defaultStore();
  try {
    if (fs.existsSync(legacyStatsPath)) fresh.legacyStats = normalizeStats(JSON.parse(fs.readFileSync(legacyStatsPath, "utf8")));
  } catch {}
  return fresh;
}

let store = loadLocalStore();
let remoteSaveTimer = null;

function sessionAccountIdFromCookieHeader(header = "") {
  const token = parseCookies(header)[SESSION_COOKIE] || "";
  const accountId = verifySessionToken(token);
  if (!accountId || !store.accounts[accountId]) return null;
  return accountId;
}

function sessionAccountFromRequest(req) {
  const id = sessionAccountIdFromCookieHeader(req.headers.cookie || "");
  return id ? store.accounts[id] : null;
}

function saveStore() {
  try {
    fs.writeFileSync(storePath, JSON.stringify(store, null, 2), "utf8");
  } catch (err) {
    console.error("[store] local save failed:", err);
  }
  if (!supabase) return;
  clearTimeout(remoteSaveTimer);
  remoteSaveTimer = setTimeout(async () => {
    try {
      const { error } = await supabase.from("app_state").upsert({
        id: "giftgavel_store_v23",
        value: store,
        updated_at: new Date().toISOString()
      });
      if (error) console.error("[store] Supabase save failed:", error.message);
    } catch (err) {
      console.error("[store] Supabase save failed:", err);
    }
  }, 500);
}

async function hydrateStoreFromSupabase() {
  if (!supabase) return;
  try {
    const { data, error } = await supabase.from("app_state").select("value").eq("id", "giftgavel_store_v23").maybeSingle();
    if (error) {
      console.error("[store] Supabase load failed:", error.message);
      return;
    }
    if (data?.value && typeof data.value === "object") {
      store = normalizeStore(data.value);
      fs.writeFileSync(storePath, JSON.stringify(store, null, 2), "utf8");
      console.log("[store] Loaded V23 account store from Supabase.");
      return;
    }
    if (Object.keys(store.accounts).length) {
      console.log("[store] Supabase is empty; migrating current local GiftGavel store.");
      saveStore();
      return;
    }

    const legacy = await supabase.from("app_state").select("value").eq("id", "auction_stats").maybeSingle();
    if (!legacy.error && legacy.data?.value && !Object.keys(store.accounts).length) {
      store.legacyStats = normalizeStats(legacy.data.value);
      saveStore();
    }
  } catch (err) {
    console.error("[store] Supabase load failed:", err);
  }
}

function getTikTokStats(account, username = "", create = true) {
  const key = profileKey(username);
  if (!key) return null;
  if (!account.stats.profiles[key] && create) account.stats.profiles[key] = defaultTikTokProfile(username);
  return account.stats.profiles[key] || null;
}

function findAccountByUsername(username) {
  const normalized = normalizeAccountUsername(username);
  return Object.values(store.accounts).find(account => account.username === normalized) || null;
}

function findAccountByEmail(email) {
  const normalized = normalizeEmail(email);
  if (!normalized) return null;
  return Object.values(store.accounts).find(account => account.email === normalized) || null;
}

function findAccountByLogin(value) {
  const raw = String(value || "").trim();
  return raw.includes("@") ? findAccountByEmail(raw) : findAccountByUsername(raw);
}

function findAccountByOverlayKey(key) {
  const requested = String(key || "");
  return Object.values(store.accounts).find(account => account.overlayKey === requested) || null;
}

function hashPassword(password, salt = crypto.randomBytes(16).toString("hex")) {
  const hash = crypto.scryptSync(String(password), salt, 64).toString("hex");
  return { salt, hash };
}

function passwordMatches(password, account) {
  try {
    const value = String(password ?? "");
    if (!value || value.length > MAX_PASSWORD_LENGTH) return false;
    const hash = crypto.scryptSync(value, account.passwordSalt, 64).toString("hex");
    return timingSafeStringEqual(hash, account.passwordHash);
  } catch {
    return false;
  }
}

function createAccount(username, email, password) {
  const normalized = normalizeAccountUsername(username);
  const normalizedEmail = normalizeEmail(email);
  if (normalized.length < 3) throw new Error("Username must be at least 3 characters.");
  if (!normalizedEmail) throw new Error("Enter a valid email address.");
  const passwordValue = String(password ?? "");
  if (passwordValue.length < 8) throw new Error("Password must be at least 8 characters.");
  if (passwordValue.length > MAX_PASSWORD_LENGTH) throw new Error(`Password must be ${MAX_PASSWORD_LENGTH} characters or fewer.`);
  if (findAccountByUsername(normalized)) throw new Error("That GiftGavel username is already taken.");
  if (findAccountByEmail(normalizedEmail)) throw new Error("That email is already connected to a GiftGavel account.");
  const { salt, hash } = hashPassword(passwordValue);
  const account = normalizeAccount({
    id: randomId(12),
    username: normalized,
    email: normalizedEmail,
    displayName: cleanText(username, 32) || normalized,
    passwordSalt: salt,
    passwordHash: hash,
    overlayKey: randomOverlayKey(),
    createdAt: Date.now(),
    settings: defaultSettings(),
    stats: store.legacyStats || defaultStats()
  });
  if (store.legacyStats) store.legacyStats = null;
  store.accounts[account.id] = account;
  saveStore();
  return account;
}

/* ---------------- License foundation (V36) ---------------- */

async function licenseStatusForAccount(account) {
  if (!supabase) return { configured: false, active: false, code: "supabase_not_configured" };

  const activation = await supabase
    .from("license_activations")
    .select("license_id, activated_at")
    .eq("account_id", account.id)
    .is("revoked_at", null)
    .maybeSingle();

  if (activation.error) {
    // The license schema is intentionally optional until licensing is enabled.
    if (/does not exist|schema cache/i.test(String(activation.error.message || ""))) {
      return { configured: false, active: false, code: "license_schema_not_installed" };
    }
    throw new Error(`License status failed: ${activation.error.message}`);
  }

  if (!activation.data) return { configured: true, active: false, code: "unlicensed" };

  const license = await supabase
    .from("license_keys")
    .select("key_prefix, plan, status, expires_at")
    .eq("id", activation.data.license_id)
    .maybeSingle();

  if (license.error) throw new Error(`License lookup failed: ${license.error.message}`);
  if (!license.data) return { configured: true, active: false, code: "license_missing" };

  const expired = Boolean(license.data.expires_at && Date.parse(license.data.expires_at) <= Date.now());
  const active = license.data.status === "active" && !expired;
  return {
    configured: true,
    active,
    code: active ? "active" : (expired ? "expired" : String(license.data.status || "inactive")),
    plan: String(license.data.plan || "standard"),
    keyPrefix: String(license.data.key_prefix || ""),
    expiresAt: license.data.expires_at || null,
    activatedAt: activation.data.activated_at || null
  };
}

function isLicenseBypassAccount(account) {
  return Boolean(account && LICENSE_BYPASS_USERS.has(String(account.username || "").toLowerCase()));
}

async function effectiveLicenseStatus(account) {
  if (isLicenseBypassAccount(account)) {
    return { configured: true, active: true, bypassed: true, code: "owner_bypass", plan: "owner", keyPrefix: "OWNER" };
  }
  if (!LICENSE_ENFORCEMENT) {
    return { configured: true, active: true, bypassed: true, code: "enforcement_disabled", plan: "development", keyPrefix: "DEV" };
  }
  return licenseStatusForAccount(account);
}

async function accountHasAppAccess(account) {
  const status = await effectiveLicenseStatus(account);
  return Boolean(status?.active);
}

async function redeemLicenseForAccount(account, rawKey) {
  if (!supabase) throw new Error("Supabase is not configured.");
  const normalized = normalizeLicenseKey(rawKey);
  if (normalized.length < 18) throw new Error("Enter a valid GiftGavel license key.");
  const hash = licenseKeyHash(normalized);

  const { data, error } = await supabase.rpc("redeem_giftgavel_license", {
    p_account_id: account.id,
    p_key_hash: hash
  });
  if (error) {
    if (/does not exist|schema cache/i.test(String(error.message || ""))) {
      throw new Error("The GiftGavel license schema has not been installed yet.");
    }
    throw new Error(error.message || "Could not redeem license key.");
  }

  const result = Array.isArray(data) ? data[0] : data;
  if (!result?.ok) {
    const messages = {
      invalid_key: "That license key is invalid.",
      revoked: "That license key has been revoked.",
      expired: "That license key has expired.",
      fully_activated: "That license key is already assigned to the maximum number of accounts.",
      account_has_license: "This GiftGavel account already has another active license."
    };
    throw new Error(messages[result?.code] || "Could not redeem license key.");
  }

  return {
    ok: true,
    code: result.code || "activated",
    plan: result.plan || "standard",
    keyPrefix: result.key_prefix || "",
    expiresAt: result.expires_at || null
  };
}



/* ---------------- V39 paid licensing / Stripe / admin ---------------- */

function generatePlainLicenseKey() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const segment = (length = 5) => {
    const bytes = crypto.randomBytes(length);
    let out = "";
    for (let i = 0; i < length; i += 1) out += alphabet[bytes[i] % alphabet.length];
    return out;
  };
  return `GG-${segment()}-${segment()}-${segment()}-${segment()}`;
}

async function createLicenseRecord({
  plan = "standard",
  maxAccounts = 1,
  days = null,
  purchaseSource = "manual",
  metadata = {},
  stripeCheckoutSessionId = null,
  stripeCustomerId = null,
  stripePaymentIntentId = null
} = {}) {
  if (!supabase) throw new Error("Supabase is not configured.");
  const plaintext = generatePlainLicenseKey();
  const normalized = normalizeLicenseKey(plaintext);
  const keyHash = licenseKeyHash(normalized);
  const keyPrefix = plaintext.split("-").slice(0, 2).join("-");
  const expiresAt = days ? new Date(Date.now() + Math.max(1, Number(days) || 1) * 86400000).toISOString() : null;
  const row = {
    key_hash: keyHash,
    key_prefix: keyPrefix,
    plan: cleanText(plan, 40).toLowerCase() || "standard",
    max_accounts: safeInt(maxAccounts, 1, 1, 1000),
    expires_at: expiresAt,
    purchase_source: cleanText(purchaseSource, 30).toLowerCase() || "manual",
    stripe_checkout_session_id: stripeCheckoutSessionId || null,
    stripe_customer_id: stripeCustomerId || null,
    stripe_payment_intent_id: stripePaymentIntentId || null,
    metadata: metadata && typeof metadata === "object" ? metadata : {}
  };
  const { data, error } = await supabase.from("license_keys").insert(row).select("id,key_prefix,plan,status,max_accounts,expires_at,purchase_source,created_at").single();
  if (error) throw new Error(`Could not create license: ${error.message}`);
  return { plaintext, keyHash, ...data };
}

async function createLicenseBatch({ count = 1, plan = "standard", maxAccounts = 1, days = null, note = "", purchaseSource = "manual" } = {}) {
  if (!supabase) throw new Error("Supabase is not configured.");
  const amount = safeInt(count, 1, 1, 100);
  const batchId = `batch_${randomId(6)}`;
  const expiresAt = days ? new Date(Date.now() + Math.max(1, Number(days) || 1) * 86400000).toISOString() : null;
  const plaintext = [];
  const rows = [];
  for (let i = 0; i < amount; i += 1) {
    const key = generatePlainLicenseKey();
    plaintext.push(key);
    rows.push({
      key_hash: licenseKeyHash(key),
      key_prefix: key.split("-").slice(0, 2).join("-"),
      plan: cleanText(plan, 40).toLowerCase() || "standard",
      max_accounts: safeInt(maxAccounts, 1, 1, 1000),
      expires_at: expiresAt,
      purchase_source: cleanText(purchaseSource, 30).toLowerCase() || "manual",
      metadata: { batch_id: batchId, note: cleanText(note, 120), generated_by: "giftgavel-admin" }
    });
  }
  const { data, error } = await supabase.from("license_keys").insert(rows).select("id,key_hash,key_prefix,plan,status,max_accounts,expires_at,purchase_source,created_at,metadata");
  if (error) throw new Error(`Could not create license batch: ${error.message}`);
  const byHash = new Map((data || []).map(row => [row.key_hash, row]));
  const licenses = plaintext.map(key => ({ key, ...(byHash.get(licenseKeyHash(key)) || {}) }));
  return { batchId, licenses };
}

function verifyStripeWebhook(rawBody, signatureHeader) {
  if (!Buffer.isBuffer(rawBody)) throw new Error("Stripe webhook body was not raw.");
  const parts = String(signatureHeader || "").split(",").map(part => part.trim());
  const timestamp = parts.find(part => part.startsWith("t="))?.slice(2) || "";
  const signatures = parts.filter(part => part.startsWith("v1=")).map(part => part.slice(3));
  if (!timestamp || !signatures.length) throw new Error("Missing Stripe signature.");
  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || Math.abs(Date.now() / 1000 - ts) > 300) throw new Error("Stripe signature timestamp is outside tolerance.");
  const signed = `${timestamp}.${rawBody.toString("utf8")}`;
  const expected = crypto.createHmac("sha256", STRIPE_WEBHOOK_SECRET).update(signed).digest("hex");
  if (!signatures.some(sig => timingSafeStringEqual(sig, expected))) throw new Error("Invalid Stripe webhook signature.");
  const event = JSON.parse(rawBody.toString("utf8"));
  if (!event || typeof event !== "object") throw new Error("Invalid Stripe webhook payload.");
  return event;
}

async function createStripeCheckoutSession(account, req) {
  if (!STRIPE_SECRET_KEY || !STRIPE_PRICE_ID || !STRIPE_WEBHOOK_SECRET) {
    throw new Error("Stripe Checkout is not configured yet.");
  }
  const requestOrigin = `${isSecureRequest(req) ? "https" : "http"}://${req.get("host")}`;
  const origin = PUBLIC_BASE_URL || requestOrigin;
  const body = new URLSearchParams();
  body.set("mode", "payment");
  body.set("payment_method_types[0]", "card");
  body.set("line_items[0][price]", STRIPE_PRICE_ID);
  body.set("line_items[0][quantity]", "1");
  body.set("success_url", `${origin}/license?checkout=success`);
  body.set("cancel_url", `${origin}/license?checkout=cancel`);
  body.set("client_reference_id", account.id);
  body.set("metadata[account_id]", account.id);
  body.set("metadata[giftgavel_plan]", GIFTGAVEL_LICENSE_PLAN);
  body.set("metadata[product]", "giftgavel");
  body.set("allow_promotion_codes", "true");
  if (account.email) body.set("customer_email", account.email);

  const response = await fetch("https://api.stripe.com/v1/checkout/sessions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${STRIPE_SECRET_KEY}`,
      "Content-Type": "application/x-www-form-urlencoded",
      "Idempotency-Key": crypto.createHash("sha256").update(`giftgavel-checkout:${account.id}:${STRIPE_PRICE_ID}:${Math.floor(Date.now() / 600000)}`).digest("hex")
    },
    body
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data?.url) throw new Error(cleanText(data?.error?.message || "Stripe could not create checkout.", 180));
  return data;
}

async function handleStripeCheckoutCompleted(session, eventId = "") {
  if (!supabase) throw new Error("Supabase is not configured.");
  if (session?.payment_status && session.payment_status !== "paid") return;
  const accountId = cleanText(session?.metadata?.account_id || session?.client_reference_id || "", 80);
  const account = store.accounts[accountId];
  if (!account) throw new Error("GiftGavel account for Stripe checkout was not found.");
  const checkoutId = cleanText(session?.id || "", 120);
  if (!checkoutId) throw new Error("Stripe checkout ID missing.");

  const existing = await supabase.from("license_keys").select("id,status").eq("stripe_checkout_session_id", checkoutId).maybeSingle();
  if (existing.error && !/does not exist|schema cache/i.test(String(existing.error.message || ""))) {
    throw new Error(existing.error.message);
  }
  if (existing.data?.id) return;

  const plaintext = generatePlainLicenseKey();
  const keyHash = licenseKeyHash(plaintext);
  const keyPrefix = plaintext.split("-").slice(0, 2).join("-");
  const metadata = {
    stripe_event_id: eventId || null,
    stripe_checkout_session_id: checkoutId,
    auto_activated: true
  };

  const { data, error } = await supabase.rpc("grant_giftgavel_paid_license", {
    p_account_id: account.id,
    p_key_hash: keyHash,
    p_key_prefix: keyPrefix,
    p_plan: cleanText(session?.metadata?.giftgavel_plan || GIFTGAVEL_LICENSE_PLAN, 40).toLowerCase() || "standard",
    p_checkout_session_id: checkoutId,
    p_customer_id: typeof session?.customer === "string" ? session.customer : null,
    p_payment_intent_id: typeof session?.payment_intent === "string" ? session.payment_intent : null,
    p_amount_total: Number(session?.amount_total) || 0,
    p_currency: cleanText(session?.currency || "usd", 10).toLowerCase(),
    p_metadata: metadata
  });
  if (error) {
    if (/does not exist|schema cache/i.test(String(error.message || ""))) {
      throw new Error("Run the Supabase license SQL before accepting Stripe payments.");
    }
    throw new Error(error.message);
  }
  console.log(`[license] Stripe checkout ${checkoutId} activated for @${account.username}.`);
  return data;
}

async function revokeStripeLicenseByPaymentIntent(paymentIntentId, reason = "refunded") {
  if (!supabase || !paymentIntentId) return;
  const paymentIntent = cleanText(paymentIntentId, 120);
  const { data: licenses, error } = await supabase
    .from("license_keys")
    .select("id")
    .eq("stripe_payment_intent_id", paymentIntent);
  if (error) throw new Error(error.message);
  const ids = (licenses || []).map(item => item.id).filter(Boolean);
  if (!ids.length) return;
  const now = new Date().toISOString();
  const revoke = await supabase.from("license_keys").update({ status: "revoked", updated_at: now }).in("id", ids);
  if (revoke.error) throw new Error(revoke.error.message);
  const payment = await supabase.from("license_payments").update({ status: cleanText(reason, 20) || "refunded" }).in("license_id", ids);
  if (payment.error) console.error("[stripe] payment status update failed:", payment.error.message);
  console.log(`[license] Revoked ${ids.length} Stripe license(s): ${reason}.`);
}

function isAdminUser(account) {
  return Boolean(account && ADMIN_USERS.has(String(account.username || "").toLowerCase()));
}
function makeAdminToken(account) {
  const expiresAt = Date.now() + 4 * 60 * 60 * 1000;
  const nonce = crypto.randomBytes(16).toString("base64url");
  const body = `${account.id}.${expiresAt}.${nonce}`;
  const sig = crypto.createHmac("sha256", `${SESSION_SECRET}:${ADMIN_PANEL_KEY}`).update(body).digest("base64url");
  return `${body}.${sig}`;
}
function verifyAdminToken(token = "") {
  if (!ADMIN_PANEL_KEY) return null;
  const parts = String(token).split(".");
  if (parts.length !== 4) return null;
  const [accountId, expiresRaw, nonce, sig] = parts;
  const account = store.accounts[accountId];
  const expiresAt = Number(expiresRaw);
  if (!account || !isAdminUser(account) || !nonce || !Number.isFinite(expiresAt) || Date.now() > expiresAt) return null;
  const body = `${accountId}.${expiresRaw}.${nonce}`;
  const expected = crypto.createHmac("sha256", `${SESSION_SECRET}:${ADMIN_PANEL_KEY}`).update(body).digest("base64url");
  return timingSafeStringEqual(sig, expected) ? account : null;
}
function isAdminRequest(req) {
  const signedIn = sessionAccountFromRequest(req);
  if (!signedIn || !isAdminUser(signedIn)) return false;
  const token = parseCookies(req.headers.cookie || "")[ADMIN_COOKIE] || "";
  const adminAccount = verifyAdminToken(token);
  return Boolean(adminAccount && adminAccount.id === signedIn.id);
}
function adminCsrfForRequest(req) {
  const token = parseCookies(req.headers.cookie || "")[ADMIN_COOKIE] || "";
  if (!verifyAdminToken(token)) return "";
  return crypto.createHmac("sha256", `${SESSION_SECRET}:admin-csrf`).update(token).digest("base64url");
}
function adminMutationAllowed(req) {
  const expected = adminCsrfForRequest(req);
  const supplied = String(req.get("x-giftgavel-admin-csrf") || "");
  return Boolean(expected && supplied && sameOriginRequest(req) && timingSafeStringEqual(expected, supplied));
}
function adminKeyMatches(value = "") {
  return Boolean(ADMIN_PANEL_KEY) && timingSafeStringEqual(String(value), ADMIN_PANEL_KEY);
}

async function adminLicenseSnapshot() {
  if (!supabase) throw new Error("Supabase is not configured.");
  const [keysRes, actsRes, payRes] = await Promise.all([
    supabase.from("license_keys").select("id,key_prefix,plan,status,max_accounts,expires_at,purchase_source,created_at,stripe_checkout_session_id,metadata").order("created_at", { ascending: false }).limit(2000),
    supabase.from("license_activations").select("id,license_id,account_id,activated_at,revoked_at").order("activated_at", { ascending: false }).limit(4000),
    supabase.from("license_payments").select("id,checkout_session_id,account_id,status,amount_total,currency,created_at").order("created_at", { ascending: false }).limit(2000)
  ]);
  for (const result of [keysRes, actsRes, payRes]) {
    if (result.error) throw new Error(result.error.message);
  }
  const activations = actsRes.data || [];
  const accountById = new Map(Object.values(store.accounts).map(account => [account.id, account]));
  const activeActivationByLicense = new Map();
  for (const activation of activations) {
    if (!activation.revoked_at && !activeActivationByLicense.has(activation.license_id)) activeActivationByLicense.set(activation.license_id, activation);
  }
  const licenses = (keysRes.data || []).map(key => {
    const activation = activeActivationByLicense.get(key.id);
    const account = activation ? accountById.get(activation.account_id) : null;
    return {
      id: key.id,
      keyPrefix: key.key_prefix,
      plan: key.plan,
      status: key.status,
      maxAccounts: key.max_accounts,
      expiresAt: key.expires_at,
      purchaseSource: key.purchase_source || (key.stripe_checkout_session_id ? "stripe" : "manual"),
      createdAt: key.created_at,
      accountId: activation?.account_id || null,
      accountUsername: account?.username || null,
      accountEmail: account?.email || null,
      activatedAt: activation?.activated_at || null,
      note: cleanText(key.metadata?.note || "", 120),
      batchId: cleanText(key.metadata?.batch_id || "", 40)
    };
  });
  return {
    licenses,
    summary: {
      keys: licenses.length,
      active: licenses.filter(item => item.status === "active" && (!item.expiresAt || Date.parse(item.expiresAt) > Date.now())).length,
      activations: activations.filter(item => !item.revoked_at).length,
      paid: (payRes.data || []).filter(item => item.status === "paid").length
    }
  };
}

/* ---------------- Per-account runtime ---------------- */

function defaultAuctionState(settings = {}) {
  const merged = { ...defaultSettings(), ...settings };
  return {
    connection: {
      username: "",
      status: "disconnected",
      roomId: "",
      message: "Not connected",
      cooldownUntil: 0
    },
    auction: {
      title: cleanText(merged.title, 40) || "LIVE AUCTION",
      durationSec: safeInt(merged.durationSec, 60, 5, 86400),
      minGiftCoins: safeInt(merged.minGiftCoins, 0, 0, 10000000),
      snipeSec: safeInt(merged.snipeSec, 25, 0, 600),
      vouchesEnabled: Boolean(merged.vouchesEnabled),
      vouchesCount: safeInt(merged.vouchesCount, 0, 0, 999999999),
      running: false,
      paused: false,
      ended: false,
      endAt: null,
      remainingMs: safeInt(merged.durationSec, 60, 5, 86400) * 1000,
      winner: null,
      phase: "idle",
      snipeActive: false,
      enteredSnipeAt: null,
      tieOvertime: false
    },
    participants: {},
    lastGift: null
  };
}

const runtimes = new Map();

function runtimeFor(account) {
  if (!runtimes.has(account.id)) {
    const state = defaultAuctionState(account.settings);
    const savedTikTok = normalizeTikTokUsername(
      account.stats.lastProfile || account.stats.current?.username || ''
    );

    if (savedTikTok) {
      state.connection.username = savedTikTok;
      state.connection.message = `Saved @${savedTikTok} · history loaded`;
      account.stats.lastProfile = savedTikTok;
      getTikTokStats(account, savedTikTok, true);
    }

    // A Render restart cannot preserve the live socket itself. Keep the
    // current session's coins so reconnecting to the same room can continue it,
    // but never show stale viewers/connected state while the socket is offline.
    if (account.stats.current) {
      account.stats.current.connected = false;
      account.stats.current.currentViewers = 0;
    }

    runtimes.set(account.id, {
      accountId: account.id,
      state,
      liveClient: null,
      giftTracker: new GiftStreakTracker(),
      manualDisconnect: false,
      connectGeneration: 0,
      lastConnectAttemptAt: 0,
      reachSequence: 0,
      viewerPollTimer: null,
      recentMessageIds: new Map(),
      manualProfiles: new Map(),
      autoTie: {
        enabled: false,
        profileKey: "",
        profile: null,
        overtimeMs: 25000
      },
      roulette: {
        running: false,
        paused: false,
        ended: false,
        spinning: false,
        spinSeq: 0,
        lastSpin: null,
        winner: null,
        forceWinner: null,
        coinsPerEntry: safeInt(account.settings.rouletteCoinsPerEntry, 10, 1, 1000000),
        roundSec: safeInt(account.settings.rouletteRoundSec, 15, 3, 300),
        roundEndAt: null,
        remainingMs: safeInt(account.settings.rouletteRoundSec, 15, 3, 300) * 1000,
        roundNumber: 0,
        users: {}
      }
    });
  }
  return runtimes.get(account.id);
}

function accountRoom(accountId) {
  return `account:${accountId}`;
}

function selectedTikTokUsername(account, runtime) {
  return (
    normalizeTikTokUsername(runtime.state.connection.username) ||
    normalizeTikTokUsername(account.stats.current?.username) ||
    normalizeTikTokUsername(account.stats.lastProfile)
  );
}

function finalizePreviousSession(account, reason = "ended") {
  if (!account.stats.current) return;
  const completed = {
    ...account.stats.current,
    endedAt: Date.now(),
    reason,
    connected: false,
    currentViewers: 0
  };
  const profile = getTikTokStats(account, completed.username, true);
  profile.lives.unshift(completed);
  profile.lives = profile.lives.slice(0, 250);
  account.stats.lastProfile = completed.username || account.stats.lastProfile;
  account.stats.current = null;
  saveStore();
}

function ensureCurrentSession(account, roomId, username) {
  roomId = String(roomId || "");
  username = normalizeTikTokUsername(username);
  if (
    account.stats.current &&
    account.stats.current.roomId === roomId &&
    profileKey(account.stats.current.username) === profileKey(username)
  ) {
    account.stats.current.connected = true;
    account.stats.current.lastSeenAt = Date.now();
    account.stats.lastProfile = username || account.stats.lastProfile;
    getTikTokStats(account, username, true);
    saveStore();
    return;
  }
  if (account.stats.current) finalizePreviousSession(account, "new_live_detected");
  account.stats.current = {
    id: `${roomId || "room"}-${Date.now()}`,
    roomId,
    username,
    startedAt: Date.now(),
    endedAt: null,
    lastSeenAt: Date.now(),
    connected: true,
    currentViewers: 0,
    peakViewers: 0,
    realCoins: 0,
    realGifts: 0,
    eventTracked: true
  };
  account.stats.lastProfile = username || account.stats.lastProfile;
  getTikTokStats(account, username, true);
  saveStore();
}

function updateViewerStats(account, count) {
  const n = Number(count);
  if (!Number.isFinite(n) || !account.stats.current) return;
  const value = Math.max(0, Math.round(n));
  account.stats.current.currentViewers = value;
  account.stats.current.peakViewers = Math.max(Number(account.stats.current.peakViewers) || 0, value);
  account.stats.current.viewerUpdatedAt = Date.now();
  account.stats.current.lastSeenAt = Date.now();
  saveStore();
}

function extractViewerCount(data) {
  const candidates = [
    data?.viewerCount, data?.viewer_count, data?.viewer_count_display,
    data?.totalUser, data?.total_user, data?.totalUsers, data?.total_users,
    data?.userCount, data?.user_count, data?.memberCount, data?.member_count,
    data?.stats?.viewerCount, data?.stats?.viewer_count,
    data?.stats?.userCount, data?.stats?.user_count,
    data?.stats?.totalUser, data?.stats?.total_user,
    data?.room?.viewerCount, data?.room?.viewer_count,
    data?.room?.userCount, data?.room?.user_count,
    data?.room?.memberCount, data?.room?.member_count,
    data?.room?.stats?.viewerCount, data?.room?.stats?.viewer_count,
    data?.room?.stats?.userCount, data?.room?.stats?.user_count,
    data?.room?.stats?.totalUser, data?.room?.stats?.total_user,
    data?.roomInfo?.viewerCount, data?.roomInfo?.viewer_count,
    data?.roomInfo?.userCount, data?.roomInfo?.user_count,
    data?.roomInfo?.stats?.viewerCount, data?.roomInfo?.stats?.viewer_count,
    data?.liveRoom?.viewerCount, data?.liveRoom?.viewer_count,
    data?.liveRoom?.userCount, data?.liveRoom?.user_count
  ];
  for (const candidate of candidates) {
    const n = Number(candidate);
    if (Number.isFinite(n)) return Math.max(0, Math.round(n));
  }
  return null;
}

function addRealGiftStats(account, coins, giftCount) {
  coins = Math.max(0, Number(coins) || 0);
  giftCount = Math.max(0, Number(giftCount) || 0);
  if (coins <= 0) return;
  const username = normalizeTikTokUsername(account.stats.current?.username) || normalizeTikTokUsername(account.stats.lastProfile);
  const profile = getTikTokStats(account, username, Boolean(username));
  if (profile) {
    profile.totalRealCoins += coins;
    profile.totalRealGifts += giftCount;
    profile.coinEvents.push({ at: Date.now(), coins, gifts: giftCount });
    profile.coinEvents = profile.coinEvents.slice(-20000);
    account.stats.lastProfile = profile.username || username;
  }
  if (account.stats.current) {
    account.stats.current.realCoins = (Number(account.stats.current.realCoins) || 0) + coins;
    account.stats.current.realGifts = (Number(account.stats.current.realGifts) || 0) + giftCount;
    account.stats.current.eventTracked = true;
    account.stats.current.lastSeenAt = Date.now();
  }
  saveStore();
}

/* ---------------- Analytics ---------------- */

function trackedCoinRecords(account, runtime, username) {
  const profile = getTikTokStats(account, username, false);
  if (!profile) return [];
  const records = profile.coinEvents.map(event => ({
    at: Number(event.at) || 0,
    coins: Math.max(0, Number(event.coins) || 0),
    gifts: Math.max(0, Number(event.gifts) || 0)
  }));
  for (const live of profile.lives) {
    if (live?.eventTracked) continue;
    const at = Number(live?.startedAt) || 0;
    const coins = Math.max(0, Number(live?.realCoins) || 0);
    if (at && coins) records.push({
      at,
      coins,
      gifts: Math.max(0, Number(live?.realGifts) || 0),
      legacy: true
    });
  }
  const current = account.stats.current;
  if (
    current &&
    profileKey(current.username) === profileKey(username) &&
    !current.eventTracked &&
    Number(current.realCoins) > 0
  ) {
    records.push({
      at: Number(current.startedAt) || Date.now(),
      coins: Math.max(0, Number(current.realCoins) || 0),
      gifts: Math.max(0, Number(current.realGifts) || 0),
      legacy: true
    });
  }
  return records.filter(record => record.at > 0 && record.coins > 0).sort((a, b) => a.at - b.at);
}

function summarizeWindow(records, windowMs, now = Date.now()) {
  const cutoff = now - windowMs;
  const matching = records.filter(record => record.at >= cutoff);
  return {
    coins: matching.reduce((sum, record) => sum + record.coins, 0),
    gifts: matching.reduce((sum, record) => sum + record.gifts, 0)
  };
}

function bestRollingWindow(records, windowMs) {
  if (!records.length) return 0;
  let left = 0;
  let sum = 0;
  let best = 0;
  for (let right = 0; right < records.length; right++) {
    sum += records[right].coins;
    while (left <= right && records[right].at - records[left].at >= windowMs) {
      sum -= records[left].coins;
      left += 1;
    }
    best = Math.max(best, sum);
  }
  return best;
}

function makeBuckets(records, startAt, endAt, bucketMs) {
  const bucketCount = Math.max(1, Math.ceil((endAt - startAt) / bucketMs));
  const buckets = Array.from({ length: bucketCount }, (_, index) => {
    const start = startAt + index * bucketMs;
    return { startAt: start, endAt: Math.min(endAt, start + bucketMs), coins: 0, gifts: 0 };
  });
  for (const record of records) {
    if (record.at < startAt || record.at > endAt) continue;
    const index = Math.min(buckets.length - 1, Math.max(0, Math.floor((record.at - startAt) / bucketMs)));
    buckets[index].coins += record.coins;
    buckets[index].gifts += record.gifts;
  }
  return buckets;
}

function chartRanges(records) {
  const now = Date.now();
  const hour = 60 * 60 * 1000;
  const day = 24 * hour;
  const oneDay = makeBuckets(records, now - day, now, hour);
  const sevenDay = makeBuckets(records, now - 7 * day, now, day);
  const thirtyDay = makeBuckets(records, now - 30 * day, now, day);
  const firstAt = records[0]?.at || now - 7 * day;
  const span = Math.max(day, now - firstAt);
  let allBucket = day;
  if (span > 365 * day) allBucket = 30 * day;
  else if (span > 45 * day) allBucket = 7 * day;
  let allStart = firstAt;
  if (Math.ceil((now - allStart) / allBucket) > 72) allBucket = Math.ceil(span / 72);
  return {
    "1d": oneDay,
    "7d": sevenDay,
    "30d": thirtyDay,
    all: makeBuckets(records, allStart, now, allBucket)
  };
}

function overviewState(account, runtime) {
  const username = selectedTikTokUsername(account, runtime);
  const profile = getTikTokStats(account, username, false);
  const rate = CREATOR_ESTIMATE_LOW;
  const rateHigh = CREATOR_ESTIMATE_HIGH;
  const current = account.stats.current && profileKey(account.stats.current.username) === profileKey(username)
    ? account.stats.current
    : null;
  const records = trackedCoinRecords(account, runtime, username);
  const now = Date.now();
  const day = 24 * 60 * 60 * 1000;
  const daily = summarizeWindow(records, day, now);
  const weekly = summarizeWindow(records, 7 * day, now);
  const monthly = summarizeWindow(records, 30 * day, now);
  daily.estimatedUsd = daily.coins * rate;
  daily.estimatedUsdHigh = daily.coins * rateHigh;
  weekly.estimatedUsd = weekly.coins * rate;
  weekly.estimatedUsdHigh = weekly.coins * rateHigh;
  monthly.estimatedUsd = monthly.coins * rate;
  monthly.estimatedUsdHigh = monthly.coins * rateHigh;
  const profileLives = profile?.lives || [];
  const trackedLives = profileLives.length + (current ? 1 : 0);
  const totalRealCoins = Number(profile?.totalRealCoins) || 0;
  const totalRealGifts = Number(profile?.totalRealGifts) || 0;
  const peakViewerValues = [
    ...profileLives.map(live => Number(live.peakViewers) || 0),
    ...(current ? [Number(current.peakViewers) || 0] : [])
  ];
  const liveCoinValues = [
    ...profileLives.map(live => Number(live.realCoins) || 0),
    ...(current ? [Number(current.realCoins) || 0] : [])
  ];
  const currentDurationMs = current?.startedAt ? Math.max(0, now - Number(current.startedAt)) : 0;
  const elapsedMinutes = currentDurationMs / 60000;
  const coinsPerMinute = elapsedMinutes > 0 ? (Number(current?.realCoins) || 0) / elapsedMinutes : 0;
  return {
    isLive: runtime.state.connection.status === "connected",
    username,
    roomId: current?.roomId || runtime.state.connection.roomId || "",
    currentViewers: Number(current?.currentViewers) || 0,
    viewerUpdatedAt: Number(current?.viewerUpdatedAt) || 0,
    peakViewers: Number(current?.peakViewers) || 0,
    bestPeakViewers: peakViewerValues.length ? Math.max(...peakViewerValues) : 0,
    currentLiveCoins: Number(current?.realCoins) || 0,
    currentLiveGifts: Number(current?.realGifts) || 0,
    currentDurationMs,
    coinsPerMinute,
    totalRealCoins,
    totalRealGifts,
    bestLiveCoins: liveCoinValues.length ? Math.max(...liveCoinValues) : 0,
    averageCoinsPerLive: trackedLives > 0 ? totalRealCoins / trackedLives : 0,
    trackedLives,
    currentStartedAt: current?.startedAt || null,
    usdPerCoin: rate,
    usdPerCoinLow: rate,
    usdPerCoinHigh: rateHigh,
    totalEstimatedUsd: totalRealCoins * rate,
    totalEstimatedUsdHigh: totalRealCoins * rateHigh,
    currentEstimatedUsd: (Number(current?.realCoins) || 0) * rate,
    currentEstimatedUsdHigh: (Number(current?.realCoins) || 0) * rateHigh,
    periods: {
      daily: { ...daily, best: bestRollingWindow(records, day) },
      weekly: { ...weekly, best: bestRollingWindow(records, 7 * day) },
      monthly: { ...monthly, best: bestRollingWindow(records, 30 * day) }
    },
    chartRanges: chartRanges(records),
    trackedProfileMessage: username
      ? (runtime.state.connection.status === "connected"
          ? `Tracking @${username}`
          : `@${username} history loaded · reconnect to resume`)
      : "Connect a TikTok username to start tracking."
  };
}

/* ---------------- Public state ---------------- */

function sortedParticipants(runtime) {
  return Object.values(runtime.state.participants)
    .sort((a, b) => {
      if (b.coins !== a.coins) return b.coins - a.coins;
      return a.firstReachedSeq - b.firstReachedSeq;
    })
    .map((participant, index) => ({ ...participant, rank: index + 1 }));
}

function publicState(account) {
  const runtime = runtimeFor(account);
  const participants = sortedParticipants(runtime);
  return {
    account: {
      username: account.username,
      displayName: account.displayName,
      overlayKey: account.overlayKey
    },
    connection: { ...runtime.state.connection },
    auction: { ...runtime.state.auction },
    participants,
    participantCount: participants.length,
    lastGift: runtime.state.lastGift,
    autoTie: {
      enabled: Boolean(runtime.autoTie.enabled),
      profile: runtime.autoTie.profile
        ? {
            uniqueId: runtime.autoTie.profile.uniqueId,
            nickname: runtime.autoTie.profile.nickname,
            avatar: runtime.autoTie.profile.avatar
          }
        : null,
      overtimeSeconds: Math.round(runtime.autoTie.overtimeMs / 1000)
    },
    roulette: roulettePublicState(runtime),
    overview: overviewState(account, runtime),
    hosting: { publicHostReady: true, supabaseEnabled: Boolean(supabase) }
  };
}

function emitState(account) {
  io.to(accountRoom(account.id)).emit("state", publicState(account));
}

/* ---------------- Roulette helpers ---------------- */

function rouletteUsers(runtime) {
  return Object.values(runtime.roulette.users)
    .filter(user => Number(user.entries) > 0)
    .sort((a, b) => {
      if (b.entries !== a.entries) return b.entries - a.entries;
      return String(a.uniqueId).localeCompare(String(b.uniqueId));
    });
}

function rouletteTotalEntries(runtime) {
  return rouletteUsers(runtime).reduce((sum, user) => sum + Math.max(0, Number(user.entries) || 0), 0);
}

function rouletteEntryTickets(runtime) {
  const tickets = [];
  for (const user of rouletteUsers(runtime)) {
    const count = Math.max(0, Number(user.entries) || 0);
    for (let index = 0; index < count; index++) {
      tickets.push({
        id: `${profileKey(user.uniqueId)}:${index + 1}`,
        uniqueId: user.uniqueId,
        nickname: user.nickname,
        avatar: user.avatar,
        ticketNumber: index + 1
      });
    }
  }
  return tickets;
}

function roulettePublicState(runtime) {
  const users = rouletteUsers(runtime);
  const entries = rouletteEntryTickets(runtime);
  return {
    running: Boolean(runtime.roulette.running),
    paused: Boolean(runtime.roulette.paused),
    ended: Boolean(runtime.roulette.ended),
    spinning: Boolean(runtime.roulette.spinning),
    coinsPerEntry: Number(runtime.roulette.coinsPerEntry) || 10,
    roundSec: Number(runtime.roulette.roundSec) || 15,
    roundEndAt: runtime.roulette.roundEndAt,
    remainingMs: Math.max(0, Number(runtime.roulette.remainingMs) || 0),
    roundNumber: Number(runtime.roulette.roundNumber) || 0,
    users: users.map(user => ({
      uniqueId: user.uniqueId,
      nickname: user.nickname,
      avatar: user.avatar,
      entries: Number(user.entries) || 0,
      remainderCoins: Number(user.remainderCoins) || 0
    })),
    entries,
    participantCount: users.length,
    entryCount: entries.length,
    lastSpin: runtime.roulette.lastSpin,
    winner: runtime.roulette.winner,
    forceWinner: runtime.roulette.forceWinner ? { ...runtime.roulette.forceWinner } : null
  };
}

function ensureRouletteUser(runtime, profile) {
  const key = profileKey(profile?.uniqueId);
  if (!key) return null;
  if (!runtime.roulette.users[key]) {
    runtime.roulette.users[key] = {
      uniqueId: profile.uniqueId,
      nickname: profile.nickname || profile.uniqueId,
      avatar: profile.avatar || "",
      entries: 0,
      remainderCoins: 0
    };
  }
  const user = runtime.roulette.users[key];
  user.nickname = profile.nickname || user.nickname;
  if (profile.avatar) user.avatar = profile.avatar;
  return user;
}

function addRouletteEntries(runtime, profile, entryCount) {
  const user = ensureRouletteUser(runtime, profile);
  if (!user) return 0;
  const add = safeInt(entryCount, 0, 0, MAX_ROULETTE_ENTRIES_PER_USER);
  if (!add) return 0;
  const before = Number(user.entries) || 0;
  user.entries = Math.min(MAX_ROULETTE_ENTRIES_PER_USER, before + add);
  return user.entries - before;
}

function addRouletteGiftCoins(runtime, profile, coins) {
  if (!runtime.roulette.running) return 0;
  const user = ensureRouletteUser(runtime, profile);
  if (!user) return 0;
  const amount = Math.max(0, Number(coins) || 0);
  const perEntry = Math.max(1, Number(runtime.roulette.coinsPerEntry) || 10);
  const combined = (Number(user.remainderCoins) || 0) + amount;
  const entries = Math.floor(combined / perEntry);
  user.remainderCoins = combined % perEntry;
  if (entries <= 0) return 0;
  const before = Number(user.entries) || 0;
  user.entries = Math.min(MAX_ROULETTE_ENTRIES_PER_USER, before + entries);
  return user.entries - before;
}

function rouletteEliminationTickets(runtime) {
  const forcedKey = profileKey(runtime.roulette.forceWinner?.uniqueId);
  return rouletteEntryTickets(runtime).filter(ticket => {
    if (!forcedKey || profileKey(ticket.uniqueId) !== forcedKey) return true;
    // Force Win reserves exactly one ticket. Extra entries can still be eliminated normally.
    return Number(ticket.ticketNumber) > 1;
  });
}

function pickRouletteEliminationTicket(runtime) {
  const tickets = rouletteEliminationTickets(runtime);
  if (!tickets.length) return null;
  return tickets[crypto.randomInt(tickets.length)];
}

function openRouletteJoinWindow(runtime) {
  runtime.roulette.running = true;
  runtime.roulette.paused = false;
  runtime.roulette.ended = false;
  runtime.roulette.spinning = false;
  runtime.roulette.roundNumber = Math.max(1, Number(runtime.roulette.roundNumber) || 0);
  runtime.roulette.roundEndAt = Date.now() + runtime.roulette.roundSec * 1000;
  runtime.roulette.remainingMs = runtime.roulette.roundSec * 1000;
}

function resetRoulette(runtime) {
  runtime.roulette.running = false;
  runtime.roulette.paused = false;
  runtime.roulette.ended = false;
  runtime.roulette.spinning = false;
  runtime.roulette.spinSeq = 0;
  runtime.roulette.lastSpin = null;
  runtime.roulette.winner = null;
  runtime.roulette.users = {};
  runtime.roulette.roundEndAt = null;
  runtime.roulette.remainingMs = runtime.roulette.roundSec * 1000;
  runtime.roulette.roundNumber = 0;
}

function stopRoulette(runtime) {
  runtime.roulette.running = false;
  runtime.roulette.paused = false;
  runtime.roulette.spinning = false;
  runtime.roulette.roundEndAt = null;
  runtime.roulette.remainingMs = runtime.roulette.roundSec * 1000;
}

function toggleRoulettePause(account, runtime) {
  const game = runtime.roulette;
  if (!game.running) throw new Error("Start Roulette first.");
  if (game.spinning) throw new Error("Wait for the current spin to finish.");

  if (!game.paused) {
    if (game.roundEndAt) game.remainingMs = Math.max(0, game.roundEndAt - Date.now());
    game.roundEndAt = null;
    game.paused = true;
  } else {
    game.paused = false;
    game.roundEndAt = Date.now() + Math.max(0, Number(game.remainingMs) || 0);
  }
  emitState(account);
  return game.paused;
}

function maybeFinishRoulette(account, runtime, { allowSingleUser = true } = {}) {
  const users = rouletteUsers(runtime);
  const totalEntries = rouletteTotalEntries(runtime);
  if (!allowSingleUser || users.length !== 1 || totalEntries < 1) return false;
  const winner = users[0];
  runtime.roulette.running = false;
  runtime.roulette.paused = false;
  runtime.roulette.ended = true;
  runtime.roulette.spinning = false;
  runtime.roulette.roundEndAt = null;
  runtime.roulette.remainingMs = 0;
  runtime.roulette.winner = {
    uniqueId: winner.uniqueId,
    nickname: winner.nickname,
    avatar: winner.avatar,
    entries: Number(winner.entries) || 0
  };
  emitState(account);
  return true;
}

function spinRoulette(account, runtime) {
  if (!runtime.roulette.running) throw new Error("Start Roulette first.");
  if (runtime.roulette.paused) throw new Error("Resume Roulette before spinning.");
  if (runtime.roulette.spinning) throw new Error("Roulette is already spinning.");
  const usersBefore = rouletteUsers(runtime);
  const totalEntriesBefore = rouletteTotalEntries(runtime);
  if (usersBefore.length < 2 || totalEntriesBefore < 2) {
    if (maybeFinishRoulette(account, runtime)) return null;
    throw new Error("Roulette needs at least 2 people.");
  }

  const target = pickRouletteEliminationTicket(runtime);
  if (!target) {
    if (maybeFinishRoulette(account, runtime)) return null;
    throw new Error("No eligible Roulette entry.");
  }
  const key = profileKey(target.uniqueId);
  const liveTarget = runtime.roulette.users[key];
  if (!liveTarget) throw new Error("Roulette target disappeared.");

  const beforeEntries = Number(liveTarget.entries) || 0;
  runtime.roulette.spinning = true;
  runtime.roulette.roundEndAt = null;
  runtime.roulette.remainingMs = 0;
  runtime.roulette.spinSeq += 1;
  runtime.roulette.lastSpin = {
    seq: runtime.roulette.spinSeq,
    at: Date.now(),
    target: {
      id: target.id,
      ticketNumber: target.ticketNumber,
      uniqueId: target.uniqueId,
      nickname: target.nickname,
      avatar: target.avatar
    },
    eliminated: true,
    eliminatedFromBoard: false,
    entriesBefore: beforeEntries,
    entriesAfter: Math.max(0, beforeEntries - 1)
  };
  emitState(account);

  setTimeout(() => {
    const currentAccount = store.accounts[runtime.accountId];
    if (!currentAccount || !runtime.roulette.running) return;

    const targetKey = profileKey(target.uniqueId);
    const currentTarget = runtime.roulette.users[targetKey];
    if (currentTarget) {
      const currentBefore = Math.max(0, Number(currentTarget.entries) || 0);
      currentTarget.entries = Math.max(0, currentBefore - 1);
      const eliminatedFromBoard = currentTarget.entries <= 0;
      if (eliminatedFromBoard) delete runtime.roulette.users[targetKey];
      if (runtime.roulette.lastSpin?.seq === runtime.roulette.spinSeq) {
        runtime.roulette.lastSpin.eliminatedFromBoard = eliminatedFromBoard;
        runtime.roulette.lastSpin.entriesBefore = currentBefore;
        runtime.roulette.lastSpin.entriesAfter = Math.max(0, currentBefore - 1);
      }
    }

    runtime.roulette.spinning = false;
    if (maybeFinishRoulette(currentAccount, runtime)) return;
    runtime.roulette.roundNumber += 1;
    runtime.roulette.roundEndAt = Date.now() + runtime.roulette.roundSec * 1000;
    runtime.roulette.remainingMs = runtime.roulette.roundSec * 1000;
    emitState(currentAccount);
  }, ROULETTE_SPIN_MS);

  return runtime.roulette.lastSpin;
}

function resolveRouletteRound(account, runtime) {
  if (!runtime.roulette.running || runtime.roulette.spinning) return;
  const users = rouletteUsers(runtime);
  if (users.length === 0) {
    runtime.roulette.roundEndAt = Date.now() + runtime.roulette.roundSec * 1000;
    runtime.roulette.remainingMs = runtime.roulette.roundSec * 1000;
    emitState(account);
    return;
  }
  if (users.length === 1) {
    maybeFinishRoulette(account, runtime);
    return;
  }
  spinRoulette(account, runtime);
}

/* ---------------- Auction helpers ---------------- */

function clearAuctionPeople(runtime) {
  runtime.state.participants = {};
  runtime.state.lastGift = null;
  runtime.state.auction.winner = null;
  runtime.state.auction.phase = "idle";
  runtime.state.auction.snipeActive = false;
  runtime.state.auction.enteredSnipeAt = null;
  runtime.state.auction.tieOvertime = false;
  runtime.reachSequence = 0;
  runtime.recentMessageIds.clear();
}

function isDuplicateRawGift(runtime, data) {
  const id = cleanText(
    data?.msgId ?? data?.messageId ?? data?.message_id ?? data?.logId ??
    data?.transactionId ?? data?.transaction_id ?? "",
    180
  );
  if (!id) return false;
  const now = Date.now();
  const previous = runtime.recentMessageIds.get(id);
  if (previous && now - previous < 30000) return true;
  runtime.recentMessageIds.set(id, now);
  return false;
}

function normalizeGiftIdentity(data) {
  const user = data?.user || {};
  const gift = data?.gift || {};
  const uniqueId = cleanText(user.uniqueId ?? user.unique_id ?? data?.uniqueId ?? "user", 48);
  const nickname = cleanText(user.nickname ?? user.displayName ?? user.nickName ?? uniqueId, 48);
  return {
    userId: String(user.userId ?? user.user_id ?? user.id ?? uniqueId),
    uniqueId,
    nickname,
    avatar: avatarFromUser(user),
    giftId: String(data?.giftId ?? data?.gift_id ?? gift.id ?? gift.giftId ?? "gift"),
    giftName: cleanText(gift.name ?? gift.giftName ?? data?.giftName ?? data?.gift_name ?? "TikTok Gift", 60),
    unitCoins: safeInt(gift.diamondCount ?? gift.diamond_count ?? data?.diamondCount ?? data?.diamond_count, 0, 0, 10000000)
  };
}

function addParticipantCoins(runtime, identity, coins, giftCount = 0, source = "real") {
  const desiredId = source === "manual"
    ? `manual:${profileKey(identity.uniqueId)}`
    : String(identity.userId || identity.uniqueId);

  const existingId = Object.keys(runtime.state.participants).find(key =>
    profileKey(runtime.state.participants[key]?.uniqueId) === profileKey(identity.uniqueId)
  );
  const id = existingId || desiredId;

  if (!runtime.state.participants[id]) {
    runtime.state.participants[id] = {
      id,
      uniqueId: identity.uniqueId,
      nickname: identity.nickname || identity.uniqueId,
      avatar: identity.avatar || "",
      coins: 0,
      gifts: 0,
      manualAdds: 0,
      lastGiftAt: 0,
      firstReachedSeq: ++runtime.reachSequence
    };
  }
  const participant = runtime.state.participants[id];
  participant.uniqueId = identity.uniqueId || participant.uniqueId;
  participant.nickname = identity.nickname || participant.nickname;
  if (identity.avatar) participant.avatar = identity.avatar;
  participant.coins += coins;
  participant.gifts += giftCount;
  if (source === "manual") participant.manualAdds += 1;
  participant.lastGiftAt = Date.now();
  participant.firstReachedSeq = ++runtime.reachSequence;
  return participant;
}

function recordGiftEvent(account, runtime, data) {
  if (isDuplicateRawGift(runtime, data)) return;
  const identity = normalizeGiftIdentity(data);
  const streak = runtime.giftTracker.process(data);
  const deltaQty = safeInt(streak.eventGiftCount, 0, 0, 100000);
  const addedCoins = safeInt(streak.eventDiamondCount, 0, 0, 1000000000);
  if (deltaQty <= 0 || addedCoins <= 0) return;

  addRealGiftStats(account, addedCoins, deltaQty);

  if (runtime.roulette.running) {
    addRouletteGiftCoins(runtime, identity, addedCoins);
  }

  if (!runtime.state.auction.running || runtime.state.auction.ended) {
    emitState(account);
    return;
  }
  if (addedCoins < runtime.state.auction.minGiftCoins) {
    runtime.state.lastGift = {
      ignored: true,
      nickname: identity.nickname,
      uniqueId: identity.uniqueId,
      coins: addedCoins,
      at: Date.now(),
      reason: `Below ${runtime.state.auction.minGiftCoins}-coin minimum`
    };
    emitState(account);
    return;
  }
  const participant = addParticipantCoins(runtime, identity, addedCoins, deltaQty, "real");
  runtime.state.lastGift = {
    ignored: false,
    nickname: participant.nickname,
    uniqueId: participant.uniqueId,
    avatar: participant.avatar,
    giftName: identity.giftName,
    coins: addedCoins,
    quantity: deltaQty,
    at: Date.now(),
    manual: false
  };
  emitState(account);
}

function applySettings(account, runtime, input = {}) {
  if (runtime.state.auction.running) return;
  const next = {
    title: cleanText(input.title ?? runtime.state.auction.title, 40) || "LIVE AUCTION",
    durationSec: safeInt(input.durationSec, runtime.state.auction.durationSec, 5, 86400),
    minGiftCoins: safeInt(input.minGiftCoins, runtime.state.auction.minGiftCoins, 0, 10000000),
    snipeSec: safeInt(input.snipeSec, runtime.state.auction.snipeSec, 0, 600),
    vouchesEnabled:
      input.vouchesEnabled !== undefined
        ? Boolean(input.vouchesEnabled)
        : Boolean(runtime.state.auction.vouchesEnabled),
    vouchesCount: safeInt(
      input.vouchesCount,
      runtime.state.auction.vouchesCount,
      0,
      999999999
    )
  };
  Object.assign(runtime.state.auction, next, {
    remainingMs: next.durationSec * 1000,
    phase: "idle",
    snipeActive: false
  });
  account.settings = { ...account.settings, ...next };
  saveStore();
  emitState(account);
}

function startAuction(account, runtime, input = {}) {
  if (runtime.state.auction.running) return;
  applySettings(account, runtime, input);
  clearAuctionPeople(runtime);
  runtime.giftTracker.reset();
  runtime.giftTracker = new GiftStreakTracker();
  runtime.state.auction.running = true;
  runtime.state.auction.paused = false;
  runtime.state.auction.ended = false;
  runtime.state.auction.phase = "main";
  runtime.state.auction.snipeActive = false;
  runtime.state.auction.enteredSnipeAt = null;
  runtime.state.auction.tieOvertime = false;
  runtime.state.auction.endAt = Date.now() + runtime.state.auction.durationSec * 1000;
  runtime.state.auction.remainingMs = runtime.state.auction.durationSec * 1000;
  emitState(account);
}

function endAuction(account, runtime) {
  if (runtime.state.auction.ended && !runtime.state.auction.running) return;
  runtime.state.auction.running = false;
  runtime.state.auction.paused = false;
  runtime.state.auction.ended = true;
  runtime.state.auction.phase = "ended";
  runtime.state.auction.snipeActive = false;
  runtime.state.auction.tieOvertime = false;
  runtime.state.auction.endAt = null;
  runtime.state.auction.remainingMs = 0;
  const top = sortedParticipants(runtime)[0];
  runtime.state.auction.winner = top ? {
    id: top.id,
    nickname: top.nickname,
    uniqueId: top.uniqueId,
    avatar: top.avatar,
    coins: top.coins
  } : null;
  emitState(account);
}

function resetAuction(account, runtime) {
  runtime.state.auction.running = false;
  runtime.state.auction.paused = false;
  runtime.state.auction.ended = false;
  runtime.state.auction.phase = "idle";
  runtime.state.auction.snipeActive = false;
  runtime.state.auction.enteredSnipeAt = null;
  runtime.state.auction.tieOvertime = false;
  runtime.state.auction.endAt = null;
  runtime.state.auction.remainingMs = runtime.state.auction.durationSec * 1000;
  clearAuctionPeople(runtime);
  runtime.giftTracker.reset();
  runtime.giftTracker = new GiftStreakTracker();
  emitState(account);
}

function toggleAuctionPause(account, runtime) {
  const auction = runtime.state.auction;
  if (!auction.running) throw new Error("Start the auction first.");

  if (!auction.paused) {
    if (auction.endAt) auction.remainingMs = Math.max(0, auction.endAt - Date.now());
    auction.endAt = null;
    auction.paused = true;
  } else {
    auction.paused = false;
    auction.endAt = Date.now() + Math.max(0, Number(auction.remainingMs) || 0);
  }
  emitState(account);
  return auction.paused;
}

function activateSnipePhase(account, runtime) {
  if (!runtime.state.auction.running || runtime.state.auction.ended) return;
  if (runtime.state.auction.snipeSec <= 0) return endAuction(account, runtime);
  runtime.state.auction.snipeActive = true;
  runtime.state.auction.tieOvertime = false;
  runtime.state.auction.phase = "snipe";
  runtime.state.auction.enteredSnipeAt = Date.now();
  runtime.state.auction.endAt = Date.now() + runtime.state.auction.snipeSec * 1000;
  runtime.state.auction.remainingMs = runtime.state.auction.snipeSec * 1000;
  emitState(account);
}


/* ---------------- Auto Tie ---------------- */

function autoTieSelectedParticipant(runtime) {
  const selectedKey = profileKey(runtime.autoTie.profile?.uniqueId || "");
  if (!selectedKey) return null;

  return (
    Object.values(runtime.state.participants).find(
      participant => profileKey(participant?.uniqueId) === selectedKey
    ) || null
  );
}

function canAutoTieAtExpiration(runtime) {
  const auction = runtime.state.auction;

  if (auction.phase === "snipe" || auction.phase === "tie_overtime") {
    return true;
  }

  return auction.phase === "main" && auction.snipeSec <= 0;
}

function triggerAutoTie(account, runtime) {
  if (!runtime.autoTie.enabled || !runtime.autoTie.profile) return false;
  if (!runtime.state.auction.running || runtime.state.auction.ended) return false;
  if (!canAutoTieAtExpiration(runtime)) return false;

  const participants = sortedParticipants(runtime);
  const leader = participants[0];
  if (!leader || Number(leader.coins) <= 0) return false;

  const selectedKey = profileKey(runtime.autoTie.profile.uniqueId);
  const leaderKey = profileKey(leader.uniqueId);

  if (selectedKey && selectedKey === leaderKey) return false;

  const selectedParticipant = autoTieSelectedParticipant(runtime);
  const selectedCoins = Math.max(0, Number(selectedParticipant?.coins) || 0);
  const leaderCoins = Math.max(0, Number(leader.coins) || 0);
  const difference = leaderCoins - selectedCoins;

  // If the previous Auto Tie is still tied, do not create endless overtime.
  if (difference <= 0) return false;

  const participant = addParticipantCoins(
    runtime,
    runtime.autoTie.profile,
    difference,
    0,
    "manual"
  );

  runtime.state.lastGift = {
    ignored: false,
    nickname: participant.nickname,
    uniqueId: participant.uniqueId,
    avatar: participant.avatar,
    giftName: "Auto Tie",
    coins: difference,
    quantity: 0,
    at: Date.now(),
    manual: true,
    autoTie: true
  };

  // The previous countdown has fully ended. Start a fresh 25-second overtime.
  runtime.state.auction.endAt = Date.now() + runtime.autoTie.overtimeMs;
  runtime.state.auction.remainingMs = runtime.autoTie.overtimeMs;
  runtime.state.auction.phase = "tie_overtime";
  runtime.state.auction.snipeActive = false;
  runtime.state.auction.tieOvertime = true;
  runtime.state.auction.winner = null;

  emitState(account);
  return true;
}

/* ---------------- TikTok connector ---------------- */

function stopViewerPolling(runtime) {
  if (runtime.viewerPollTimer) {
    clearInterval(runtime.viewerPollTimer);
    runtime.viewerPollTimer = null;
  }
}

async function pollViewerCount(account, runtime, roomId) {
  if (!roomId) return;
  try {
    const info = await fetchRoomInfo(String(roomId));
    const count = extractViewerCount(info);
    if (count !== null) {
      updateViewerStats(account, count);
      emitState(account);
    }
  } catch {}
}

function startViewerPolling(account, runtime, roomId) {
  stopViewerPolling(runtime);
  setTimeout(() => pollViewerCount(account, runtime, roomId), 1500);
  runtime.viewerPollTimer = setInterval(() => pollViewerCount(account, runtime, roomId), VIEWER_POLL_MS);
  runtime.viewerPollTimer.unref?.();
}

async function stopLiveClient(account, runtime) {
  runtime.manualDisconnect = true;
  runtime.connectGeneration += 1;
  stopViewerPolling(runtime);
  if (runtime.liveClient) {
    try { runtime.liveClient.disconnect(); } catch {}
  }
  runtime.liveClient = null;
  runtime.giftTracker.reset();
  runtime.giftTracker = new GiftStreakTracker();
  if (account.stats.current) {
    account.stats.current.connected = false;
    account.stats.current.currentViewers = 0;
    account.stats.current.lastSeenAt = Date.now();
    saveStore();
  }
  runtime.state.connection.status = "disconnected";
  runtime.state.connection.roomId = "";
  runtime.state.connection.message = "Disconnected";
  emitState(account);
  await new Promise(resolve => setTimeout(resolve, 100));
  runtime.manualDisconnect = false;
}

function checkConnectCooldown(account, runtime) {
  const now = Date.now();
  const until = runtime.lastConnectAttemptAt + CONNECT_COOLDOWN_MS;
  if (now < until) {
    const seconds = Math.ceil((until - now) / 1000);
    runtime.state.connection.cooldownUntil = until;
    emitState(account);
    throw new Error(`Wait ${seconds}s before trying Connect again.`);
  }
  runtime.lastConnectAttemptAt = now;
  runtime.state.connection.cooldownUntil = now + CONNECT_COOLDOWN_MS;
}

function friendlyConnectError(err) {
  const raw = cleanText(err?.message || err, 220);
  if (/offline|not live|room.*not found|user.*offline/i.test(raw)) return "TikTok says this @handle is offline. Check the username and make sure the LIVE has started.";
  if (/429|rate|too many/i.test(raw)) return "TikTok temporarily rate-limited lookups. Wait a few minutes and retry.";
  if (/device.*blocked|captcha|verify/i.test(raw)) return "TikTok temporarily blocked the anonymous lookup. Wait a few minutes and retry.";
  return raw || "Direct TikTok connection failed.";
}

async function connectDirect(account, runtime, username) {
  username = normalizeTikTokUsername(username);
  if (!username) throw new Error("Enter your exact TikTok @handle.");

  await stopLiveClient(account, runtime);

  // Profile selection is persistent and separate from the live socket. This
  // means an offline TikTok still loads all of its previously recorded coins,
  // gifts, LIVEs and chart history after a deploy/restart.
  account.stats.lastProfile = username;
  getTikTokStats(account, username, true);
  runtime.state.connection.username = username;
  runtime.state.connection.message = `Loaded @${username} history`;
  saveStore();
  emitState(account);

  checkConnectCooldown(account, runtime);
  const generation = ++runtime.connectGeneration;

  runtime.state.connection = {
    username,
    status: "connecting",
    roomId: "",
    message: `Finding @${username}...`,
    cooldownUntil: Date.now() + CONNECT_COOLDOWN_MS
  };
  emitState(account);

  runtime.giftTracker.reset();
  runtime.giftTracker = new GiftStreakTracker();

  const client = new TikTokLiveClient(username)
    .region("US")
    .language("en")
    .cdnUS()
    .timeout(15000)
    .maxRetries(8)
    .staleTimeout(90000);

  runtime.liveClient = client;

  const firstConnection = new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error("TikTok room lookup timed out after 20 seconds."));
    }, 20000);

    client.once(EventType.connected, info => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(info);
    });

    client.connect().catch(err => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });
  });

  client.on(EventType.connected, info => {
    if (runtime.liveClient !== client || generation !== runtime.connectGeneration) return;
    const roomId = String(info?.roomId ?? info ?? "");
    runtime.state.connection.status = "connected";
    runtime.state.connection.roomId = roomId;
    runtime.state.connection.message = `Connected to @${username}`;
    ensureCurrentSession(account, roomId, username);
    const connectedViewerCount = extractViewerCount(info);
    if (connectedViewerCount !== null) updateViewerStats(account, connectedViewerCount);
    startViewerPolling(account, runtime, roomId);
    emitState(account);
  });

  client.on(EventType.gift, data => {
    if (runtime.liveClient !== client || generation !== runtime.connectGeneration) return;
    recordGiftEvent(account, runtime, data);
  });

  const viewerEvents = new Set([
    EventType.roomUserSeq,
    EventType.room_user_seq,
    EventType.roomUserSequence,
    EventType.room_user_sequence,
    EventType.roomUser,
    EventType.room_user,
    EventType.viewerUpdate,
    EventType.viewer_update,
    "roomUserSeq",
    "roomUser"
  ].filter(Boolean));

  for (const viewerEvent of viewerEvents) {
    client.on(viewerEvent, data => {
      if (runtime.liveClient !== client || generation !== runtime.connectGeneration) return;
      const count = extractViewerCount(data);
      if (count !== null) {
        updateViewerStats(account, count);
        emitState(account);
      }
    });
  }

  if (EventType.liveEnded) {
    client.on(EventType.liveEnded, () => {
      if (runtime.liveClient !== client || generation !== runtime.connectGeneration) return;
      stopViewerPolling(runtime);
      finalizePreviousSession(account, "live_ended");
      runtime.state.connection.status = "disconnected";
      runtime.state.connection.roomId = "";
      runtime.state.connection.message = "LIVE ended";
      emitState(account);
    });
  }

  client.on(EventType.reconnecting, info => {
    if (runtime.liveClient !== client || generation !== runtime.connectGeneration) return;
    runtime.state.connection.status = "reconnecting";
    runtime.state.connection.message = `Reconnecting (${info?.attempt ?? "?"}/${info?.maxRetries ?? "?"})`;
    emitState(account);
  });

  client.on(EventType.disconnected, () => {
    if (runtime.liveClient !== client || generation !== runtime.connectGeneration || runtime.manualDisconnect) return;
    if (account.stats.current) {
      account.stats.current.connected = false;
      account.stats.current.currentViewers = 0;
      saveStore();
    }
    runtime.state.connection.status = "disconnected";
    runtime.state.connection.message = "TikTok stream disconnected";
    emitState(account);
  });

  client.on("error", err => {
    if (runtime.liveClient !== client || generation !== runtime.connectGeneration) return;
    const message = friendlyConnectError(err);
    runtime.state.connection.status = runtime.state.connection.roomId ? "reconnecting" : "error";
    runtime.state.connection.message = message;
    emitState(account);
  });

  try {
    const info = await firstConnection;
    if (
      runtime.liveClient === client &&
      generation === runtime.connectGeneration &&
      runtime.state.connection.status === "connecting"
    ) {
      const roomId = String(info?.roomId ?? info ?? "");
      runtime.state.connection.status = "connected";
      runtime.state.connection.roomId = roomId;
      runtime.state.connection.message = `Connected to @${username}`;
      ensureCurrentSession(account, roomId, username);
      startViewerPolling(account, runtime, roomId);
      emitState(account);
    }
    return runtime.state.connection;
  } catch (err) {
    if (runtime.liveClient === client && generation === runtime.connectGeneration) {
      try { client.disconnect(); } catch {}
      runtime.liveClient = null;
      runtime.state.connection.status = "error";
      runtime.state.connection.roomId = "";
      runtime.state.connection.message = friendlyConnectError(err);
      emitState(account);
    }
    throw new Error(friendlyConnectError(err));
  }
}

/* ---------------- Manual bidder lookup ---------------- */

async function lookupTikTokProfile(username) {
  username = normalizeTikTokUsername(username);
  if (!username) throw new Error("Enter a TikTok username.");
  const profile = await profileCache.fetch(username);
  const uniqueId = normalizeTikTokUsername(profile?.uniqueId || profile?.unique_id || username);
  return {
    userId: String(profile?.userId || profile?.id || uniqueId),
    uniqueId,
    nickname: cleanText(profile?.nickname || profile?.displayName || uniqueId, 48),
    avatar: avatarFromUser(profile),
    followerCount: Math.max(0, Number(profile?.followerCount) || 0),
    verified: Boolean(profile?.verified)
  };
}

/* ---------------- Web routes ---------------- */

const webFiles = new Map([
  ["/styles.css", "styles.css"],
  ["/control.js", "control.js"],
  ["/overlay.js", "overlay.js"],
  ["/roulette.js", "roulette.js"],
  ["/particles.js", "particles.js"],
  ["/license.js", "license.js"],
  ["/profile.js", "profile.js"],
  ["/admin.js", "admin.js"],
  ["/auth-page.js", "auth-page.js"],
  ["/giftgavel-hammer.png", "giftgavel-hammer.png"]
]);

for (const [route, filename] of webFiles) {
  app.get(route, (_req, res) => {
    res.set("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0");
    res.set("Pragma", "no-cache");
    res.sendFile(path.join(__dirname, filename));
  });
}

function sensitiveNoStore(res) {
  res.set("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0");
  res.set("Pragma", "no-cache");
}

async function redirectSignedInAccount(req, res, account) {
  try {
    if (await accountHasAppAccess(account)) return res.redirect("/dashboard");
  } catch (err) {
    console.error("[license] access check failed:", err?.message || err);
  }
  return res.redirect("/license");
}

app.get("/", async (req, res) => {
  sensitiveNoStore(res);
  const account = sessionAccountFromRequest(req);
  if (account) return redirectSignedInAccount(req, res, account);
  if (isAccessRequest(req)) return res.sendFile(path.join(__dirname, "account.html"));
  return res.sendFile(path.join(__dirname, "access.html"));
});

app.post("/access", rateLimit("access", 20, 10 * 60 * 1000), requireSameOrigin, (req, res) => {
  if (!accessCodeMatches(req.body?.code)) return res.redirect("/?error=1");
  res.setHeader("Set-Cookie", cookieString(ACCESS_COOKIE, ACCESS_COOKIE_VALUE, req, 7 * 24 * 60 * 60));
  return res.redirect("/");
});

app.get("/account", async (req, res) => {
  sensitiveNoStore(res);
  if (!isAccessRequest(req)) return res.redirect("/");
  const account = sessionAccountFromRequest(req);
  if (account) return redirectSignedInAccount(req, res, account);
  return res.sendFile(path.join(__dirname, "account.html"));
});

app.post("/account/register", rateLimit("register", 10, 15 * 60 * 1000), requireSameOrigin, async (req, res) => {
  if (!isAccessRequest(req)) return res.redirect("/");
  try {
    const account = createAccount(req.body?.username, req.body?.email, req.body?.password);
    const token = makeSessionToken(account);
    res.setHeader("Set-Cookie", cookieString(SESSION_COOKIE, token, req, 7 * 24 * 60 * 60));
    return redirectSignedInAccount(req, res, account);
  } catch (err) {
    return res.redirect(`/account?registerError=${encodeURIComponent(cleanText(err?.message || err, 120))}`);
  }
});

app.post("/account/login", rateLimit("login", 30, 15 * 60 * 1000), requireSameOrigin, async (req, res) => {
  if (!isAccessRequest(req)) return res.redirect("/");
  const account = findAccountByLogin(req.body?.login || req.body?.username);
  if (!account || !passwordMatches(req.body?.password, account)) {
    return res.redirect(`/account?loginError=${encodeURIComponent("Invalid username/email or password.")}`);
  }
  const token = makeSessionToken(account);
  res.setHeader("Set-Cookie", cookieString(SESSION_COOKIE, token, req, 7 * 24 * 60 * 60));
  return redirectSignedInAccount(req, res, account);
});

app.get("/license", async (req, res) => {
  sensitiveNoStore(res);
  if (!isAccessRequest(req)) return res.redirect("/");
  const account = sessionAccountFromRequest(req);
  if (!account) return res.redirect("/account");
  if (!req.query.manage) {
    try {
      if (await accountHasAppAccess(account)) return res.redirect("/dashboard");
    } catch {}
  }
  return res.sendFile(path.join(__dirname, "license.html"));
});

app.get("/profile", (req, res) => {
  sensitiveNoStore(res);
  if (!isAccessRequest(req)) return res.redirect("/");
  if (!sessionAccountFromRequest(req)) return res.redirect("/account");
  return res.sendFile(path.join(__dirname, "profile.html"));
});

app.get("/dashboard", async (req, res) => {
  sensitiveNoStore(res);
  const account = sessionAccountFromRequest(req);
  if (!account) return res.redirect(isAccessRequest(req) ? "/account" : "/");
  try {
    if (!(await accountHasAppAccess(account))) return res.redirect("/license");
  } catch (err) {
    console.error("[license] dashboard check failed:", err?.message || err);
    return res.redirect("/license");
  }
  return res.sendFile(path.join(__dirname, "index.html"));
});

app.get("/lock", (req, res) => {
  res.setHeader("Set-Cookie", [clearCookieString(SESSION_COOKIE, req), clearCookieString(ACCESS_COOKIE, req)]);
  return res.redirect("/");
});

async function serveLicensedOverlay(req, res, filename, notFoundMessage) {
  const account = findAccountByOverlayKey(req.params.overlayKey);
  if (!account) return res.status(404).send(notFoundMessage);
  try {
    if (!(await accountHasAppAccess(account))) return res.status(403).send("GiftGavel license inactive.");
  } catch {
    return res.status(503).send("GiftGavel license could not be verified.");
  }
  res.set("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0");
  res.set("Pragma", "no-cache");
  return res.sendFile(path.join(__dirname, filename));
}

app.get("/overlay-source/:overlayKey", (req, res) => serveLicensedOverlay(req, res, "overlay.html", "GiftGavel overlay not found."));
app.get("/overlay/:overlayKey", (req, res) => serveLicensedOverlay(req, res, "overlay.html", "GiftGavel overlay not found."));
app.get("/roulette-source/:overlayKey", (req, res) => serveLicensedOverlay(req, res, "roulette.html", "GiftGavel Roulette overlay not found."));
app.get("/roulette/:overlayKey", (req, res) => serveLicensedOverlay(req, res, "roulette.html", "GiftGavel Roulette overlay not found."));

app.get("/api/account-me", (req, res) => {
  const account = sessionAccountFromRequest(req);
  if (!account) return res.status(401).json({ ok: false, error: "Sign in first." });
  res.set("Cache-Control", "no-store");
  return res.json({ ok: true, account: { id: account.id, username: account.username, email: account.email || "", createdAt: account.createdAt } });
});

app.post("/api/account/email", requireSameOrigin, (req, res) => {
  const account = sessionAccountFromRequest(req);
  if (!account) return res.status(401).json({ ok: false, error: "Sign in first." });
  const email = normalizeEmail(req.body?.email);
  if (!email) return res.status(400).json({ ok: false, error: "Enter a valid email address." });
  const existing = findAccountByEmail(email);
  if (existing && existing.id !== account.id) return res.status(409).json({ ok: false, error: "That email is already in use." });
  account.email = email;
  saveStore();
  return res.json({ ok: true, email });
});

app.post("/api/account/password", requireSameOrigin, (req, res) => {
  const account = sessionAccountFromRequest(req);
  if (!account) return res.status(401).json({ ok: false, error: "Sign in first." });
  if (!passwordMatches(req.body?.currentPassword, account)) return res.status(403).json({ ok: false, error: "Current password is incorrect." });
  const next = String(req.body?.newPassword || "");
  if (next.length < 8) return res.status(400).json({ ok: false, error: "New password must be at least 8 characters." });
  if (next.length > MAX_PASSWORD_LENGTH) return res.status(400).json({ ok: false, error: `New password must be ${MAX_PASSWORD_LENGTH} characters or fewer.` });
  const { salt, hash } = hashPassword(next);
  account.passwordSalt = salt;
  account.passwordHash = hash;
  saveStore();
  res.setHeader("Set-Cookie", cookieString(SESSION_COOKIE, makeSessionToken(account), req, 7 * 24 * 60 * 60));
  return res.json({ ok: true });
});

app.post("/api/account/overlay-key/rotate", rateLimit("overlay-key-rotate", 6, 60 * 60 * 1000), requireSameOrigin, (req, res) => {
  const account = sessionAccountFromRequest(req);
  if (!account) return res.status(401).json({ ok: false, error: "Sign in first." });
  if (!passwordMatches(req.body?.currentPassword, account)) {
    return res.status(403).json({ ok: false, error: "Current password is incorrect." });
  }
  const oldOverlayKey = String(account.overlayKey || "");
  account.overlayKey = randomOverlayKey();
  saveStore();

  for (const client of io.sockets.sockets.values()) {
    if (client.data?.accountId === account.id && client.data?.readOnly && client.data?.overlayKey === oldOverlayKey) {
      client.emit("fatal", { message: "Overlay link was rotated. Replace this browser source with the new GiftGavel URL." });
      client.disconnect(true);
    }
  }

  return res.json({ ok: true, message: "Overlay links rotated. Old Auction and Roulette overlay URLs no longer work." });
});

app.get("/api/license-config", (_req, res) => {
  res.set("Cache-Control", "no-store");
  return res.json({
    ok: true,
    enforcement: LICENSE_ENFORCEMENT,
    stripeEnabled: Boolean(STRIPE_SECRET_KEY && STRIPE_WEBHOOK_SECRET && STRIPE_PRICE_ID),
    sellAuthEnabled: /^https:\/\//i.test(SELLAUTH_STORE_URL),
    sellAuthStoreUrl: /^https:\/\//i.test(SELLAUTH_STORE_URL) ? SELLAUTH_STORE_URL : "",
    priceLabel: GIFTGAVEL_PRICE_LABEL,
    plan: GIFTGAVEL_LICENSE_PLAN
  });
});

app.get("/api/license-status", async (req, res) => {
  const account = sessionAccountFromRequest(req);
  if (!account) return res.status(401).json({ ok: false, error: "Sign in first." });
  res.set("Cache-Control", "no-store");
  try {
    const license = await effectiveLicenseStatus(account);
    return res.json({ ok: true, license });
  } catch (err) {
    return res.status(500).json({ ok: false, error: cleanText(err?.message || err, 180) });
  }
});

app.post("/api/license/redeem", rateLimit("license-redeem", 15, 10 * 60 * 1000), requireSameOrigin, async (req, res) => {
  const account = sessionAccountFromRequest(req);
  if (!account) return res.status(401).json({ ok: false, error: "Sign in first." });
  try {
    const license = await redeemLicenseForAccount(account, req.body?.licenseKey);
    return res.json({ ok: true, license });
  } catch (err) {
    return res.status(400).json({ ok: false, error: cleanText(err?.message || err, 180) });
  }
});

app.post("/api/license/checkout", rateLimit("license-checkout", 10, 10 * 60 * 1000), requireSameOrigin, async (req, res) => {
  const account = sessionAccountFromRequest(req);
  if (!account) return res.status(401).json({ ok: false, error: "Sign in first." });
  try {
    // Never accept money until the license database is actually ready to fulfill it.
    const realStatus = await licenseStatusForAccount(account);
    if (realStatus.configured === false) {
      return res.status(503).json({ ok: false, error: "GiftGavel licensing is not configured yet. Run SUPABASE_LICENSE_KEYS.sql first." });
    }
    const current = await effectiveLicenseStatus(account);
    if (current.active && !current.bypassed) return res.status(409).json({ ok: false, error: "This account already has an active GiftGavel license." });
    const session = await createStripeCheckoutSession(account, req);
    return res.json({ ok: true, url: session.url });
  } catch (err) {
    return res.status(400).json({ ok: false, error: cleanText(err?.message || err, 180) });
  }
});

/* -------- Owner license admin -------- */

function requireOwnerAccount(req, res, next) {
  const account = sessionAccountFromRequest(req);
  if (!account) return res.redirect(isAccessRequest(req) ? "/account" : "/");
  if (!isAdminUser(account)) return res.status(404).send("Not found.");
  req.ownerAccount = account;
  next();
}
function requireAdminApi(req, res, next) {
  if (!isAdminRequest(req)) return res.status(401).json({ ok: false, error: "Admin access required." });
  res.set("Cache-Control", "no-store");
  next();
}
function requireAdminMutation(req, res, next) {
  if (!isAdminRequest(req)) return res.status(401).json({ ok: false, error: "Admin access required." });
  if (!adminMutationAllowed(req)) return res.status(403).json({ ok: false, error: "Admin security token expired. Refresh the admin page." });
  res.set("Cache-Control", "no-store");
  next();
}

app.get("/admin", requireOwnerAccount, (req, res) => {
  if (!ADMIN_PANEL_KEY) return res.status(404).send("GiftGavel admin is not configured.");
  res.set("Cache-Control", "no-store");
  if (!isAdminRequest(req)) return res.sendFile(path.join(__dirname, "admin-login.html"));
  return res.sendFile(path.join(__dirname, "admin.html"));
});

app.post("/admin/access", rateLimit("admin-access", 8, 15 * 60 * 1000), requireSameOrigin, requireOwnerAccount, (req, res) => {
  if (!adminKeyMatches(req.body?.key)) return res.redirect("/admin?error=1");
  res.setHeader("Set-Cookie", cookieString(ADMIN_COOKIE, makeAdminToken(req.ownerAccount), req, 4 * 60 * 60, "Strict"));
  return res.redirect("/admin");
});

app.get("/admin/logout", requireOwnerAccount, (req, res) => {
  res.setHeader("Set-Cookie", clearCookieString(ADMIN_COOKIE, req, "Strict"));
  return res.redirect("/admin");
});

app.get("/api/admin/session", requireAdminApi, (req, res) => {
  return res.json({ ok: true, csrf: adminCsrfForRequest(req), owner: { username: sessionAccountFromRequest(req)?.username || "owner" } });
});

app.get("/api/admin/licenses", requireAdminApi, async (req, res) => {
  try {
    const snapshot = await adminLicenseSnapshot();
    return res.json({ ok: true, ...snapshot });
  } catch (err) {
    return res.status(500).json({ ok: false, error: cleanText(err?.message || err, 180) });
  }
});

app.post("/api/admin/license/create", requireAdminMutation, async (req, res) => {
  try {
    const batch = await createLicenseBatch({
      count: req.body?.count || 1,
      plan: req.body?.plan || "standard",
      maxAccounts: req.body?.seats || 1,
      days: req.body?.days || null,
      note: req.body?.note || "",
      purchaseSource: ["manual", "sellauth"].includes(String(req.body?.source || "").toLowerCase()) ? String(req.body.source).toLowerCase() : "manual"
    });
    return res.json({
      ok: true,
      batchId: batch.batchId,
      licenses: batch.licenses.map(item => ({ id: item.id, key: item.key, keyPrefix: item.key_prefix, plan: item.plan, seats: item.max_accounts, expiresAt: item.expires_at }))
    });
  } catch (err) {
    return res.status(400).json({ ok: false, error: cleanText(err?.message || err, 180) });
  }
});

app.post("/api/admin/license/:id/reset", requireAdminMutation, async (req, res) => {
  if (!supabase) return res.status(503).json({ ok: false, error: "Supabase is not configured." });
  const { error } = await supabase.from("license_activations").update({ revoked_at: new Date().toISOString() }).eq("license_id", req.params.id).is("revoked_at", null);
  if (error) return res.status(400).json({ ok: false, error: cleanText(error.message, 180) });
  return res.json({ ok: true });
});

app.post("/api/admin/license/:id/toggle", requireAdminMutation, async (req, res) => {
  if (!supabase) return res.status(503).json({ ok: false, error: "Supabase is not configured." });
  const current = await supabase.from("license_keys").select("status").eq("id", req.params.id).maybeSingle();
  if (current.error || !current.data) return res.status(404).json({ ok: false, error: "License not found." });
  const status = current.data.status === "active" ? "revoked" : "active";
  const { error } = await supabase.from("license_keys").update({ status, updated_at: new Date().toISOString() }).eq("id", req.params.id);
  if (error) return res.status(400).json({ ok: false, error: cleanText(error.message, 180) });
  return res.json({ ok: true, status });
});

app.get("/health", (_req, res) => {
  res.set("Cache-Control", "no-store");
  res.json({ ok: true, service: "giftgavel" });
});

app.get("/api/account-export", (req, res) => {
  const account = sessionAccountFromRequest(req);
  if (!account) return res.status(401).json({ error: "Sign in first." });
  res.set("Cache-Control", "no-store");
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="giftgavel-${account.username}-backup.json"`
  );
  const { passwordHash, passwordSalt, ...safeAccount } = account;
  res.json({
    exportedAt: new Date().toISOString(),
    giftgavelVersion: 39,
    account: safeAccount
  });
});

/* ---------------- Socket.IO ---------------- */

io.use((socket, next) => {
  const origin = String(socket.handshake.headers.origin || "").trim();
  if (!origin) return next();
  try {
    const originHost = new URL(origin).host.toLowerCase();
    const requestHost = String(socket.handshake.headers["x-forwarded-host"] || socket.handshake.headers.host || "").split(",")[0].trim().toLowerCase();
    if (originHost && requestHost && originHost === requestHost) return next();
  } catch {}
  return next(new Error("Cross-site socket connection blocked."));
});

io.on("connection", async socket => {
  const overlayKey = String(socket.handshake.auth?.overlayKey || "");
  const sessionAccountId = sessionAccountIdFromCookieHeader(socket.handshake.headers.cookie || "");

  let account = null;
  let readOnly = false;

  if (overlayKey) {
    account = findAccountByOverlayKey(overlayKey);
    readOnly = true;
  } else if (sessionAccountId) {
    account = store.accounts[sessionAccountId] || null;
  }

  if (!account) {
    socket.emit("fatal", { message: "GiftGavel account not found." });
    socket.disconnect(true);
    return;
  }

  try {
    if (!(await accountHasAppAccess(account))) {
      socket.emit("fatal", { message: "GiftGavel license inactive." });
      socket.disconnect(true);
      return;
    }
  } catch {
    socket.emit("fatal", { message: "GiftGavel license could not be verified." });
    socket.disconnect(true);
    return;
  }

  const runtime = runtimeFor(account);
  socket.data.accountId = account.id;
  socket.data.readOnly = readOnly;
  socket.data.overlayKey = readOnly ? overlayKey : "";
  socket.join(accountRoom(account.id));
  socket.emit("state", publicState(account));

  const denyReadOnly = ack => {
    if (!socket.data.readOnly) return false;
    if (typeof ack === "function") ack({ ok: false, error: "This overlay connection is read-only." });
    return true;
  };


  socket.on("connectTikTok", async ({ username } = {}, ack = () => {}) => {
    if (denyReadOnly(ack)) return;
    try {
      const result = await connectDirect(account, runtime, username);
      ack({ ok: true, result });
    } catch (err) {
      ack({ ok: false, error: cleanText(err?.message || err, 260) });
    }
  });

  socket.on("disconnectTikTok", async (_payload, ack = () => {}) => {
    if (denyReadOnly(ack)) return;
    await stopLiveClient(account, runtime);
    ack({ ok: true });
  });

  socket.on("saveSettings", (payload = {}, ack = () => {}) => {
    if (denyReadOnly(ack)) return;
    if (runtime.state.auction.running) return ack({ ok: false, error: "End the auction before changing settings." });
    applySettings(account, runtime, payload);
    ack({ ok: true });
  });

  socket.on("startAuction", (payload = {}, ack = () => {}) => {
    if (denyReadOnly(ack)) return;
    if (runtime.state.auction.running) return ack({ ok: false, error: "Auction is already running." });
    startAuction(account, runtime, payload);
    ack({ ok: true });
  });

  socket.on("pauseAuction", (_payload, ack = () => {}) => {
    if (denyReadOnly(ack)) return;
    try {
      const paused = toggleAuctionPause(account, runtime);
      ack({ ok: true, paused });
    } catch (err) {
      ack({ ok: false, error: cleanText(err?.message || err, 180) });
    }
  });

  socket.on("endAuction", (_payload, ack = () => {}) => {
    if (denyReadOnly(ack)) return;
    endAuction(account, runtime);
    ack({ ok: true });
  });

  socket.on("resetAuction", (_payload, ack = () => {}) => {
    if (denyReadOnly(ack)) return;
    resetAuction(account, runtime);
    ack({ ok: true });
  });

  socket.on("lookupTikTokProfile", async ({ username } = {}, ack = () => {}) => {
    if (denyReadOnly(ack)) return;
    try {
      const profile = await lookupTikTokProfile(username);
      runtime.manualProfiles.set(profileKey(profile.uniqueId), profile);
      ack({ ok: true, profile });
    } catch (err) {
      ack({ ok: false, error: cleanText(err?.message || err, 180) || "Could not find that TikTok profile." });
    }
  });

  socket.on("saveRouletteSettings", ({ coinsPerEntry, roundSec } = {}, ack = () => {}) => {
    if (denyReadOnly(ack)) return;
    if (runtime.roulette.running) {
      return ack({ ok: false, error: "End Roulette before changing settings." });
    }
    runtime.roulette.coinsPerEntry = safeInt(coinsPerEntry, runtime.roulette.coinsPerEntry, 1, 1000000);
    runtime.roulette.roundSec = safeInt(roundSec, runtime.roulette.roundSec, 3, 300);
    runtime.roulette.remainingMs = runtime.roulette.roundSec * 1000;
    account.settings.rouletteCoinsPerEntry = runtime.roulette.coinsPerEntry;
    account.settings.rouletteRoundSec = runtime.roulette.roundSec;
    saveStore();
    emitState(account);
    ack({ ok: true });
  });

  socket.on("startRoulette", (_payload = {}, ack = () => {}) => {
    if (denyReadOnly(ack)) return;
    if (runtime.roulette.running) return ack({ ok: false, error: "Roulette is already running." });
    runtime.roulette.ended = false;
    runtime.roulette.winner = null;
    runtime.roulette.lastSpin = null;
    runtime.roulette.roundNumber = 1;
    openRouletteJoinWindow(runtime);
    emitState(account);
    ack({ ok: true });
  });

  socket.on("pauseRoulette", (_payload, ack = () => {}) => {
    if (denyReadOnly(ack)) return;
    try {
      const paused = toggleRoulettePause(account, runtime);
      ack({ ok: true, paused });
    } catch (err) {
      ack({ ok: false, error: cleanText(err?.message || err, 180) });
    }
  });

  socket.on("endRoulette", (_payload, ack = () => {}) => {
    if (denyReadOnly(ack)) return;
    stopRoulette(runtime);
    emitState(account);
    ack({ ok: true });
  });

  socket.on("resetRoulette", (_payload, ack = () => {}) => {
    if (denyReadOnly(ack)) return;
    resetRoulette(runtime);
    emitState(account);
    ack({ ok: true });
  });

  socket.on("spinRoulette", (_payload, ack = () => {}) => {
    if (denyReadOnly(ack)) return;
    try {
      const result = spinRoulette(account, runtime);
      ack({ ok: true, result });
    } catch (err) {
      ack({ ok: false, error: cleanText(err?.message || err, 180) });
    }
  });

  socket.on("rouletteManualAdd", ({ username, entries } = {}, ack = () => {}) => {
    if (denyReadOnly(ack)) return;
    const key = profileKey(username);
    const profile = runtime.manualProfiles.get(key);
    if (!profile) return ack({ ok: false, error: "Search and select the TikTok profile first." });
    const added = addRouletteEntries(runtime, profile, entries);
    emitState(account);
    ack({ ok: true, added });
  });

  socket.on("setRouletteForceWinner", ({ enabled, username } = {}, ack = () => {}) => {
    if (denyReadOnly(ack)) return;

    if (!enabled) {
      runtime.roulette.forceWinner = null;
      emitState(account);
      return ack({ ok: true, enabled: false });
    }

    const key = profileKey(username);
    const profile = runtime.manualProfiles.get(key);
    if (!profile) return ack({ ok: false, error: "Search and select the TikTok profile first." });

    runtime.roulette.forceWinner = {
      uniqueId: profile.uniqueId,
      nickname: profile.nickname || profile.uniqueId,
      avatar: profile.avatar || "",
      followerCount: Number(profile.followerCount) || 0,
      verified: Boolean(profile.verified)
    };
    emitState(account);
    ack({ ok: true, enabled: true, profile: runtime.roulette.forceWinner });
  });

  socket.on("setAutoTie", ({ enabled, username } = {}, ack = () => {}) => {
    if (denyReadOnly(ack)) return;

    if (!enabled) {
      runtime.autoTie.enabled = false;
      runtime.autoTie.profileKey = "";
      runtime.autoTie.profile = null;
      emitState(account);
      return ack({ ok: true, enabled: false });
    }

    const key = profileKey(username);
    const profile = runtime.manualProfiles.get(key);

    if (!profile) {
      return ack({
        ok: false,
        error: "Search and select the TikTok profile first."
      });
    }

    runtime.autoTie.enabled = true;
    runtime.autoTie.profileKey = key;
    runtime.autoTie.profile = { ...profile };
    emitState(account);

    ack({
      ok: true,
      enabled: true,
      profile: runtime.autoTie.profile
    });
  });

  socket.on("manualAddBid", ({ username, coins } = {}, ack = () => {}) => {
    if (denyReadOnly(ack)) return;
    if (!runtime.state.auction.running) return ack({ ok: false, error: "Start the auction first." });
    const key = profileKey(username);
    const profile = runtime.manualProfiles.get(key);
    if (!profile) return ack({ ok: false, error: "Search and select the TikTok profile first." });
    const amount = safeInt(coins, 0, 1, 10000000);
    if (!amount) return ack({ ok: false, error: "Enter a coin amount." });
    const participant = addParticipantCoins(runtime, profile, amount, 0, "manual");
    runtime.state.lastGift = {
      ignored: false,
      nickname: participant.nickname,
      uniqueId: participant.uniqueId,
      avatar: participant.avatar,
      giftName: "Manual Adjustment",
      coins: amount,
      quantity: 0,
      at: Date.now(),
      manual: true
    };
    emitState(account);
    ack({ ok: true, participant });
  });
});

/* Re-check active browser/overlay sessions so a revoked/refunded license stops working
   without waiting for the user to sign in again. Temporary Supabase errors do not kick users. */
setInterval(async () => {
  if (!LICENSE_ENFORCEMENT) return;
  const accessByAccount = new Map();
  for (const socket of io.sockets.sockets.values()) {
    const accountId = socket.data?.accountId;
    const account = accountId ? store.accounts[accountId] : null;
    if (!account || isLicenseBypassAccount(account)) continue;
    try {
      if (!accessByAccount.has(accountId)) accessByAccount.set(accountId, await accountHasAppAccess(account));
      if (!accessByAccount.get(accountId)) {
        socket.emit("fatal", { message: "GiftGavel license inactive." });
        socket.disconnect(true);
      }
    } catch (err) {
      console.error("[license] periodic check failed:", err?.message || err);
    }
  }
}, 5 * 60 * 1000);

/* ---------------- Timers ---------------- */

setInterval(() => {
  const now = Date.now();
  for (const runtime of runtimes.values()) {
    for (const [id, when] of runtime.recentMessageIds) {
      if (now - when > 30000) runtime.recentMessageIds.delete(id);
    }

    const account = store.accounts[runtime.accountId];
    if (!account) continue;

    if (runtime.state.auction.running && !runtime.state.auction.paused && runtime.state.auction.endAt) {
      const remaining = Math.max(0, runtime.state.auction.endAt - now);
      runtime.state.auction.remainingMs = remaining;

      if (remaining <= 0) {
        if (
          runtime.state.auction.phase === "main" &&
          runtime.state.auction.snipeSec > 0
        ) {
          activateSnipePhase(account, runtime);
        } else if (triggerAutoTie(account, runtime)) {
          // Auto Tie runs only after the prior countdown reaches 0:00.
        } else {
          endAuction(account, runtime);
        }
      } else {
        emitState(account);
      }
    }

    if (runtime.roulette.running && !runtime.roulette.paused && !runtime.roulette.spinning && runtime.roulette.roundEndAt) {
      const remaining = Math.max(0, runtime.roulette.roundEndAt - now);
      runtime.roulette.remainingMs = remaining;
      if (remaining <= 0) resolveRouletteRound(account, runtime);
    }
  }
}, 250);

if (SESSION_SECRET.length < 32) console.warn("[security] SESSION_SECRET should be at least 32 characters.");
if (LICENSE_KEY_PEPPER.length < 32) console.warn("[security] LICENSE_KEY_PEPPER should be at least 32 characters.");
if (ADMIN_PANEL_KEY && ADMIN_PANEL_KEY.length < 14) console.warn("[security] ADMIN_PANEL_KEY should be at least 14 characters.");
if (ADMIN_PANEL_KEY && !ADMIN_USERS.size) console.warn("[security] ADMIN_USERS is empty; owner admin will be unavailable until configured.");

await hydrateStoreFromSupabase();

server.listen(PORT, HOST, () => {
  console.log("");
  console.log("==============================================");
  console.log(" GiftGavel V39 server");
  console.log(` Listening on ${HOST}:${PORT}`);
  console.log(` Accounts: ${Object.keys(store.accounts).length}`);
  console.log(` Supabase persistence: ${supabase ? "ON" : "OFF"}`);
  console.log("==============================================");
  console.log("");
});
