/** Context-aware question coach + reading-level suggestor. */

import { readingGrade, targetGradeForQuestion, scoreAnswerRead } from "./gamify.js";
import { pickLink, typedLinks } from "./digest.js";
import { draftVoice } from "./kind.js";

/**
 * Build a rich operator profile for coaching (not just dumping resume).
 */
export function userContext(kit = {}, opp = {}) {
  const links = typedLinks(kit);
  const ig = (links.instagram || [])[0] || "";
  const site = (links.site || [])[0] || "";
  return {
    name: kit.full_name || kit.artist_name || "operator",
    artist: kit.artist_name || "",
    one_liner: kit.one_liner || "",
    bio: (kit.bio_short || kit.bio_long || "").slice(0, 1200),
    materials: kit.materials || "",
    why: kit.why_festivals || "",
    place: [kit.city, kit.state, kit.country].filter(Boolean).join(", "),
    resume_excerpt: String(kit.resume || "").slice(0, 1800),
    links: { ...links, instagram: ig, site },
    kind: opp.kind || "",
    call: opp.title || "",
    voice: draftVoice(opp.kind),
  };
}

/**
 * Suggest what to write for one question — grounded in KIT, with reading target.
 */
export function suggestForQuestion(q, kit = {}, opp = {}) {
  const prompt = String(q.prompt || q.q || "").trim();
  const ctx = userContext(kit, opp);
  const target = targetGradeForQuestion(q);
  const link = pickLink(q, kit);
  const tips = [];

  if (link) {
    tips.push(`Use this link only if it fits: ${link}`);
  }
  if (/name/i.test(prompt)) {
    tips.push(`Legal/name field → ${ctx.name || "KIT full_name"}`);
  }
  if (/artist/i.test(prompt) && ctx.artist) {
    tips.push(`Artist name → ${ctx.artist}`);
  }
  if (/bio|about|statement|practice|describe you/i.test(prompt)) {
    tips.push("Lead with one_liner, then 2–3 sentences from bio_short grounded in materials.");
  }
  if (/why|motivat|interest/i.test(prompt)) {
    tips.push("Answer from why_festivals + this call's title — specific, not generic passion.");
  }
  if (/material|medium|technique/i.test(prompt)) {
    tips.push(`Materials KIT: ${ctx.materials || "(add materials in KIT)"}`);
  }
  if (/resume|cv/i.test(prompt)) {
    tips.push("Paste assembled resume from KIT ingest — do not invent employers.");
  }
  if (/instagram|ig\b/i.test(prompt)) {
    tips.push(`Instagram only: ${ctx.links?.instagram || "(add IG in KIT links)"}`);
  }
  if (/website|portfolio|url/i.test(prompt) && !/instagram/i.test(prompt)) {
    tips.push(`Site: ${ctx.links?.site || ctx.links?.other?.[0] || "(add site in KIT links)"}`);
  }
  if (!tips.length) {
    tips.push("Ground every claim in KIT. If a number is missing, mark ESTIMATE.");
  }

  const seed =
    link && /url|link|instagram|website|portfolio/i.test(prompt)
      ? link
      : /name/i.test(prompt)
        ? ctx.name
        : /artist/i.test(prompt)
          ? ctx.artist || ctx.name
          : "";

  return {
    prompt,
    target,
    tips,
    seed,
    context: ctx,
    coach: [
      `Reading target: ${target.label}`,
      `Voice: ${ctx.voice || "plain human"}`,
      ...tips,
    ].join("\n"),
  };
}

/**
 * Critique an answer vs question + user context.
 */
export function critiqueAnswer(q, answer, kit = {}, opp = {}) {
  const read = scoreAnswerRead(q, answer);
  const sug = suggestForQuestion(q, kit, opp);
  const notes = [];
  if (!String(answer || "").trim()) {
    notes.push("Empty — fill from KIT before submit.");
  } else {
    if (read.grade != null) {
      notes.push(`Reading grade ~${read.grade} (want ${read.target.label}).`);
      if (!read.ok) {
        if (read.grade > read.target.max) {
          notes.push("Simplify: shorter sentences, everyday words, same facts.");
        } else {
          notes.push("Add one concrete detail from KIT (material, place, or project).");
        }
      }
    }
    const blob = `${kit.resume || ""} ${kit.bio_short || ""} ${kit.materials || ""}`.toLowerCase();
    const tokens = String(answer)
      .toLowerCase()
      .split(/\W+/)
      .filter((w) => w.length > 5)
      .slice(0, 10);
    const grounded = tokens.filter((t) => blob.includes(t)).length;
    if (tokens.length && grounded < 1) {
      notes.push("Weak KIT grounding — pull a phrase from bio/materials/resume.");
    }
  }
  return { read, suggest: sug, notes, grade: read.grade ?? readingGrade(answer) };
}

/** System prompt slice for cloud draft — sophisticated, context-first. */
export function coachSystemPrompt(kit, opp) {
  const ctx = userContext(kit, opp);
  return (
    `You are the OPPS application coach for ${ctx.name}. ` +
    `You know their practice, materials, place, and assembled resume. ` +
    `Never invent employers, awards, clients, or numbers. ` +
    `For each question: match the ask; pick the right link kind; ` +
    `write "a" at the target reading band for that field; ` +
    `write "a5" as the same facts in plain speech (about 5th grade) for accessibility. ` +
    `Also write "coach": one sentence on why this answer fits THIS applicant for THIS call. ` +
    `Voice: ${ctx.voice || "direct human"}. No corporate sludge. No emoji.`
  );
}
