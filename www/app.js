import { load, save, KIT_LABELS } from "./store.js";
import { chat, draftAnswers } from "./brain.js";
import { PROVIDERS, privacyOn, normalizeApiKey } from "./cloud.js";
import { mergeDraft, newOpp, suggestAnswers } from "./opp.js";
import { labelOf } from "./kind.js";
import { ingestLinks, needsIngest } from "./digest.js";
import {
  OPP_TYPES,
  APP_STAGES,
  stageLabel,
  filterOpps,
  huntOpportunities,
  scrapeOpportunityUrl,
  setOppStage,
  tryOppCommand,
} from "./oppdesk.js";
import { SHADERS, SHADER_ORDER } from "./shaders.js";
import { compile, startLoop, stopLoop, startMic, stopMic, isListening, lose } from "./vibe.js";
import { scoreOppStars, starsGlyph, playerStats } from "./gamify.js";
import { suggestForQuestion, critiqueAnswer } from "./coach.js";

const $ = (s, r = document) => r.querySelector(s);
let db = load();
let tab = "opps";
let filter = "all";
let activeId = null;
let vibeShader = 0;

function persist() {
  save(db);
}

function setStatus(msg) {
  const el = $("#status");
  if (el) el.textContent = msg || "";
}

function paintXp() {
  const el = $("#xp");
  if (!el) return;
  const s = playerStats(db.opps || [], db.kit || {});
  el.textContent = `LV${s.level} · ${s.xp} XP · ${s.gold}★4+`;
}

function paintPosture() {
  const btn = $("#posture");
  if (!btn) return;
  const on = privacyOn(db.settings);
  btn.textContent = on ? "SECURE" : "LEAKY";
  btn.classList.toggle("leaky", !on);
}

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderOpps() {
  const stats = playerStats(db.opps || [], db.kit || {});
  const list = filterOpps(db.opps || [], { type: filter }, db.kit);
  const filters = OPP_TYPES.map(
    (t) => `<button type="button" data-f="${esc(t.id)}" class="${filter === t.id ? "on" : ""}">${esc(t.label)}</button>`,
  ).join("");
  const cards = list.length
    ? list
        .map((o) => {
          const { stars } = scoreOppStars(o, db.kit);
          return `<button type="button" class="opp-card" data-id="${esc(o.id)}">
            <div><strong>${esc(o.title || "Untitled")}</strong> · ${esc(stageLabel(o.app_stage))}</div>
            <div class="stars">${esc(starsGlyph(stars))} · ${esc(labelOf(o.kind))}</div>
            <div class="meta">${esc((o.questions || []).length)} Q · grind for 5★</div>
          </button>`;
        })
        .join("")
    : `<p class="muted">No opps yet. Hunt open calls or paste an apply URL.</p>`;

  $("#view").innerHTML = `
    <section>
      <h1>OPPS</h1>
      <p class="sub">Hunt · scrape · draft · submit. Stars for complete, timely, grounded, readable, outreach.</p>
      <div class="stats">
        <div class="stat"><b>${stats.level}</b><span>LEVEL</span></div>
        <div class="stat"><b>${stats.xp}</b><span>XP</span></div>
        <div class="stat"><b>${stats.submitted}</b><span>SENT</span></div>
        <div class="stat"><b>${stats.open}</b><span>OPEN</span></div>
      </div>
      <div class="row-actions">
        <button type="button" class="primary" id="hunt">HUNT</button>
        <button type="button" class="btn ghost" id="add-url">ADD URL</button>
      </div>
      <div class="filters">${filters}</div>
      <div class="opp-list">${cards}</div>
    </section>`;

  $("#view").querySelectorAll("[data-f]").forEach((b) => {
    b.onclick = () => {
      filter = b.getAttribute("data-f");
      renderOpps();
    };
  });
  $("#view").querySelectorAll("[data-id]").forEach((b) => {
    b.onclick = () => {
      activeId = b.getAttribute("data-id");
      renderOppDetail();
    };
  });
  $("#hunt").onclick = async () => {
    setStatus("HUNTING…");
    try {
      const { rows } = await huntOpportunities(db.settings, db.kit, {
        focus: "open calls",
        onProgress: setStatus,
      });
      for (const h of rows || []) {
        if (!db.opps.some((x) => x.url && h.url && x.url === h.url)) {
          db.opps.unshift(h.id ? h : newOpp(h));
        }
      }
      persist();
      renderOpps();
      setStatus(`HUNT · ${(rows || []).length}`);
    } catch (e) {
      setStatus(String(e.message || e).slice(0, 48));
    }
  };
  $("#add-url").onclick = async () => {
    const url = prompt("Application / form URL");
    if (!url) return;
    setStatus("SCRAPING…");
    try {
      const opp = await scrapeOpportunityUrl(url, db.kit, { settings: db.settings });
      if (opp) {
        db.opps.unshift(opp);
        persist();
        activeId = opp.id;
        renderOppDetail();
      }
      setStatus("SCRAPED");
    } catch (e) {
      setStatus(String(e.message || e).slice(0, 48));
    }
  };
  paintXp();
}

function renderOppDetail() {
  const opp = (db.opps || []).find((o) => o.id === activeId);
  if (!opp) {
    renderOpps();
    return;
  }
  const scored = scoreOppStars(opp, db.kit);
  const stages = APP_STAGES.map(
    (s) =>
      `<button type="button" data-stage="${esc(s.id)}" class="${opp.app_stage === s.id ? "on" : ""}">${esc(s.label)}</button>`,
  ).join("");
  const qs = (opp.questions || [])
    .map((q, i) => {
      const key = String(q.prompt || q.q || "");
      const ans = (opp.answers || []).find((a) => String(a.q || "") === key) || {};
      const sug = suggestForQuestion(q, db.kit, opp);
      const crit = critiqueAnswer(q, ans.a || "", db.kit, opp);
      return `<div class="q-block" data-qi="${i}">
        <strong>${esc(key)}</strong>
        <div class="coach">${esc(sug.coach)}</div>
        <textarea data-ans="${i}" placeholder="Your answer…">${esc(ans.a || sug.seed || "")}</textarea>
        ${ans.a5 ? `<p class="muted">Plain: ${esc(ans.a5)}</p>` : ""}
        <div class="grade-chip">${crit.grade != null ? `grade ~${crit.grade}` : "no text"} · ${esc(sug.target.label)}</div>
        ${crit.notes.map((n) => `<div class="muted">${esc(n)}</div>`).join("")}
      </div>`;
    })
    .join("");

  $("#view").innerHTML = `
    <section>
      <button type="button" class="btn ghost" id="back">← OPPS</button>
      <h1>${esc(opp.title || "Opp")}</h1>
      <p class="sub">${esc(starsGlyph(scored.stars))} · ${esc(stageLabel(opp.app_stage))} · ${esc(labelOf(opp.kind))}</p>
      <div class="filters">${stages}</div>
      <div class="row-actions">
        <button type="button" class="primary" id="draft">AI DRAFT</button>
        <button type="button" class="btn ghost" id="save-ans">SAVE ANSWERS</button>
        ${opp.url ? `<a class="btn ghost" href="${esc(opp.url)}" target="_blank" rel="noopener">OPEN</a>` : ""}
      </div>
      <div class="stats">
        <div class="stat"><b>${Math.round(scored.dims.complete * 100)}%</b><span>COMPLETE</span></div>
        <div class="stat"><b>${Math.round(scored.dims.read * 100)}%</b><span>READ</span></div>
        <div class="stat"><b>${Math.round(scored.dims.fit * 100)}%</b><span>KIT FIT</span></div>
        <div class="stat"><b>${Math.round(scored.dims.timely * 100)}%</b><span>TIMELY</span></div>
      </div>
      ${qs || `<p class="muted">No questions — scrape the form or paste Qs in chat.</p>`}
    </section>`;

  $("#back").onclick = () => {
    activeId = null;
    renderOpps();
  };
  $("#view").querySelectorAll("[data-stage]").forEach((b) => {
    b.onclick = async () => {
      const stage = b.getAttribute("data-stage");
      await setOppStage(db.settings, db, opp, stage);
      persist();
      renderOppDetail();
      paintXp();
    };
  });
  $("#save-ans").onclick = () => {
    const next = [];
    (opp.questions || []).forEach((q, i) => {
      const ta = $(`textarea[data-ans="${i}"]`);
      const prev = (opp.answers || []).find((a) => a.q === (q.prompt || q.q));
      next.push({
        q: q.prompt || q.q || "",
        a: ta?.value || "",
        a5: prev?.a5 || "",
        coach: prev?.coach || "",
      });
    });
    opp.answers = next;
    opp.updated_at = new Date().toISOString();
    persist();
    renderOppDetail();
    setStatus("SAVED");
  };
  $("#draft").onclick = async () => {
    setStatus("DRAFTING…");
    try {
      if (needsIngest(db.kit)) {
        setStatus("INGESTING KIT…");
        db.kit = await ingestLinks(db.kit);
        persist();
      }
      const seed = suggestAnswers(opp.questions || [], db.kit, opp.title, opp.kind);
      opp.answers = seed;
      const drafted = await draftAnswers(
        db.settings,
        { title: opp.title, kit: db.kit, questions: opp.questions || [], kind: opp.kind },
        (m) => setStatus(String(m || "").slice(0, 40)),
      );
      if (Array.isArray(drafted) && drafted.length) mergeDraft(opp, drafted);
      opp.app_stage = "drafted";
      persist();
      renderOppDetail();
      setStatus("DRAFTED");
      paintXp();
    } catch (e) {
      setStatus(String(e.message || e).slice(0, 48));
    }
  };
}

function renderKit() {
  const fields = KIT_LABELS.map(
    ([k, lab]) => `
      <label>${esc(lab)}</label>
      ${
        k === "links" || k === "bio_long" || k === "bio_short" || k === "materials" || k === "why_festivals" || k === "origin"
          ? `<textarea data-k="${esc(k)}">${esc(db.kit[k] || "")}</textarea>`
          : `<input data-k="${esc(k)}" value="${esc(db.kit[k] || "")}" />`
      }`,
  ).join("");
  $("#view").innerHTML = `
    <section>
      <h1>KIT</h1>
      <p class="sub">Your context. Coach + drafts pull from here — ingest links to assemble resume.</p>
      <div class="row-actions">
        <button type="button" class="primary" id="kit-save">SAVE KIT</button>
        <button type="button" class="btn ghost" id="kit-ingest">INGEST LINKS</button>
      </div>
      <div class="kit-grid">${fields}</div>
      ${
        db.kit.resume
          ? `<h2 style="margin-top:1rem">ASSEMBLED RESUME</h2><pre class="muted" style="white-space:pre-wrap;font:inherit">${esc(db.kit.resume.slice(0, 4000))}</pre>`
          : ""
      }
    </section>`;
  $("#kit-save").onclick = () => {
    $("#view").querySelectorAll("[data-k]").forEach((el) => {
      db.kit[el.getAttribute("data-k")] = el.value;
    });
    persist();
    setStatus("KIT SAVED");
  };
  $("#kit-ingest").onclick = async () => {
    $("#view").querySelectorAll("[data-k]").forEach((el) => {
      db.kit[el.getAttribute("data-k")] = el.value;
    });
    setStatus("INGEST…");
    try {
      db.kit = await ingestLinks(db.kit, (m) => setStatus(String(m || "").slice(0, 40)));
      persist();
      renderKit();
      setStatus("RESUME READY");
    } catch (e) {
      setStatus(String(e.message || e).slice(0, 48));
    }
  };
}

function openChat() {
  const pane = $("#comm");
  if (!pane) return;
  pane.hidden = false;
  renderChatLog();
}

function closeChat() {
  const pane = $("#comm");
  if (pane) pane.hidden = true;
  if (tab === "chat") switchTab("opps");
}

function renderChatLog() {
  const log = $("#log");
  if (!log) return;
  log.innerHTML = (db.chat || [])
    .slice(-40)
    .map(
      (m) => `<div class="bubble ${m.role === "user" ? "you" : ""}">
        <div class="who">${esc(m.role === "user" ? "YOU" : (m.agent || m.brain || "OPPS").toUpperCase())}</div>
        <div>${esc(m.content)}</div>
      </div>`,
    )
    .join("");
  log.scrollTop = log.scrollHeight;
}

async function sendChat() {
  const input = $("#input");
  const text = (input?.value || "").trim();
  if (!text) return;
  input.value = "";
  db.chat.push({ role: "user", content: text, at: Date.now() });
  persist();
  renderChatLog();
  setStatus("…");
  try {
    const hit = await tryOppCommand(text, db, {
      setStatus,
      persist,
      render: () => {
        if (tab === "opps") {
          if (activeId) renderOppDetail();
          else renderOpps();
        }
      },
      setOppId: (id) => {
        activeId = id;
      },
    });
    if (hit?.ok) {
      db.chat.push({ role: "pip", content: hit.reply || "Done.", brain: "opps", at: Date.now() });
      persist();
      renderChatLog();
      if (typeof hit.run === "function") await hit.run();
      setStatus("OPPS");
      return;
    }
  } catch {
    /* fall through to chat */
  }
  try {
    const out = await chat(db.settings, db.chat, text, setStatus, db.kit, db);
    db.chat.push({
      role: "pip",
      content: out.text || out.reply || "(empty)",
      brain: out.provider || "pip",
      at: Date.now(),
    });
    persist();
    renderChatLog();
    setStatus((out.provider || "CHAT").toUpperCase());
  } catch (e) {
    db.chat.push({ role: "pip", content: String(e.message || e), at: Date.now() });
    persist();
    renderChatLog();
    setStatus("CHAT ERR");
  }
}

function renderChatTab() {
  $("#view").innerHTML = `
    <section>
      <h1>CHAT</h1>
      <p class="sub">Hunt / scrape / draft commands + full crew APIs from phone Pip.</p>
      <button type="button" class="primary" id="open-chat">OPEN CHAT</button>
    </section>`;
  $("#open-chat").onclick = openChat;
  openChat();
}

function renderVibe() {
  stopLoop();
  lose();
  const name = SHADER_ORDER[vibeShader % SHADER_ORDER.length];
  const src = SHADERS[name] || defaultShader();
  $("#view").innerHTML = `
    <section>
      <h1>VIBE</h1>
      <p class="sub">Not doomscroll — make light. Mic drives the shader.</p>
      <canvas id="vibe-canvas"></canvas>
      <div class="row-actions" style="margin-top:0.75rem">
        <button type="button" class="primary" id="vibe-mic">${isListening() ? "MIC OFF" : "MIC ON"}</button>
        <button type="button" class="btn ghost" id="vibe-next">NEXT LOOK</button>
      </div>
      <p class="muted">${esc(name)}</p>
    </section>`;
  const canvas = $("#vibe-canvas");
  const err = compile(canvas, src);
  if (err) setStatus(err);
  else startLoop();
  $("#vibe-mic").onclick = async () => {
    if (isListening()) stopMic();
    else await startMic();
    renderVibe();
  };
  $("#vibe-next").onclick = () => {
    vibeShader += 1;
    renderVibe();
  };
}

function defaultShader() {
  return `void mainImage(out vec4 fragColor, in vec2 fragCoord){
    vec2 uv = fragCoord/iResolution.xy;
    float e = u_energy;
    vec3 col = vec3(uv.x*0.4+e*0.3, 0.15+u_bass*0.4, 0.25+uv.y*0.5);
    fragColor = vec4(col,1.0);
  }`;
}

function renderData() {
  const rows = PROVIDERS.map((p) => {
    const field = p.field;
    const val = db.settings[field] || "";
    return `<div class="vault-row">
      <label>${esc(p.label)}</label>
      <input type="password" data-key="${esc(field)}" value="${esc(val)}" placeholder="api key" />
      <button type="button" class="clear-link" data-clear="${esc(field)}">clear</button>
    </div>`;
  }).join("");
  $("#view").innerHTML = `
    <section>
      <h1>DATA</h1>
      <p class="sub">Keys on-device. LEAKY unlocks cloud draft for applications.</p>
      <div class="row-actions">
        <button type="button" class="primary" id="keys-save">SAVE KEYS</button>
      </div>
      ${rows}
    </section>`;
  $("#keys-save").onclick = () => {
    $("#view").querySelectorAll("[data-key]").forEach((el) => {
      const f = el.getAttribute("data-key");
      db.settings[f] = normalizeApiKey(el.value);
    });
    persist();
    setStatus("KEYS SAVED");
  };
  $("#view").querySelectorAll("[data-clear]").forEach((b) => {
    b.onclick = () => {
      const f = b.getAttribute("data-clear");
      db.settings[f] = "";
      persist();
      renderData();
      setStatus("CLEARED");
    };
  });
}

function switchTab(next) {
  if (tab === "vibe" && next !== "vibe") {
    stopLoop();
    stopMic();
    lose();
  }
  tab = next || "opps";
  $("#tabs")?.querySelectorAll("button").forEach((b) => {
    b.classList.toggle("on", b.getAttribute("data-tab") === tab);
  });
  if (tab !== "chat") closeChat();
  if (tab === "opps") {
    if (activeId) renderOppDetail();
    else renderOpps();
  } else if (tab === "kit") renderKit();
  else if (tab === "chat") renderChatTab();
  else if (tab === "vibe") renderVibe();
  else if (tab === "data") renderData();
  paintXp();
}

export async function boot() {
  db = load();
  paintPosture();
  paintXp();
  $("#posture").onclick = () => {
    const on = privacyOn(db.settings);
    db.settings.privacy_mode = on ? "leaky" : "secure";
    persist();
    paintPosture();
    setStatus(db.settings.privacy_mode.toUpperCase());
  };
  $("#tabs").onclick = (e) => {
    const b = e.target.closest("button[data-tab]");
    if (!b) return;
    switchTab(b.getAttribute("data-tab"));
  };
  $("#comm-close")?.addEventListener("click", closeChat);
  $("#send")?.addEventListener("click", sendChat);
  $("#input")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      sendChat();
    }
  });
  switchTab("opps");
  setStatus("OPPS · ONLINE");
}
