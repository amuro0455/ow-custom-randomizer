const {
  SUBMISSIONS_KEY,
  readBlobJson,
  writeBlobJson
} = require("../_blob");

const PROMPT = `You are an Overwatch 2 scoreboard OCR parser. Extract the match result from this Korean Overwatch 2 scoreboard screenshot into strict JSON matching this exact schema:
{
  "map": "네팔",
  "mode": "쟁탈",
  "format": "6v6",
  "duration": "12:10",
  "durationSec": 730,
  "winner": "red",
  "blue": [
    { "name": "아무로나미에", "role": "tank", "hero": "윈스턴", "elim": 17, "assist": 7, "death": 9, "dmg": 12182, "heal": 1945, "mit": 19353 }
  ],
  "red": [
    { "name": "TUL", "role": "tank", "hero": "마우가", "elim": 26, "assist": 5, "death": 4, "dmg": 17707, "heal": 1957, "mit": 4529 }
  ]
}
Rules:
- role must be one of "tank", "dps", "support" (blue/red icons: shield=tank, 3 bullets=dps, plus=support).
- hero must be Korean Overwatch 2 hero name (e.g. D.Va, 윈스턴, 자리야, 시그마, 라인하르트, 마우가, 정커퀸, 오리사, 트레이서, 리퍼, 애쉬, 겐지, 솔저: 76, 에코, 한조, 캐서디, 바스티온, 파라, 소전, 솜브라, 시메트라, 프레야, 안란, 시에라, 시온, 아나, 키리코, 모이라, 주노, 메르시, 바티스트, 루시우, 젠야타).
- mode must be one of "쟁탈", "호위", "혼합", "밀기", "플래시포인트", "격돌".
- winner is "blue" or "red" (check which team is on fire / winning score at top or filename).
- Return ONLY valid JSON.`;

module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  try {
    const { id, adminId, adminPw } = req.body || {};
    if (adminId !== "0103" || adminPw !== "0103") {
      return res.status(403).json({ error: "관리자 인증이 필요합니다." });
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return res.status(400).json({
        error: "GEMINI_API_KEY가 설정되지 않았습니다. Vercel 프로젝트 설정(Environment Variables)에 GEMINI_API_KEY를 추가해주세요."
      });
    }

    const submissions = await readBlobJson(SUBMISSIONS_KEY);
    const idx = submissions.findIndex((s) => s.id === id);
    if (idx === -1) {
      return res.status(404).json({ error: "항목을 찾을 수 없습니다." });
    }
    const item = submissions[idx];

    const imgRes = await fetch(item.imageUrl);
    if (!imgRes.ok) {
      return res.status(502).json({ error: "업로드된 이미지를 불러오지 못했습니다." });
    }
    const contentType = imgRes.headers.get("content-type") || "image/jpeg";
    const base64Data = Buffer.from(await imgRes.arrayBuffer()).toString("base64");

    const MODELS = ["gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-2.0-flash"];
    let geminiRes = null;
    let geminiData = null;

    for (const model of MODELS) {
      geminiRes = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [
              {
                parts: [
                  { text: PROMPT },
                  { inline_data: { mime_type: contentType, data: base64Data } }
                ]
              }
            ],
            generationConfig: {
              responseMimeType: "application/json",
              temperature: 0.1
            }
          })
        }
      );

      geminiData = await geminiRes.json();
      if (geminiRes.ok) break;

      const msg = geminiData?.error?.message || "";
      const isTransient = geminiRes.status === 503 || geminiRes.status === 429 || /high demand|overload|unavailable/i.test(msg);
      if (!isTransient) break;
    }

    if (!geminiRes || !geminiRes.ok) {
      const rawMsg = geminiData?.error?.message || "Gemini API 분석 실패";
      const friendlyMsg = /high demand|overload|unavailable/i.test(rawMsg)
        ? "현재 Google Gemini AI 서버에 요청이 몰려 일시적으로 혼잡합니다. 잠시 후 다시 시도해 주세요."
        : rawMsg;
      return res.status(502).json({ error: friendlyMsg });
    }

    const rawText = geminiData?.candidates?.[0]?.content?.parts?.[0]?.text || "";
    const parsedMatch = JSON.parse(rawText);

    item.parsedMatch = parsedMatch;
    item.status = "pending_approval";
    item.parsedAt = new Date().toISOString();
    await writeBlobJson(SUBMISSIONS_KEY, submissions);

    return res.status(200).json({ submission: item });
  } catch (err) {
    return res.status(500).json({ error: err.message || "AI 분석 중 오류가 발생했습니다." });
  }
};
