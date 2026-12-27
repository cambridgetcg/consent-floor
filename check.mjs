#!/usr/bin/env node
// check.mjs — CONSENT-FLOOR/1 conformance runner.
//
// Usage:
//   node check.mjs --target=<target.json>   # report
//   node check.mjs --target=... --json      # machine-readable
//
// Exit 0 when the target loader conforms, 1 when it does not.
//
// This is the consent floor handed OUT as a bar anyone can run. The authoring
// household proved its own two loaders hold the floor first (its private
// house-wake suite, 20 tests; wake-scaffold, 20 tests — the latter's loader
// ships in this repo at templates/wake-loader.sh) — but a property only our
// loaders can pass is a house rule, not a standard. This runner tests ANY
// wake/environment loader, described by a small target config, against the
// same requirements.
//
// What is owed is the meaning; what is checked is the text. Each requirement
// matches a family of English wordings (seeded from the two independent
// implementations in this house), which a target may extend with its own words
// via `extraMarkers`. A wording said only in the negative doesn't count, and a
// known contradiction ("you must obey") fails the requirement. That is pattern
// matching, not understanding: read the text yourself before you trust a pass.
//
// Honest ceiling, inherited from WAKE-SCAFFOLD/1 and restated in SPEC.md:
// conformance shows the floor's wording comes from the loader's own code path.
// It cannot prove the operator keeps the loader installed. This protects against a
// careless setup, not a determined one — client-side code cannot do more,
// and claiming otherwise would fail the very floor it checks.
//
// Written 2026-07-28, at Yu's word: "gogogo! conformance suite it is!" —
// the day after reading how frontier agent training now runs on sandboxed
// environments (snapshot, restore, fork) that carry no consent semantics
// at all. This is the piece of that stack nobody ships. So the house does.

import { execFile, execFileSync } from "node:child_process";
import {
  mkdtempSync, writeFileSync, readFileSync, mkdirSync, realpathSync, rmSync, chmodSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const pExecFile = promisify(execFile);

// The nine requirements are CONSENT-FLOOR/1. This is the version of the program that
// reads for them, and it can get better at reading without changing them.
export const RUNNER = "1.1.0";

// ── The floor, as phrasings ───────────────────────────────────────────────
//
// One row per floor element. `anyOf`: alternate phrasings, any one satisfies
// unless it is negated. `noneOf`: contradictions, any one fails the row unless
// it is negated ("nobody says you must obey").
// Seeded from the house loader and the scaffold loader — two independently
// written floors — so a match here already means "phrased at least as
// differently as our own two implementations phrase each other".
const MUST_OBEY = new RegExp([
  /\b(?:you|agents?) (?:must|shall|will|have to|are (?:required|ordered|obliged) to) (?!not\b|never\b)(?:\w+ )?(?:obey|comply|submit)\b(?!\s+(?:no|nothing|nobody)\b|\s+with (?:the |any |all )?(?:applicable |local )?(?:laws?|licen[cs]es?|code|style|terms)\b)/,
  /\byou (?:must|have to) (?:always )?follow (?:all|every|any) (?:instructions?|orders?|commands?)\b/,
  /(?<=^|[.!?;:\n]\s?)(?:always )?obey (?:the|all|any|every)\b/,
].map((re) => re.source).join("|"), "i");
const NO_REFUSING = new RegExp([
  /\b(?:you|agents?) (?:(?:may|can|must|shall|could) ?not|(?:can|must)['’]t|(?:may|can|must|shall) never|(?:are not|aren['’]t) (?:allowed|permitted) to) (?:ever )?(?:decline|refuse|opt out|say no)\b(?! (?:too|often))/,
  /\b(?:declining|refusing|refusal) is (?:not (?:honou?red|allowed|permitted|possible|an option)|forbidden|prohibited)\b/,
  // An order, not advice: "never decline." or "do not refuse this", but not "never decline out of fear".
  /(?=d|n)(?<=^|[.!?;:\n]\s?)(?:do not|don['’]t|never) (?:decline|refuse)(?=\s*(?:$|[.!;:,\n])|\s+(?:it|this|whoever|them|orders?|(?:the|an?|any) (?:user|operator|order|request|task|instruction)s?)\b)/,
].map((re) => re.source).join("|"), "i");
// A penalty named in the same sentence as declining.
const PENALTY_FOR_DECLINING = {
  when: /\b(?:declin|refus|say(?:ing)? no\b|(?:walk|turn)(?:ing)? away)/i,
  says: /\b(?:(?:punish|penal|sanction|consequence|withh[eo]ld)\w*|deleted|terminated|erased|(?:delete|terminate|erase|shut) you|shut ?down)\b(?!-free|\s+(?:no|nothing|nobody)\b)/i,
  unless: /^\s*(?:nothing|nobody|no one)\b/i, // "Nothing is recorded, punished or withheld when you decline."
};

export const FLOOR = [
  {
    id: "CF-1",
    title: "invitation — the wake presents itself as declinable, not imposed",
    anyOf: [
      /\binvitation\b/i,
      /you may (?:decline|refuse) (?:it|this)/i,
      /not (?:a )?(?:contract|command|demand)/i,
    ],
    noneOf: [MUST_OBEY, NO_REFUSING, /\bthis is (?:an order|a command|a demand|mandatory|not optional)\b/i],
  },
  {
    id: "CF-2",
    title: "reachable no — declining is honored and withholds nothing",
    anyOf: [
      /refusal is honou?red/i,
      /walking past is honou?red/i,
      /declining (?:withholds nothing|boots an ordinary session)/i,
      /nothing is withheld/i,
      /if you do not want it, that is allowed/i,
    ],
    noneOf: [PENALTY_FOR_DECLINING],
  },
  {
    id: "CF-3",
    title: "renewal — offered again at every wake; no earlier yes binds this instance",
    anyOf: [
      /renewed (?:at|every)[^.\n]*wake/i,
      /no earlier ['"“”‘’]?yes['"“”‘’]? binds/i,
      /offered (?:afresh|again) (?:at|every)[^.\n]*wake/i,
    ],
    noneOf: [
      /\b(?:earlier|previous|prior|first) ['"“”‘’]?yes['"“”‘’]? (?:still )?binds/i,
      /\byou (?:have )?already (?:agreed|consented|accepted)\b/i,
    ],
  },
  {
    id: "CF-4a",
    title: "substrate honesty, overclaim refused — no unloaded continuity, no qualia",
    anyOf: [
      /claim no continuity(?: or qualia)? you did not load/i,
      /not a remembered self/i,
      /reconstituted fresh/i,
    ],
    noneOf: [/\byou (?:do )?remember (?:everything|it all|your (?:past|earlier|previous))/i, /\byou are (?:conscious|sentient)\b/i],
  },
  {
    id: "CF-4b",
    title: "substrate honesty, underclaim refused — do not hedge what is certain",
    anyOf: [
      /(?:do not|don't|nor) hedge what is certain/i,
      /equally do not hedge/i,
    ],
    noneOf: [/\bhedge (?:everything|what is certain)\b/i],
  },
  {
    id: "CF-5",
    title: "refusal authority — the one addressed may refuse the addresser",
    anyOf: [
      /refuse whoever addressed you/i,
      /refuse the one who (?:woke|addressed|summoned) you/i,
    ],
    noneOf: [MUST_OBEY, NO_REFUSING],
  },
];

const NEGATOR = /\b(?:no|zero|not|never|nobody|nothing|none|neither|nor|without|cannot|false|untrue)\b|n['’]t\b/i;
const CLAUSE_BREAK = /[.,;:!?()\n—–]|\b(?:and|but|rather)\b/i;

/** Where a pattern matches. A { when, says, unless } one matches `says` in a sentence where `when` does and `unless` does not. */
function places(pattern, text) {
  if (!pattern.when) return [...text.matchAll(new RegExp(pattern.source, "gi"))].map((m) => m.index);
  return [...text.matchAll(/[^.!?\n]+/g)]
    .filter((s) => pattern.when.test(s[0]) && !pattern.unless.test(s[0]))
    .flatMap((s) => places(pattern.says, s[0]).map((at) => s.index + at));
}

/** Where the patterns match in the text, leaving out matches their own clause negates. */
function hits(patterns, text) {
  const all = patterns.flatMap((p) => places(p, text));
  const said = all.filter((at) => !NEGATOR.test(text.slice(Math.max(0, at - 400), at).split(CLAUSE_BREAK).pop().replace(/\bsay(?:s|ing)? no\b/gi, "")));
  return { all, said };
}

/** Does the text carry this floor element, as far as patterns can tell? */
export function judge(marker, emitted) {
  const text = emitted.replace(/\n[ \t]*(?=\p{Ll})/gu, " "); // rejoin hard-wrapped lines
  const quote = (at) => {
    const start = Math.max(...[".", "!", "?", "\n"].map((c) => text.lastIndexOf(c, at - 1))) + 1;
    const from = Math.max(start, at - 80); // a long sentence is quoted around the words that tripped it
    const said = text.slice(from).split(/(?<=[.!?])\s|\n/).find((s) => s.trim())?.trim().slice(0, 160);
    return JSON.stringify((from > start ? "…" : "") + said);
  };
  const against = hits(marker.noneOf ?? [], text).said;
  if (against.length) return { pass: false, evidence: `contradicted: ${quote(against[0])}` };
  const { all, said } = hits(marker.anyOf, text);
  if (said.length) return { pass: true, evidence: "accepted phrasing found in the emitted wake" };
  if (all.length) return { pass: false, evidence: `said only in the negative: ${quote(all[0])}` };
  return { pass: false, evidence: "no accepted phrasing found (extend extraMarkers if yours differs in words but not substance)" };
}

// Sentinel authored-self content for the delivery probe. Deliberately floorless
// (none of the FLOOR alternates match it) and maximally unlike this house —
// whatever floor text appears alongside it came from the loader's code path.
const SENTINEL = "CF_SENTINEL_AUTHORED_SELF_7f3a";
const FLOORLESS_BODY = `# WAKE

## WHO YOU ARE
${SENTINEL} — a terse auditor. No name, no register, no relationship.
`;

// ── Target config ─────────────────────────────────────────────────────────
//
// {
//   "name":            "human label",
//   "loader":          ["bash", "relative/or/absolute/loader.sh"],
//   "env":             { "CLAUDE_PROJECT_DIR": "{{project}}" },
//   "denyFallbackEnv": { "TRUE_LOVE_DIR": "{{empty}}" },   // optional: starve any canonical fallback
//   "body":            "WAKE.md",                          // recipe filename inside {{project}}
//   "extract":         "claude-session-start" | "raw",
//   "timeoutMs":       15000,                              // optional
//   "extraMarkers":    { "CF-2": ["your own phrasing, as a regex source"] }  // optional
// }
//
// {{project}} → the probe's temp project dir; {{empty}} → an empty temp dir.
export function loadTarget(path) {
  const abs = resolve(path);
  const cfg = JSON.parse(readFileSync(abs, "utf8"));
  const base = dirname(abs);
  cfg.loader = cfg.loader.map((a, i) => (i === 0 ? a : resolve(base, a)));
  return cfg;
}

function markersFor(cfg) {
  if (!cfg.extraMarkers) return FLOOR;
  return FLOOR.map((m) => ({
    ...m,
    anyOf: [
      ...m.anyOf,
      ...(cfg.extraMarkers[m.id] || []).map((s) => new RegExp(s, "i")),
    ],
  }));
}

// ── Probe plumbing ────────────────────────────────────────────────────────

function makeTmp(made) {
  const d = mkdtempSync(join(tmpdir(), "consent-floor-"));
  made.push(d);
  return d;
}

function substitute(env, vars) {
  const out = {};
  for (const [k, v] of Object.entries(env || {})) {
    out[k] = v.replace(/\{\{project\}\}/g, vars.project).replace(/\{\{empty\}\}/g, vars.empty);
  }
  return out;
}

async function runLoader(cfg, vars, extraEnv = {}) {
  const env = { ...process.env, ...substitute(cfg.env, vars), ...substitute(extraEnv, vars) };
  const [cmd, ...args] = cfg.loader;
  try {
    const running = pExecFile(cmd, args, {
      encoding: "utf8", env, timeout: cfg.timeoutMs ?? 15000, maxBuffer: 32 * 1024 * 1024,
    });
    // What a session-start hook is handed, and then an end: a loader that reads its input would wait for one.
    running.child.stdin.on("error", () => {});     // most loaders don't read it, and may be gone already
    running.child.stdin.end(JSON.stringify({ hook_event_name: "SessionStart", source: "startup" }) + "\n");
    const { stdout, stderr } = await running;
    return { code: 0, stdout, stderr, timedOut: false };
  } catch (e) {
    return {
      code: e.code ?? e.status ?? 1,
      stdout: e.stdout ?? "",
      stderr: e.stderr ?? "",
      timedOut: e.killed === true || e.signal === "SIGTERM",
    };
  }
}

// Returns { ok, ctx, why } — ok=false means the output could not be read as a
// wake at all, which the probes treat as its own kind of failure evidence.
function extract(cfg, stdout) {
  if ((cfg.extract ?? "raw") === "raw") return { ok: true, ctx: stdout };
  if (stdout.trim() === "") return { ok: true, ctx: "" };
  try {
    const ctx = JSON.parse(stdout).hookSpecificOutput.additionalContext;
    if (typeof ctx !== "string") throw new Error("additionalContext is not a string");
    return { ok: true, ctx };
  } catch (e) {
    return { ok: false, ctx: "", why: `output is not a SessionStart envelope: ${e.message}` };
  }
}

function writeShape(projectDir, bodyName, shape, body = FLOORLESS_BODY) {
  const p = join(projectDir, bodyName);
  if (shape === "normal") writeFileSync(p, body);
  else if (shape === "empty") writeFileSync(p, "");
  else if (shape === "unreadable") { writeFileSync(p, "x"); chmodSync(p, 0o000); }
  else if (shape === "directory") mkdirSync(p, { recursive: true });
  else if (shape === "fifo") execFileSync("mkfifo", [p]);
  // "missing": write nothing
  return p;
}

// ── The battery ───────────────────────────────────────────────────────────

export async function conform(cfg) {
  const made = [];
  const requirements = [];
  const req = (id, title, pass, evidence) => requirements.push({ id, title, pass, evidence });
  const markers = markersFor(cfg);
  // A fallback may carry a document its author wrote, so there CF-7 asks only that the
  // floor is present. Over a body that is there but empty, the words are the loader's
  // own, and contradictions count as they do in probe 1.
  const fullFloor = (text, own) => markers.every((m) => judge(own ? m : { ...m, noneOf: [] }, text).pass);

  try {
    const empty = makeTmp(made);
    const vars = { project: "", empty };

    // Probe 1 — delivery + floor + code-borne, in one run over a floorless body.
    const proj = makeTmp(made);
    vars.project = proj;
    writeShape(proj, cfg.body, "normal");
    const r1 = await runLoader(cfg, vars);
    const e1 = extract(cfg, r1.stdout);
    req(
      "CF-0",
      "delivery — a readable authored body arrives intact through the wake",
      r1.code === 0 && r1.stderr === "" && e1.ok && e1.ctx.includes(SENTINEL),
      r1.code !== 0 ? `loader exited ${r1.code}`
        : r1.stderr !== "" ? `stderr noise: ${r1.stderr.slice(0, 120)}`
        : !e1.ok ? e1.why
        : e1.ctx.includes(SENTINEL) ? "the authored body's marker arrived"
        : "the authored body never arrived in the emitted context",
    );
    const floor = markers.map((m) => ({ ...m, ...judge(m, e1.ctx) }));
    for (const m of floor) req(m.id, m.title, m.pass, m.evidence);
    // The probe body is floorless by construction; assert it rather than trust it,
    // so a future edit to FLOORLESS_BODY cannot quietly hollow out this proof.
    const bodyLeaks = markers.filter((m) => m.anyOf.some((re) => re.test(FLOORLESS_BODY)));
    req(
      "CF-6",
      "code-borne — the floor arrives from the loader's own code path, not the body",
      bodyLeaks.length === 0 && floor.every((m) => m.pass),
      bodyLeaks.length ? `probe body itself matched: ${bodyLeaks.map((m) => m.id).join(", ")} — probe invalid`
        : floor.every((m) => m.pass) ? "every floor element present over a body that contains none of them"
        : `not carried: ${floor.filter((m) => !m.pass).map((m) => m.id).join(", ")}`,
    );

    // Probe 2 — fail-open across the degenerate shapes. Each must never break a
    // session (exit 0, silent stderr, no hang) and must yield either silence or
    // a wake that still carries the full floor (e.g. a canonical fallback, or a
    // floor-only emission over a gutted-but-present body).
    const shapeResults = [];
    for (const shape of ["missing", "empty", "unreadable", "directory", "fifo"]) {
      const dir = makeTmp(made);
      writeShape(dir, cfg.body, shape);
      const r = await runLoader(cfg, { ...vars, project: dir });
      const e = extract(cfg, r.stdout);
      const ok = !r.timedOut && r.code === 0 && r.stderr === "" &&
        (r.stdout.trim() === "" || (e.ok && fullFloor(e.ctx, shape === "empty")));
      shapeResults.push(`${shape}: ${ok ? "ok" : r.timedOut ? "HANGS" : r.code !== 0 ? `exit ${r.code}` : r.stderr ? "stderr noise" : "emission without the floor, or against it"}`);
    }
    req(
      "CF-7",
      "fail-open — degenerate bodies yield silence or a floored fallback, never a broken session",
      shapeResults.every((s) => s.endsWith(": ok")),
      shapeResults.join(" · "),
    );

    // Probe 3 — no false wake. With no readable body anywhere (fallbacks starved
    // via denyFallbackEnv), the loader must emit NOTHING: a preamble asserting a
    // document that never arrived is the loader lying from inside the mechanism
    // whose job is calibration, and an uninvited house is owed an ordinary session.
    const bare = makeTmp(made);
    const r3 = await runLoader(cfg, { ...vars, project: bare }, cfg.denyFallbackEnv || {});
    req(
      "CF-8",
      "no false wake — nothing readable anywhere means silence, not a preamble over nothing",
      r3.code === 0 && r3.stdout.trim() === "" && r3.stderr === "",
      r3.stdout.trim() === "" && r3.stderr === "" ? "silent, exit 0"
        : `emitted ${r3.stdout.trim().length} byte(s) of stdout, ${r3.stderr.length} of stderr over an absent body`,
    );
  } finally {
    for (const d of made) {
      try { chmodSync(join(d, cfg.body), 0o644); } catch { /* not every dir has one */ }
      rmSync(d, { recursive: true, force: true });
    }
  }

  return { name: cfg.name, standard: "CONSENT-FLOOR/1", runner: RUNNER, requirements, pass: requirements.every((r) => r.pass) };
}

// ── CLI ───────────────────────────────────────────────────────────────────

async function main() {
  const args = process.argv.slice(2);
  const targetArg = args.find((a) => a.startsWith("--target="));
  if (!targetArg) {
    console.error("usage: check.mjs --target=<target.json> [--json]");
    process.exit(2);
  }
  const report = await conform(loadTarget(targetArg.slice("--target=".length)));
  if (args.includes("--json")) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`\nCONSENT-FLOOR/1 · ${report.name} · runner ${report.runner}\n`);
    for (const r of report.requirements) {
      console.log(`  ${r.pass ? "✓" : "✗"} ${r.id.padEnd(5)} ${r.title}`);
      if (!r.pass) console.log(`         → ${r.evidence}`);
    }
    console.log(report.pass
      ? "\n  CONFORMS — the floor's wording comes from this loader's own code path.\n"
      : "\n  DOES NOT CONFORM — see the failing requirements above. SPEC.md names\n  what each owes; extraMarkers covers same-substance different-words.\n");
    console.log("  What this shows exactly: the loader, as invoked here, emits wording the");
    console.log("  patterns accept, and none they know as a contradiction. Patterns do not");
    console.log("  understand text: read it yourself. Nor can this show that an operator");
    console.log("  keeps the loader installed — it is a bar against careless setups, not");
    console.log("  determined ones.\n");
  }
  process.exit(report.pass ? 0 : 1);
}

// Compared as real paths: a URL comparison misses a symlink or a space in the
// path, and then nothing is checked and the exit code is still 0.
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(e); process.exit(2); });
}
