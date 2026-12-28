const { put, list } = require("@vercel/blob");

const SUBMISSIONS_KEY = "data/submissions.json";
const EXTRA_MATCHES_KEY = "data/extra-matches.json";
const MATCH_OVERRIDES_KEY = "data/match-overrides.json";
const MATCH_HISTORY_LOG_KEY = "data/match-history-log.json";

async function readBlobJson(pathname) {
  const { blobs } = await list({ prefix: pathname, limit: 1 });
  const exact = blobs.find((b) => b.pathname === pathname);
  if (!exact) return [];
  const res = await fetch(`${exact.url}?t=${Date.now()}`, { cache: "no-store" });
  if (!res.ok) return [];
  return res.json();
}

async function writeBlobJson(pathname, data) {
  await put(pathname, JSON.stringify(data, null, 2), {
    access: "public",
    addRandomSuffix: false,
    allowOverwrite: true,
    cacheControlMaxAge: 0,
    contentType: "application/json"
  });
}

module.exports = {
  SUBMISSIONS_KEY,
  EXTRA_MATCHES_KEY,
  MATCH_OVERRIDES_KEY,
  MATCH_HISTORY_LOG_KEY,
  readBlobJson,
  writeBlobJson
};
