import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import { AppError } from "@/lib/db";

/**
 * Fetches a job posting page for extraction, with SSRF protection:
 *  - http/https only, default ports only
 *  - every resolved IP is checked at connect time (custom `lookup`), so DNS rebinding and
 *    redirects to internal hosts are blocked, not just the first hostname
 *  - max 3 redirects, 8 s timeout, 2 MB body cap
 * Login-walled or bot-protected sites are not worked around — the user is asked to paste text.
 */

const MAX_BYTES = 2 * 1024 * 1024;
const TIMEOUT_MS = 8000;
const MAX_REDIRECTS = 3;

export function isPublicAddress(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    if (a === 10 || a === 127 || a === 0) return false;
    if (a === 169 && b === 254) return false; // link-local, cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && b === 168) return false;
    if (a === 100 && b >= 64 && b <= 127) return false; // CGNAT
    if (a >= 224) return false; // multicast / reserved
    return true;
  }
  if (net.isIPv6(ip)) {
    const v = ip.toLowerCase();
    if (v === "::1" || v === "::") return false;
    if (v.startsWith("fc") || v.startsWith("fd") || v.startsWith("fe80")) return false;
    const mapped = v.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPublicAddress(mapped[1]);
    return true;
  }
  return false;
}

const guardedLookup: typeof dnsLookup = ((hostname: string, options: unknown, callback: unknown) => {
  const cb = (typeof options === "function" ? options : callback) as (
    err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void;
  const opts = typeof options === "object" && options ? (options as Record<string, unknown>) : {};
  dnsLookup(hostname, { ...opts, all: true }, (err, addresses) => {
    if (err) return cb(err, "");
    const list = addresses as LookupAddress[];
    const blocked = list.find((a) => !isPublicAddress(a.address));
    if (blocked || list.length === 0) {
      return cb(Object.assign(new Error("blocked_address"), { code: "EBLOCKED" }), "");
    }
    if (opts.all) return cb(null, list);
    cb(null, list[0].address, list[0].family);
  });
}) as typeof dnsLookup;

function requestOnce(url: URL): Promise<{ status: number; location?: string; contentType: string; body: string }> {
  return new Promise((resolve, reject) => {
    const mod = url.protocol === "https:" ? https : http;
    const req = mod.get(
      url,
      {
        lookup: guardedLookup,
        timeout: TIMEOUT_MS,
        headers: { "user-agent": "PathwiseJobTracker/0.1 (job posting import)", accept: "text/html,text/plain" },
      },
      (res) => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400 && res.headers.location) {
          res.resume();
          return resolve({ status, location: res.headers.location, contentType: "", body: "" });
        }
        let size = 0;
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => {
          size += c.length;
          if (size > MAX_BYTES) {
            req.destroy();
            reject(new AppError(422, "page_too_large", "That page is too large to import. Paste the job description instead."));
          } else chunks.push(c);
        });
        res.on("end", () =>
          resolve({ status, contentType: String(res.headers["content-type"] ?? ""), body: Buffer.concat(chunks).toString("utf8") }));
        res.on("error", reject);
      },
    );
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", reject);
  });
}

export async function fetchJobPage(rawUrl: string): Promise<{ url: string; text: string; structured: string | null }> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new AppError(422, "invalid_url", "That doesn't look like a valid link.");
  }
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (url.protocol !== "http:" && url.protocol !== "https:") throw new AppError(422, "invalid_url", "Only http(s) links are supported.");
    if (url.port && url.port !== "80" && url.port !== "443") throw new AppError(422, "invalid_url", "Links with custom ports are not supported.");
    if (url.username || url.password) throw new AppError(422, "invalid_url", "Links with credentials are not supported.");
    // Node does not call `lookup` for IP-literal hosts, so those must be checked here.
    const host = url.hostname.replace(/^\[|\]$/g, "");
    if (net.isIP(host) && !isPublicAddress(host)) throw new AppError(422, "blocked_url", "That address can't be fetched.");
    let res;
    try {
      res = await requestOnce(url);
    } catch (err) {
      if (err instanceof AppError) throw err;
      const blocked = (err as NodeJS.ErrnoException).code === "EBLOCKED";
      throw new AppError(422, blocked ? "blocked_url" : "fetch_failed", blocked
        ? "That address can't be fetched."
        : "Couldn't read that page. Paste the job description text instead.");
    }
    if (res.location) {
      url = new URL(res.location, url);
      continue;
    }
    if (res.status === 401 || res.status === 403 || res.status === 429 || res.status === 999) {
      throw new AppError(422, "page_protected", "That site blocks automatic reading (often a login wall). Paste the job description text instead.");
    }
    if (res.status >= 400) throw new AppError(422, "fetch_failed", `The page returned HTTP ${res.status}. Paste the text instead.`);
    const { text, structured } = htmlToText(res.body, res.contentType);
    if (text.length < 200 && !structured) {
      throw new AppError(422, "page_empty", "That page has little readable text (it may need JavaScript). Paste the job description instead.");
    }
    return { url: url.toString(), text, structured };
  }
  throw new AppError(422, "too_many_redirects", "That link redirects too many times.");
}

/** Readable text + any schema.org JobPosting JSON-LD (a reliable structured source when present). */
export function htmlToText(html: string, contentType = "text/html"): { text: string; structured: string | null } {
  if (!contentType.includes("html")) return { text: html.slice(0, 60_000), structured: null };
  let structured: string | null = null;
  for (const m of html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const data = JSON.parse(m[1]);
      const items = (Array.isArray(data) ? data : data["@graph"] ?? [data]) as Record<string, unknown>[];
      const job = items.find((i) => i && i["@type"] === "JobPosting");
      if (job) {
        structured = JSON.stringify(job).slice(0, 20_000);
        break;
      }
    } catch {
      /* ignore malformed JSON-LD */
    }
  }
  const text = html
    .replace(/<(script|style|noscript|svg|nav|footer|header)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>|<\/(p|div|li|h[1-6]|tr)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim()
    .slice(0, 60_000);
  return { text, structured };
}
