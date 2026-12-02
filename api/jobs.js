const ALLOWED_HOSTS = new Set(["jobs.lever.co", "jobs.eu.lever.co", "jobs.ashbyhq.com", "boards.greenhouse.io"]);

function parseBoard(raw) {
  const url = new URL(raw.url);
  if (url.protocol !== "https:" || !ALLOWED_HOSTS.has(url.hostname)) {
    throw new Error("仅支持 jobs.lever.co、jobs.eu.lever.co、jobs.ashbyhq.com 官方招聘板");
  }
  const slug = url.pathname.split("/").filter(Boolean)[0];
  if (!slug || !/^[a-zA-Z0-9._-]{1,100}$/.test(slug)) throw new Error("招聘板 URL 格式不正确");
  const provider = url.hostname.includes("ashbyhq") ? "ashby" : url.hostname.includes("greenhouse") ? "greenhouse" : "lever";
  return { url, slug, provider, company: String(raw.company || slug).slice(0, 100) };
}

function cleanText(value) {
  return String(value ?? "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
}

function normalizeLever(item, board, fetchedAt) {
  const location = item.categories?.location || item.workplaceType || "";
  return {
    id: "lever:" + item.id,
    title: cleanText(item.text),
    company: board.company,
    location: cleanText(location),
    department: cleanText(item.categories?.department || item.categories?.team || ""),
    employmentType: cleanText(item.categories?.commitment || ""),
    description: cleanText(item.descriptionPlain || item.description || item.openingPlain || ""),
    url: item.hostedUrl || item.applyUrl || board.url.href,
    source: "Lever",
    boardUrl: board.url.href,
    publishedAt: item.createdAt ? new Date(item.createdAt).toISOString() : null,
    fetchedAt
  };
}

function normalizeGreenhouse(item, board, fetchedAt) {
  const offices = (item.offices || []).map(x => x.name).filter(Boolean);
  const departments = (item.departments || []).map(x => x.name).filter(Boolean);
  return {
    id: "greenhouse:" + item.id,
    title: cleanText(item.title),
    company: board.company,
    location: cleanText(offices.join(", ") || item.location?.name || ""),
    department: cleanText(departments.join(", ")),
    employmentType: "",
    description: cleanText(item.content || ""),
    url: item.absolute_url || board.url.href,
    source: "Greenhouse",
    boardUrl: board.url.href,
    publishedAt: item.first_published || item.updated_at || null,
    fetchedAt
  };
}

function normalizeAshby(item, board, fetchedAt) {
  return {
    id: "ashby:" + (item.id || item.jobUrl),
    title: cleanText(item.title),
    company: board.company,
    location: cleanText(item.location || (item.locations || []).join(", ")),
    department: cleanText(item.department || item.team || ""),
    employmentType: cleanText(item.employmentType || ""),
    description: cleanText(item.descriptionPlain || item.descriptionHtml || ""),
    url: item.jobUrl || item.applyUrl || board.url.href,
    source: "Ashby",
    boardUrl: board.url.href,
    publishedAt: item.publishedAt || item.updatedAt || null,
    fetchedAt
  };
}

async function fetchBoard(board) {
  const fetchedAt = new Date().toISOString();
  let endpoint;
  if (board.provider === "ashby") {
    endpoint = `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(board.slug)}?includeCompensation=true`;
  } else if (board.url.hostname === "jobs.eu.lever.co") {
    endpoint = `https://api.eu.lever.co/v0/postings/${encodeURIComponent(board.slug)}?mode=json`;
  } else {
    endpoint = `https://api.lever.co/v0/postings/${encodeURIComponent(board.slug)}?mode=json`;
  }
  const response = await fetch(endpoint, { headers: { Accept: "application/json", "User-Agent": "CareerNavigator/1.0" }, signal: AbortSignal.timeout(18000) });
  if (!response.ok) throw new Error(`招聘接口返回 HTTP ${response.status}`);
  const data = await response.json();
  const list = Array.isArray(data) ? data : (data.jobs || []);
  const jobs = list.map(item => board.provider === "ashby"
    ? normalizeAshby(item, board, fetchedAt)
    : normalizeLever(item, board, fetchedAt));
  return { jobs, board: { company: board.company, provider: board.provider, url: board.url.href, count: jobs.length, fetchedAt } };
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body;
    const boardsInput = Array.isArray(body?.boards) ? body.boards.slice(0, 12) : [];
    if (!boardsInput.length) return res.status(400).json({ error: "请至少提供一个招聘板 URL" });
    const results = await Promise.all(boardsInput.map(async raw => {
      try {
        const board = parseBoard(raw);
        return await fetchBoard(board);
      } catch (error) {
        return { jobs: [], board: null, error: { company: String(raw?.company || raw?.url || "未知来源"), message: error.message } };
      }
    }));
    const jobs = results.flatMap(result => result.jobs || []);
    const boards = results.map(result => result.board).filter(Boolean);
    const errors = results.map(result => result.error).filter(Boolean);
    return res.status(200).json({ jobs, boards, errors, fetchedAt: new Date().toISOString() });
  } catch (error) {
    return res.status(400).json({ error: error.message || "请求格式错误" });
  }
}
