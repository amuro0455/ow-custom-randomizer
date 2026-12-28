const {
  EXTRA_MATCHES_KEY,
  MATCH_OVERRIDES_KEY,
  readBlobJson,
  writeBlobJson
} = require("./_blob");

module.exports = async function handler(req, res) {
  if (req.method === "GET") {
    try {
      const [matches, rawOverrides] = await Promise.all([
        readBlobJson(EXTRA_MATCHES_KEY),
        readBlobJson(MATCH_OVERRIDES_KEY)
      ]);
      const overrides = rawOverrides && !Array.isArray(rawOverrides) ? rawOverrides : {};
      return res.status(200).json({ matches, overrides });
    } catch (err) {
      return res.status(500).json({ error: err.message || "Failed to load matches" });
    }
  }

  if (req.method === "POST") {
    try {
      const { matchId, team, playerIndex, hero, role, adminId, adminPw } = req.body || {};
      if (adminId !== "0103" || adminPw !== "0103") {
        return res.status(403).json({ error: "관리자 인증이 필요합니다." });
      }
      if (!matchId || (team !== "blue" && team !== "red") || typeof playerIndex !== "number" || !hero) {
        return res.status(400).json({ error: "잘못된 수정 요청입니다." });
      }

      const extra = await readBlobJson(EXTRA_MATCHES_KEY);
      const extraMatch = extra.find((m) => String(m.id) === String(matchId));
      if (extraMatch && extraMatch[team] && extraMatch[team][playerIndex]) {
        extraMatch[team][playerIndex].hero = hero;
        if (role) extraMatch[team][playerIndex].role = role;
        await writeBlobJson(EXTRA_MATCHES_KEY, extra);
        return res.status(200).json({ ok: true, matchId, team, playerIndex, hero, role });
      }

      const rawOverrides = await readBlobJson(MATCH_OVERRIDES_KEY);
      const overrides = rawOverrides && !Array.isArray(rawOverrides) ? rawOverrides : {};
      const mKey = String(matchId);
      if (!overrides[mKey]) overrides[mKey] = {};
      overrides[mKey][`${team}:${playerIndex}`] = { hero, role };
      await writeBlobJson(MATCH_OVERRIDES_KEY, overrides);

      return res.status(200).json({ ok: true, matchId, team, playerIndex, hero, role });
    } catch (err) {
      return res.status(500).json({ error: err.message || "경기 수정 저장 실패" });
    }
  }

  return res.status(405).json({ error: "Method not allowed" });
};
