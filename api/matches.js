const { EXTRA_MATCHES_KEY, readBlobJson } = require("./_blob");

module.exports = async function handler(req, res) {
  if (req.method !== "GET") {
    return res.status(405).json({ error: "Method not allowed" });
  }
  try {
    const matches = await readBlobJson(EXTRA_MATCHES_KEY);
    return res.status(200).json({ matches });
  } catch (err) {
    return res.status(500).json({ error: err.message || "Failed to load matches" });
  }
};
