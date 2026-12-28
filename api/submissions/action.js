const {
  SUBMISSIONS_KEY,
  EXTRA_MATCHES_KEY,
  readBlobJson,
  writeBlobJson
} = require("../_blob");

module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  try {
    const { id, action, adminId, adminPw, parsedMatch } = req.body || {};
    if (adminId !== "0103" || adminPw !== "0103") {
      return res.status(403).json({ error: "관리자 인증이 필요합니다." });
    }

    const submissions = await readBlobJson(SUBMISSIONS_KEY);
    const idx = submissions.findIndex((s) => s.id === id);
    if (idx === -1) {
      return res.status(404).json({ error: "항목을 찾을 수 없습니다." });
    }

    const item = submissions[idx];

    if (action === "set_parsed") {
      if (!parsedMatch) {
        return res.status(400).json({ error: "parsedMatch 데이터가 필요합니다." });
      }
      item.parsedMatch = parsedMatch;
      item.status = "pending_approval";
      item.parsedAt = new Date().toISOString();
      await writeBlobJson(SUBMISSIONS_KEY, submissions);
      return res.status(200).json({ submission: item });
    }

    if (action === "approve") {
      if (!item.parsedMatch) {
        return res.status(400).json({ error: "아직 AI가 분석한 경기 데이터가 없습니다. (자정 분석 후 승인 가능)" });
      }
      const extra = await readBlobJson(EXTRA_MATCHES_KEY);
      const nextId = 7 + extra.length;
      const matchObj = { ...item.parsedMatch, id: nextId };
      extra.push(matchObj);
      await writeBlobJson(EXTRA_MATCHES_KEY, extra);

      item.status = "approved";
      item.approvedAt = new Date().toISOString();
      await writeBlobJson(SUBMISSIONS_KEY, submissions);
      return res.status(200).json({ submission: item, match: matchObj });
    }

    if (action === "reject") {
      item.status = "rejected";
      item.rejectedAt = new Date().toISOString();
      await writeBlobJson(SUBMISSIONS_KEY, submissions);
      return res.status(200).json({ submission: item });
    }

    if (action === "delete") {
      submissions.splice(idx, 1);
      await writeBlobJson(SUBMISSIONS_KEY, submissions);
      return res.status(200).json({ deleted: id });
    }

    return res.status(400).json({ error: "지원하지 않는 작업입니다." });
  } catch (err) {
    return res.status(500).json({ error: err.message || "요청 처리 실패" });
  }
};
