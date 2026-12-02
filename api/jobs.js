const ALLOWED_HOSTS = new Set(["jobs.lever.co", "jobs.eu.lever.co", "jobs.ashbyhq.com", "boards.greenhouse.io", "jobs.smartrecruiters.com", "careers.smartrecruiters.com"]);
const WORKDAY_SUFFIX = ".myworkdayjobs.com";

function parseBoard(raw) {
  const url = new URL(raw.url);
  const host = url.hostname.toLowerCase();
  const workday = host.endsWith(WORKDAY_SUFFIX);
  if (url.protocol !== "https:" || (!ALLOWED_HOSTS.has(host) && !workday)) {
    throw new Error("支持 Lever、Ashby、Greenhouse、SmartRecruiters 和 Workday 官方招聘板");
  }
  const parts = url.pathname.split("/").filter(Boolean);
  const slug = workday ? (parts.length > 1 && /^\w{2}-\w{2}$/i.test(parts[0]) ? parts[1] : parts[0]) : parts[0];
  if (!slug || !/^[a-zA-Z0-9._-]{1,100}$/.test(slug)) throw new Error("招聘板 URL 格式不正确");
  let provider = "lever";
  if (host.includes("ashbyhq")) provider = "ashby";
  else if (host.includes("greenhouse")) provider = "greenhouse";
  else if (host.includes("smartrecruiters")) provider = "smartrecruiters";
  else if (workday) provider = "workday";
  return { url, slug, provider, tenant: workday ? host.split(".")[0] : null, company: String(raw.company || slug).slice(0, 100) };
}

function cleanText(value) {
  return String(value ?? "").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
}

function normalizeLever(item, board, fetchedAt) {
  return { id: "lever:" + item.id, title: cleanText(item.text), company: board.company,
    location: cleanText(item.categories?.location || item.workplaceType || ""),
    department: cleanText(item.categories?.department || item.categories?.team || ""),
    employmentType: cleanText(item.categories?.commitment || ""),
    description: cleanText(item.descriptionPlain || item.description || item.openingPlain || ""),
    url: item.hostedUrl || item.applyUrl || board.url.href, source: "Lever", boardUrl: board.url.href,
    publishedAt: item.createdAt ? new Date(item.createdAt).toISOString() : null, fetchedAt };
}

function normalizeGreenhouse(item, board, fetchedAt) {
  const offices = (item.offices || []).map(x => x.name).filter(Boolean);
  const departments = (item.departments || []).map(x => x.name).filter(Boolean);
  return { id: "greenhouse:" + item.id, title: cleanText(item.title), company: board.company,
    location: cleanText(offices.join(", ") || item.location?.name || ""),
    department: cleanText(departments.join(", ")), employmentType: "", description: cleanText(item.content || ""),
    url: item.absolute_url || board.url.href, source: "Greenhouse", boardUrl: board.url.href,
    publishedAt: item.first_published || item.updated_at || null, fetchedAt };
}

function normalizeAshby(item, board, fetchedAt) {
  return { id: "ashby:" + (item.id || item.jobUrl), title: cleanText(item.title), company: board.company,
    location: cleanText(item.location || (item.locations || []).join(", ")),
    department: cleanText(item.department || item.team || ""), employmentType: cleanText(item.employmentType || ""),
    description: cleanText(item.descriptionPlain || item.descriptionHtml || ""),
    url: item.jobUrl || item.applyUrl || board.url.href, source: "Ashby", boardUrl: board.url.href,
    publishedAt: item.publishedAt || item.updatedAt || null, fetchedAt };
}

function normalizeSmartRecruiters(item, board, fetchedAt) {
  const loc = item.location || {};
  const location = [loc.city, loc.region, loc.country].filter(Boolean).join(", ") || item.location?.fullLocation || "";
  const dept = item.department?.label || item.department || "";
  return { id: "smartrecruiters:" + item.id, title: cleanText(item.name || item.title), company: board.company,
    location: cleanText(location), department: cleanText(dept),
    employmentType: cleanText(item.typeOfEmployment?.label || item.typeOfEmployment || ""),
    description: cleanText(item.jobAd?.sections?.jobDescription?.text || item.jobAd?.sections?.qualifications?.text || ""),
    url: item.postingUrl || item.jobAdUrl || item.applyUrl || `https://jobs.smartrecruiters.com/${board.slug}/${item.id}`,
    source: "SmartRecruiters", boardUrl: board.url.href, publishedAt: item.releasedDate || item.createdOn || null, fetchedAt };
}

function normalizeWorkday(item, board, fetchedAt) {
  const location = item.locationsText || (item.locations || []).map(x => x.descriptor || x).join(", ");
  return { id: "workday:" + (item.id || item.externalPath), title: cleanText(item.title), company: board.company,
    location: cleanText(location), department: cleanText(item.jobFamily || item.jobCategory || ""),
    employmentType: cleanText(item.timeType || ""), description: cleanText(item.bulletFields?.join(" ") || item.jobDescription || ""),
    url: item.externalPath ? new URL(item.externalPath, board.url.origin).href : board.url.href,
    source: "Workday", boardUrl: board.url.href, publishedAt: item.postedOn || null, fetchedAt };
}

async function fetchJson(url, options = {}) {
  const response = await fetch(url, { headers: { Accept: "application/json", "User-Agent": "CareerNavigator/1.0" }, signal: AbortSignal.timeout(20000), ...options });
  if (!response.ok) throw new Error(`招聘接口返回 HTTP ${response.status}`);
  return response.json();
}

async function fetchBoard(board) {
  const fetchedAt = new Date().toISOString();
  let list = [];
  if (board.provider === "workday") {
    const endpoint = `${board.url.origin}/wday/cxs/${encodeURIComponent(board.tenant)}/${encodeURIComponent(board.slug)}/jobs`;
    // Workday CXS rejects limits above 20 with HTTP 400.
    // Read up to five pages (100 postings) and stop when the board is exhausted.
    for (let offset = 0; offset < 100; offset += 20) {
      const data = await fetchJson(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ limit: 20, offset, searchText: "", appliedFacets: {} }) });
      const page = data.jobPostings || [];
      list.push(...page);
      if (page.length < 20 || list.length >= (Number(data.total) || Infinity)) break;
    }
  } else if (board.provider === "smartrecruiters") {
    const endpoint = `https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(board.slug)}/postings?limit=100&offset=0`;
    const data = await fetchJson(endpoint);
    list = data.content || [];
  } else if (board.provider === "ashby") {
    const endpoint = `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(board.slug)}?includeCompensation=true`;
    const data = await fetchJson(endpoint);
    list = Array.isArray(data) ? data : (data.jobs || []);
  } else {
    const endpoint = board.url.hostname === "jobs.eu.lever.co"
      ? `https://api.eu.lever.co/v0/postings/${encodeURIComponent(board.slug)}?mode=json`
      : board.provider === "greenhouse"
        ? `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(board.slug)}/jobs?content=true`
        : `https://api.lever.co/v0/postings/${encodeURIComponent(board.slug)}?mode=json`;
    const data = await fetchJson(endpoint);
    list = Array.isArray(data) ? data : (data.jobs || []);
  }
  const normalizer = { lever: normalizeLever, greenhouse: normalizeGreenhouse, ashby: normalizeAshby, smartrecruiters: normalizeSmartRecruiters, workday: normalizeWorkday }[board.provider];
  const jobs = list.map(item => normalizer(item, board, fetchedAt));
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
      try { const board = parseBoard(raw); return await fetchBoard(board); }
      catch (error) { return { jobs: [], board: null, error: { company: String(raw?.company || raw?.url || "未知来源"), message: error.message } }; }
    }));
    const jobs = results.flatMap(result => result.jobs || []);
    const boards = results.map(result => result.board).filter(Boolean);
    const errors = results.map(result => result.error).filter(Boolean);
    return res.status(200).json({ jobs, boards, errors, fetchedAt: new Date().toISOString() });
  } catch (error) { return res.status(400).json({ error: error.message || "请求格式错误" }); }
}
