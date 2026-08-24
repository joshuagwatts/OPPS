/** OPPS gamification — stars for timely, complete, readable applications. */

export const STAR_RUBRIC = [
  { id: "complete", label: "All questions answered", weight: 1 },
  { id: "timely", label: "Submitted before deadline / within sprint", weight: 1 },
  { id: "fit", label: "Answers grounded in your KIT", weight: 1 },
  { id: "read", label: "Reading level matches the ask", weight: 1 },
  { id: "outreach", label: "Outreach / follow-up logged", weight: 1 },
];

const SPRINT_MS = 7 * 24 * 60 * 60 * 1000;

function words(text) {
  return String(text || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

/** Flesch-Kincaid-ish grade estimate (US). */
export function readingGrade(text) {
  const t = String(text || "").replace(/\s+/g, " ").trim();
  if (!t) return null;
  const sentences = Math.max(1, (t.match(/[.!?]+/g) || []).length);
  const w = words(t);
  if (!w.length) return null;
  const syllables = w.reduce((n, word) => n + countSyllables(word), 0);
  const grade = 0.39 * (w.length / sentences) + 11.8 * (syllables / w.length) - 15.59;
  return Math.max(1, Math.min(18, Math.round(grade * 10) / 10));
}

function countSyllables(word) {
  const w = word.toLowerCase().replace(/[^a-z]/g, "");
  if (!w) return 1;
  if (w.length <= 3) return 1;
  const groups = w.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, "").match(/[aeiouy]{1,2}/g);
  return Math.max(1, groups ? groups.length : 1);
}

export function targetGradeForQuestion(q) {
  const type = String(q?.type || "").toLowerCase();
  const prompt = String(q?.prompt || q?.q || "").toLowerCase();
  if (/resume|cv|bio|statement|paragraph|essay|why\b|describe|tell us/.test(prompt) || type === "paragraph") {
    return { min: 8, max: 12, label: "clear professional (grade ~8–12)" };
  }
  if (/instagram|url|link|website|phone|email|name|city/.test(prompt) || type === "short") {
    return { min: 1, max: 6, label: "plain & direct (grade ≤6)" };
  }
  if (/artist|vision|practice|materials|install/.test(prompt)) {
    return { min: 7, max: 11, label: "artist voice (grade ~7–11)" };
  }
  return { min: 6, max: 10, label: "accessible (grade ~6–10)" };
}

export function scoreAnswerRead(q, answer) {
  const grade = readingGrade(answer);
  const target = targetGradeForQuestion(q);
  if (grade == null) return { ok: false, grade: null, target, pts: 0 };
  const ok = grade >= target.min - 0.5 && grade <= target.max + 1.5;
  const dist = ok ? 0 : Math.min(Math.abs(grade - (target.min + target.max) / 2), 6);
  const pts = ok ? 1 : Math.max(0, 1 - dist / 6);
  return { ok, grade, target, pts };
}

export function scoreOppStars(opp, kit = {}, now = Date.now()) {
  const qs = opp.questions || [];
  const ans = opp.answers || [];
  const byQ = new Map(ans.map((a) => [String(a.q || "").trim().toLowerCase(), a]));
  let answered = 0;
  let readPts = 0;
  let fitHits = 0;
  const kitBlob = [
    kit.one_liner,
    kit.bio_short,
    kit.bio_long,
    kit.materials,
    kit.why_festivals,
    kit.resume,
    kit.artist_name,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

  for (const q of qs) {
    const key = String(q.prompt || q.q || "").trim().toLowerCase();
    const hit = byQ.get(key) || ans.find((a) => String(a.q || "").toLowerCase() === key);
    const text = String(hit?.a || hit?.a5 || "").trim();
    if (text.length >= 2) {
      answered += 1;
      const r = scoreAnswerRead(q, text);
      readPts += r.pts;
      const tokens = text
        .toLowerCase()
        .split(/\W+/)
        .filter((w) => w.length > 4)
        .slice(0, 12);
      if (tokens.some((t) => kitBlob.includes(t))) fitHits += 1;
    }
  }

  const complete = qs.length ? answered / qs.length : opp.app_stage === "drafted" || opp.app_stage === "submitted" ? 1 : 0;
  const read = qs.length ? readPts / qs.length : 0;
  const fit = qs.length ? fitHits / qs.length : kit.resume ? 0.5 : 0;

  const created = Date.parse(opp.created_at) || now;
  const deadline = Date.parse(opp.deadline) || created + SPRINT_MS;
  const submitted = Date.parse(opp.submitted_at) || (opp.app_stage === "submitted" || opp.app_stage === "interview" ? now : 0);
  const timely =
    opp.app_stage === "submitted" || opp.app_stage === "interview"
      ? submitted && submitted <= deadline
        ? 1
        : 0.35
      : now <= deadline
        ? 0.7
        : 0.25;

  const outreach = opp.outreach_at || opp.follow_up_at ? 1 : opp.app_stage === "interview" ? 1 : 0.2;

  const dims = {
    complete: Math.round(complete * 100) / 100,
    timely: Math.round(timely * 100) / 100,
    fit: Math.round(Math.min(1, fit * 1.2) * 100) / 100,
    read: Math.round(read * 100) / 100,
    outreach: Math.round(outreach * 100) / 100,
  };
  const avg = (dims.complete + dims.timely + dims.fit + dims.read + dims.outreach) / 5;
  const stars = Math.max(0, Math.min(5, Math.round(avg * 5)));
  return { stars, dims, answered, total: qs.length };
}

export function starsGlyph(n) {
  const s = Math.max(0, Math.min(5, Number(n) || 0));
  return "★".repeat(s) + "☆".repeat(5 - s);
}

export function xpFromStars(stars) {
  return [0, 10, 25, 45, 70, 100][Math.max(0, Math.min(5, stars))] || 0;
}

export function playerStats(opps = [], kit = {}) {
  let xp = 0;
  let gold = 0;
  let submitted = 0;
  for (const o of opps) {
    const { stars } = scoreOppStars(o, kit);
    xp += xpFromStars(stars);
    if (stars >= 4) gold += 1;
    if (o.app_stage === "submitted" || o.app_stage === "interview") submitted += 1;
  }
  const level = Math.max(1, 1 + Math.floor(xp / 150));
  return { xp, gold, submitted, level, open: opps.filter((o) => o.status !== "done").length };
}
