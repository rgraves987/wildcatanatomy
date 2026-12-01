// One Netlify Function that handles sign-up, sign-in, progress sync and the admin view.
// Storage: Netlify Blobs. Auth: scrypt password hashes + HMAC-signed tokens. No third-party services.
import crypto from "node:crypto";
import { getStore } from "@netlify/blobs";

export const config = { path: "/api/*" };

const APPS = ["anatomy"];
const TOKEN_DAYS = 30;
const MAX_BODY = 600_000;

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
const fail = (msg, status = 400) => json({ error: msg }, status);

const usersStore = () => getStore({ name: "users", consistency: "strong" });
const progressStore = () => getStore({ name: "progress", consistency: "strong" });

const normEmail = (e) => String(e || "").trim().toLowerCase();
const userKey = (email) => crypto.createHash("sha256").update(email).digest("hex");
const validEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && e.length <= 254;
const adminEmails = () => (process.env.ADMIN_EMAIL || "").split(",").map(normEmail).filter(Boolean);
const isAdmin = (email) => adminEmails().includes(normEmail(email));

/* ---- passwords ---- */
const scrypt = (pw, salt) => new Promise((res, rej) => crypto.scrypt(pw, salt, 64, (e, k) => (e ? rej(e) : res(k))));
async function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  return { salt: salt.toString("hex"), hash: (await scrypt(pw, salt)).toString("hex") };
}
async function checkPassword(pw, user) {
  const got = await scrypt(pw, Buffer.from(user.salt, "hex"));
  const want = Buffer.from(user.hash, "hex");
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}

/* ---- tokens (HS256 JWT) ---- */
const secret = () => {
  const s = process.env.JWT_SECRET;
  if (!s || s.length < 16) throw new Error("JWT_SECRET is not set (or too short) in Netlify environment variables.");
  return s;
};
const b64u = (x) => Buffer.from(x).toString("base64url");
function sign(payload) {
  const head = b64u(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body = b64u(JSON.stringify(payload));
  const sig = crypto.createHmac("sha256", secret()).update(head + "." + body).digest("base64url");
  return `${head}.${body}.${sig}`;
}
function verify(token) {
  const parts = String(token || "").split(".");
  if (parts.length !== 3) return null;
  const want = crypto.createHmac("sha256", secret()).update(parts[0] + "." + parts[1]).digest();
  const got = Buffer.from(parts[2], "base64url");
  if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return null;
  try {
    const p = JSON.parse(Buffer.from(parts[1], "base64url").toString());
    return p.exp && p.exp > Date.now() / 1000 ? p : null;
  } catch { return null; }
}
const publicUser = (u) => ({ id: u.id, email: u.email, role: isAdmin(u.email) ? "admin" : "user" });
const issue = (u) => sign({ sub: u.id, email: u.email, exp: Math.floor(Date.now() / 1000) + TOKEN_DAYS * 86400 });

async function authed(req) {
  const m = /^Bearer (.+)$/.exec(req.headers.get("authorization") || "");
  const p = m && verify(m[1]);
  if (!p) return null;
  const u = await usersStore().get(userKey(p.email), { type: "json" });
  return u && u.id === p.sub ? u : null;   // deleted/reset accounts stop working
}

async function readBody(req) {
  const text = await req.text();
  if (text.length > MAX_BODY) throw Object.assign(new Error("Too large"), { status: 413 });
  try { return text ? JSON.parse(text) : {}; } catch { throw Object.assign(new Error("Bad JSON"), { status: 400 }); }
}

export default async (req) => {
  try {
    const url = new URL(req.url);
    const route = url.pathname.replace(/^\/api\/?/, "").replace(/\/$/, "");
    const method = req.method;

    /* ----- sign up ----- */
    if (route === "signup" && method === "POST") {
      const b = await readBody(req);
      const email = normEmail(b.email), pw = String(b.password || "");
      if (!validEmail(email)) return fail("Enter a valid email address.");
      if (pw.length < 8) return fail("Password must be at least 8 characters.");
      const need = process.env.SIGNUP_CODE;
      if (need && String(b.code || "").trim() !== need) return fail("That class code isn't right.", 403);
      const users = usersStore();
      if (await users.get(userKey(email), { type: "json" })) return fail("An account with that email already exists. Try signing in.", 409);
      const { salt, hash } = await hashPassword(pw);
      const user = { id: crypto.randomUUID(), email, salt, hash, created: new Date().toISOString() };
      const res = await users.setJSON(userKey(email), user, { onlyIfNew: true });
      if (res && res.modified === false) return fail("An account with that email already exists. Try signing in.", 409);
      return json({ token: issue(user), user: publicUser(user) });
    }

    /* ----- sign in ----- */
    if (route === "login" && method === "POST") {
      const b = await readBody(req);
      const email = normEmail(b.email);
      const user = await usersStore().get(userKey(email), { type: "json" });
      if (!user || !(await checkPassword(String(b.password || ""), user))) return fail("Email or password is incorrect.", 401);
      return json({ token: issue(user), user: publicUser(user) });
    }

    /* ----- everything below needs a signed-in user ----- */
    const me = await authed(req);
    if (!me) return fail("Please sign in.", 401);

    if (route === "me" && method === "GET") return json({ user: publicUser(me) });

    if (route === "progress") {
      const app = url.searchParams.get("app");
      if (!APPS.includes(app)) return fail("Unknown guide.");
      const key = `${me.id}:${app}`;
      if (method === "GET") {
        const rec = await progressStore().get(key, { type: "json" });
        return json(rec ? { exists: true, data: rec.data, updated: rec.updated } : { exists: false });
      }
      if (method === "PUT") {
        const data = await readBody(req);
        if (!data || typeof data !== "object" || Array.isArray(data)) return fail("Progress must be an object.");
        await progressStore().setJSON(key, { data, updated: new Date().toISOString() });
        return json({ ok: true });
      }
    }

    /* ----- admin ----- */
    if (route.startsWith("admin/")) {
      if (!isAdmin(me.email)) return fail("Admins only.", 403);

      if (route === "admin/users" && method === "GET") {
        const users = usersStore(), prog = progressStore();
        const { blobs } = await users.list();
        const rows = await Promise.all(blobs.map(async ({ key }) => {
          const u = await users.get(key, { type: "json" });
          if (!u) return null;
          const progress = {};
          await Promise.all(APPS.map(async (a) => {
            const r = await prog.get(`${u.id}:${a}`, { type: "json" });
            if (r) progress[a] = r;
          }));
          return { id: u.id, email: u.email, created: u.created, role: isAdmin(u.email) ? "admin" : "user", progress };
        }));
        return json({ users: rows.filter(Boolean) });
      }

      if (route === "admin/reset" && method === "POST") {
        const b = await readBody(req);
        const email = normEmail(b.email), pw = String(b.password || "");
        if (pw.length < 8) return fail("Password must be at least 8 characters.");
        const users = usersStore();
        const u = await users.get(userKey(email), { type: "json" });
        if (!u) return fail("No such student.", 404);
        Object.assign(u, await hashPassword(pw));
        await users.setJSON(userKey(email), u);
        return json({ ok: true });
      }
    }

    return fail("Not found.", 404);
  } catch (e) {
    return fail(e.message || "Server error", e.status || 500);
  }
};
