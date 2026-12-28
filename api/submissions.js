const { put } = require("@vercel/blob");
const { SUBMISSIONS_KEY, readBlobJson, writeBlobJson } = require("./_blob");

module.exports = async function handler(req, res) {
  if (req.method === "GET") {
    try {
      const submissions = await readBlobJson(SUBMISSIONS_KEY);
      return res.status(200).json({ submissions });
    } catch (err) {
      return res.status(500).json({ error: err.message || "Failed to load submissions" });
    }
  }

  if (req.method === "POST") {
    try {
      const { filename, imageDataUrl, uploader, note } = req.body || {};
      if (!imageDataUrl || typeof imageDataUrl !== "string") {
        return res.status(400).json({ error: "이미지 데이터가 필요합니다." });
      }
      const match = imageDataUrl.match(/^data:image\/(png|jpeg|jpg|webp);base64,(.+)$/i);
      if (!match) {
        return res.status(400).json({ error: "PNG, JPG, WEBP 이미지만 첨부할 수 있습니다." });
      }

      const ext = match[1].toLowerCase() === "jpeg" ? "jpg" : match[1].toLowerCase();
      const id = `sub_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const savedName = `${id}.${ext}`;
      const buffer = Buffer.from(match[2], "base64");

      const [blob, submissions] = await Promise.all([
        put(`uploads/${savedName}`, buffer, {
          access: "public",
          addRandomSuffix: false,
          contentType: `image/${ext === "jpg" ? "jpeg" : ext}`
        }),
        readBlobJson(SUBMISSIONS_KEY)
      ]);
      const entry = {
        id,
        filename: String(filename || savedName).slice(0, 80),
        imageUrl: blob.url,
        uploader: String(uploader || "익명").trim().slice(0, 20) || "익명",
        note: String(note || "").trim().slice(0, 120),
        status: "pending_parse",
        createdAt: new Date().toISOString(),
        parsedMatch: null
      };
      submissions.unshift(entry);
      await writeBlobJson(SUBMISSIONS_KEY, submissions);

      return res.status(201).json({ submission: entry });
    } catch (err) {
      return res.status(500).json({ error: err.message || "업로드 실패" });
    }
  }

  return res.status(405).json({ error: "Method not allowed" });
};
