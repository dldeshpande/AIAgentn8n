import type { CompanyRef } from "@/lib/discover";

/**
 * Public job boards checked live on 2026-12-03. `on` marks the ones searched by default,
 * which keeps a first search fast; the rest can be switched on in the Discover tab.
 */
export const DEFAULT_COMPANIES: (CompanyRef & { on: boolean })[] = [
  // Greenhouse
  { ats: "greenhouse", slug: "stripe", name: "Stripe", on: true },
  { ats: "greenhouse", slug: "airbnb", name: "Airbnb", on: true },
  { ats: "greenhouse", slug: "figma", name: "Figma", on: true },
  { ats: "greenhouse", slug: "coinbase", name: "Coinbase", on: true },
  { ats: "greenhouse", slug: "databricks", name: "Databricks", on: true },
  { ats: "greenhouse", slug: "cloudflare", name: "Cloudflare", on: true },
  { ats: "greenhouse", slug: "anthropic", name: "Anthropic", on: true },
  { ats: "greenhouse", slug: "datadog", name: "Datadog", on: true },
  { ats: "greenhouse", slug: "reddit", name: "Reddit", on: true },
  { ats: "greenhouse", slug: "duolingo", name: "Duolingo", on: true },
  { ats: "greenhouse", slug: "discord", name: "Discord", on: false },
  { ats: "greenhouse", slug: "dropbox", name: "Dropbox", on: false },
  { ats: "greenhouse", slug: "robinhood", name: "Robinhood", on: false },
  { ats: "greenhouse", slug: "gitlab", name: "GitLab", on: false },
  { ats: "greenhouse", slug: "instacart", name: "Instacart", on: false },
  { ats: "greenhouse", slug: "pinterest", name: "Pinterest", on: false },
  { ats: "greenhouse", slug: "lyft", name: "Lyft", on: false },
  { ats: "greenhouse", slug: "twilio", name: "Twilio", on: false },
  { ats: "greenhouse", slug: "asana", name: "Asana", on: false },
  { ats: "greenhouse", slug: "okta", name: "Okta", on: false },
  { ats: "greenhouse", slug: "mongodb", name: "MongoDB", on: false },
  { ats: "greenhouse", slug: "elastic", name: "Elastic", on: false },
  { ats: "greenhouse", slug: "brex", name: "Brex", on: false },
  { ats: "greenhouse", slug: "gusto", name: "Gusto", on: false },
  { ats: "greenhouse", slug: "samsara", name: "Samsara", on: false },
  { ats: "greenhouse", slug: "vercel", name: "Vercel", on: false },
  { ats: "greenhouse", slug: "scaleai", name: "Scale AI", on: false },
  // Lever
  { ats: "lever", slug: "palantir", name: "Palantir", on: true },
  { ats: "lever", slug: "spotify", name: "Spotify", on: true },
  { ats: "lever", slug: "zoox", name: "Zoox", on: false },
  { ats: "lever", slug: "matchgroup", name: "Match Group", on: false },
  // Ashby
  { ats: "ashby", slug: "openai", name: "OpenAI", on: true },
  { ats: "ashby", slug: "notion", name: "Notion", on: true },
  { ats: "ashby", slug: "ramp", name: "Ramp", on: true },
  { ats: "ashby", slug: "linear", name: "Linear", on: true },
  { ats: "ashby", slug: "perplexity", name: "Perplexity", on: false },
  { ats: "ashby", slug: "supabase", name: "Supabase", on: false },
  { ats: "ashby", slug: "vanta", name: "Vanta", on: false },
  { ats: "ashby", slug: "replit", name: "Replit", on: false },
  { ats: "ashby", slug: "elevenlabs", name: "ElevenLabs", on: false },
];
