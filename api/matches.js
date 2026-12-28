const {
  EXTRA_MATCHES_KEY,
  MATCH_OVERRIDES_KEY,
  MATCH_HISTORY_LOG_KEY,
  readBlobJson,
  writeBlobJson
} = require("./_blob");

function getKstDateString() {
  return new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
}

module.exports = async function handler(req, res) {
  if (req.method === "GET") {
    try {
      const [matches, rawOverrides, historyLog] = await Promise.all([
        readBlobJson(EXTRA_MATCHES_KEY),
        readBlobJson(MATCH_OVERRIDES_KEY),
        readBlobJson(MATCH_HISTORY_LOG_KEY)
      ]);
      const overrides = rawOverrides && !Array.isArray(rawOverrides) ? rawOverrides : {};
      return res.status(200).json({
        matches,
        overrides,
        historyLog: Array.isArray(historyLog) ? historyLog : []
      });
    } catch (err) {
      return res.status(500).json({ error: err.message || "Failed to load matches" });
    }
  }

  if (req.method === "POST") {
    try {
      const { matchId, changes, team, playerIndex, hero, role, adminId, adminPw } = req.body || {};
      if (adminId !== "0103" || adminPw !== "0103") {
        return res.status(403).json({ error: "관리자 인증이 필요합니다." });
      }

      const changeList = Array.isArray(changes)
        ? changes
        : team && typeof playerIndex === "number" && hero
        ? [{ team, playerIndex, hero, role }]
        : [];

      if (!matchId || changeList.length === 0) {
        return res.status(400).json({ error: "저장할 변경 내역이 없습니다." });
      }

      const savedAt = new Date().toISOString();
      const kstDate = getKstDateString();

      const [extra, rawOverrides, rawHistory] = await Promise.all([
        readBlobJson(EXTRA_MATCHES_KEY),
        readBlobJson(MATCH_OVERRIDES_KEY),
        readBlobJson(MATCH_HISTORY_LOG_KEY)
      ]);

      const extraMatch = extra.find((m) => String(m.id) === String(matchId));
      const writes = [];

      if (extraMatch) {
        for (const c of changeList) {
          if ((c.team === "blue" || c.team === "red") && typeof c.playerIndex === "number" && extraMatch[c.team]?.[c.playerIndex]) {
            extraMatch[c.team][c.playerIndex].hero = c.hero;
            if (c.role) extraMatch[c.team][c.playerIndex].role = c.role;
          }
        }
        extraMatch.updatedAt = savedAt;
        extraMatch.savedDate = kstDate;
        writes.push(writeBlobJson(EXTRA_MATCHES_KEY, extra));
      } else {
        const overrides = rawOverrides && !Array.isArray(rawOverrides) ? rawOverrides : {};
        const mKey = String(matchId);
        if (!overrides[mKey]) overrides[mKey] = {};
        for (const c of changeList) {
          if ((c.team === "blue" || c.team === "red") && typeof c.playerIndex === "number") {
            overrides[mKey][`${c.team}:${c.playerIndex}`] = {
              hero: c.hero,
              role: c.role,
              updatedAt: savedAt,
              date: kstDate
            };
          }
        }
        writes.push(writeBlobJson(MATCH_OVERRIDES_KEY, overrides));
      }

      const historyLog = Array.isArray(rawHistory) ? rawHistory : [];
      historyLog.push({
        date: kstDate,
        savedAt,
        matchId: String(matchId),
        changes: changeList
      });
      writes.push(writeBlobJson(MATCH_HISTORY_LOG_KEY, historyLog));

      await Promise.all(writes);

      return res.status(200).json({
        ok: true,
        matchId,
        date: kstDate,
        savedAt,
        historyLog
      });
    } catch (err) {
      return res.status(500).json({ error: err.message || "경기 수정 저장 실패" });
    }
  }

  return res.status(405).json({ error: "Method not allowed" });
};
