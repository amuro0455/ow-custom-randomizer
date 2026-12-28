const http = require("http");
const fs = require("fs");
const path = require("path");

const PORT = process.env.PORT || 8090;
const ROOT = __dirname;
const UPLOADS_DIR = path.join(ROOT, "uploads");
const DATA_DIR = path.join(ROOT, "data");
const SUBMISSIONS_FILE = path.join(DATA_DIR, "submissions.json");
const EXTRA_MATCHES_FILE = path.join(DATA_DIR, "extra-matches.json");

fs.mkdirSync(UPLOADS_DIR, { recursive: true });
fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(SUBMISSIONS_FILE)) fs.writeFileSync(SUBMISSIONS_FILE, "[]", "utf8");
if (!fs.existsSync(EXTRA_MATCHES_FILE)) fs.writeFileSync(EXTRA_MATCHES_FILE, "[]", "utf8");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml"
};

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return [];
  }
}

function writeJson(file, data) {
  fs.writeFileSync(file, JSON.stringify(data, null, 2), "utf8");
}

function sendJson(res, status, payload) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(payload));
}

function collectBody(req, maxBytes = 15 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error("Payload too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"));
      } catch (err) {
        reject(err);
      }
    });
    req.on("error", reject);
  });
}

const server = http.createServer(async (req, res) => {
  const urlPath = (req.url || "/").split("?")[0];

  // API: GET approved extra matches
  if (req.method === "GET" && urlPath === "/api/matches") {
    return sendJson(res, 200, { matches: readJson(EXTRA_MATCHES_FILE) });
  }

  // API: GET submissions queue
  if (req.method === "GET" && urlPath === "/api/submissions") {
    return sendJson(res, 200, { submissions: readJson(SUBMISSIONS_FILE) });
  }

  // API: POST new screenshot submission
  if (req.method === "POST" && urlPath === "/api/submissions") {
    try {
      const body = await collectBody(req);
      const { filename, imageDataUrl, uploader, note } = body;
      if (!imageDataUrl || typeof imageDataUrl !== "string") {
        return sendJson(res, 400, { error: "이미지 데이터가 필요합니다." });
      }
      const match = imageDataUrl.match(/^data:image\/(png|jpeg|jpg|webp);base64,(.+)$/i);
      if (!match) {
        return sendJson(res, 400, { error: "PNG, JPG, WEBP 이미지만 첨부할 수 있습니다." });
      }

      const ext = match[1].toLowerCase() === "jpeg" ? "jpg" : match[1].toLowerCase();
      const id = `sub_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const savedName = `${id}.${ext}`;
      fs.writeFileSync(path.join(UPLOADS_DIR, savedName), Buffer.from(match[2], "base64"));

      const submissions = readJson(SUBMISSIONS_FILE);
      const entry = {
        id,
        filename: String(filename || savedName).slice(0, 80),
        imageUrl: `uploads/${savedName}`,
        uploader: String(uploader || "익명").trim().slice(0, 20) || "익명",
        note: String(note || "").trim().slice(0, 120),
        status: "pending_parse", // pending_parse -> pending_approval -> approved | rejected
        createdAt: new Date().toISOString(),
        parsedMatch: null
      };
      submissions.unshift(entry);
      writeJson(SUBMISSIONS_FILE, submissions);
      return sendJson(res, 201, { submission: entry });
    } catch (err) {
      return sendJson(res, 400, { error: err.message || "업로드 실패" });
    }
  }

  // API: Admin AI parse via GEMINI_API_KEY
  if (req.method === "POST" && urlPath === "/api/submissions/ai-parse") {
    try {
      const body = await collectBody(req);
      const { id, adminId, adminPw } = body;
      if (adminId !== "0103" || adminPw !== "0103") {
        return sendJson(res, 403, { error: "관리자 인증이 필요합니다." });
      }
      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) {
        return sendJson(res, 400, {
          error: "GEMINI_API_KEY 환경변수가 없습니다. 수동 입력/분석을 이용하거나 GEMINI_API_KEY를 설정하세요."
        });
      }
      const submissions = readJson(SUBMISSIONS_FILE);
      const item = submissions.find((s) => s.id === id);
      if (!item) return sendJson(res, 404, { error: "항목을 찾을 수 없습니다." });

      const localImg = path.join(ROOT, item.imageUrl);
      const base64Data = fs.readFileSync(localImg).toString("base64");
      const ext = path.extname(localImg).toLowerCase() === ".png" ? "image/png" : "image/jpeg";
      const geminiRes = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ parts: [{ text: "Extract Overwatch 2 Korean scoreboard to JSON with map, mode, format, duration, durationSec, winner(blue|red), blue[], red[] where each player has name, role(tank|dps|support), hero, elim, assist, death, dmg, heal, mit." }, { inline_data: { mime_type: ext, data: base64Data } }] }],
            generationConfig: { responseMimeType: "application/json", temperature: 0.1 }
          })
        }
      );
      const gData = await geminiRes.json();
      if (!geminiRes.ok) return sendJson(res, 502, { error: gData?.error?.message || "Gemini API 분석 실패" });
      item.parsedMatch = JSON.parse(gData.candidates[0].content.parts[0].text);
      item.status = "pending_approval";
      item.parsedAt = new Date().toISOString();
      writeJson(SUBMISSIONS_FILE, submissions);
      return sendJson(res, 200, { submission: item });
    } catch (err) {
      return sendJson(res, 500, { error: err.message || "AI 분석 실패" });
    }
  }

  // API: Admin approve / reject / delete submission
  if (req.method === "POST" && urlPath === "/api/submissions/action") {
    try {
      const body = await collectBody(req);
      const { id, action, adminId, adminPw, parsedMatch } = body;
      if (adminId !== "0103" || adminPw !== "0103") {
        return sendJson(res, 403, { error: "관리자 인증이 필요합니다." });
      }

      const submissions = readJson(SUBMISSIONS_FILE);
      const idx = submissions.findIndex((s) => s.id === id);
      if (idx === -1) return sendJson(res, 404, { error: "항목을 찾을 수 없습니다." });

      const item = submissions[idx];
      if (action === "set_parsed") {
        if (!parsedMatch) {
          return sendJson(res, 400, { error: "parsedMatch 데이터가 필요합니다." });
        }
        item.parsedMatch = parsedMatch;
        item.status = "pending_approval";
        item.parsedAt = new Date().toISOString();
        writeJson(SUBMISSIONS_FILE, submissions);
        return sendJson(res, 200, { submission: item });
      }
      if (action === "approve") {
        if (!item.parsedMatch) {
          return sendJson(res, 400, { error: "아직 AI가 분석한 경기 데이터가 없습니다. (자정 분석 후 승인 가능)" });
        }
        const extra = readJson(EXTRA_MATCHES_FILE);
        const nextId = 7 + extra.length;
        const matchObj = { ...item.parsedMatch, id: nextId };
        extra.push(matchObj);
        writeJson(EXTRA_MATCHES_FILE, extra);
        item.status = "approved";
        item.approvedAt = new Date().toISOString();
        writeJson(SUBMISSIONS_FILE, submissions);
        return sendJson(res, 200, { submission: item, match: matchObj });
      }

      if (action === "reject") {
        item.status = "rejected";
        item.rejectedAt = new Date().toISOString();
        writeJson(SUBMISSIONS_FILE, submissions);
        return sendJson(res, 200, { submission: item });
      }

      if (action === "delete") {
        submissions.splice(idx, 1);
        writeJson(SUBMISSIONS_FILE, submissions);
        return sendJson(res, 200, { deleted: id });
      }

      return sendJson(res, 400, { error: "지원하지 않는 작업입니다." });
    } catch (err) {
      return sendJson(res, 400, { error: err.message || "요청 처리 실패" });
    }
  }

  // Static files
  const safePath = path.normalize(urlPath === "/" ? "/index.html" : urlPath).replace(/^(\.\.[/\\])+/, "");
  const fullPath = path.join(ROOT, safePath);
  if (!fullPath.startsWith(ROOT) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    return res.end("Not found");
  }

  const ext = path.extname(fullPath).toLowerCase();
  res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
  fs.createReadStream(fullPath).pipe(res);
});

server.listen(PORT, () => {
  console.log(`Purudang.GG test server running at http://localhost:${PORT}`);
});
