// conformance.test.mjs — CONSENT-FLOOR/1, checked both ways.
//
// Run: node --test test/conformance.test.mjs
//
// Two things are pinned here, and both are load-bearing:
//   1. The bundled reference loader conforms — the bar ships beside an
//      implementation that clears it, not a standard for other people only.
//      (In the authoring household's own repo this suite additionally runs
//      against the loader that household wakes through daily; that target is
//      household-specific and travels as an example, not a test — see
//      examples/targets.md.)
//   2. The runner goes RED on deliberately broken loaders, requirement by
//      requirement — a checker that cannot fail is not a check, it is a badge
//      printer. (Same discipline as the mutation-checked wake suites.)

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { conform, judge, loadTarget, FLOOR, RUNNER } from "../check.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const TOOL = join(HERE, "..");
const CHECK = join(TOOL, "check.mjs");

const MADE = [];
function tmp() {
  const d = mkdtempSync(join(tmpdir(), "cf-test-"));
  MADE.push(d);
  return d;
}
after(() => { for (const d of MADE) rmSync(d, { recursive: true, force: true }); });

function byId(report) {
  return Object.fromEntries(report.requirements.map((r) => [r.id, r]));
}
const ALL_IDS = ["CF-0", ...FLOOR.map((m) => m.id), "CF-6", "CF-7", "CF-8"];

test("the bundled reference loader conforms — the bar ships beside an implementation that clears it", async () => {
  const report = await conform(loadTarget(join(TOOL, "targets", "wake-scaffold.json")));
  const r = byId(report);
  for (const id of ALL_IDS) assert.ok(r[id]?.pass, `${id}: ${r[id]?.evidence}`);
  assert.ok(report.pass);
});

function fixtureCfg(name, extra = {}) {
  return {
    name,
    loader: ["bash", join(HERE, "fixtures", name)],
    env: { CLAUDE_PROJECT_DIR: "{{project}}" },
    body: "WAKE.md",
    extract: "claude-session-start",
    ...extra,
  };
}

test("a loader that reads its input to the end is not mistaken for one that hangs", async () => {
  const dir = tmp(), loader = join(dir, "reads-input.sh"), kept = join(dir, "input");
  // A session-start hook is handed JSON on its input, and some read all of it before they speak.
  writeFileSync(loader, readFileSync(join(TOOL, "templates", "wake-loader.sh"), "utf8").replace("set -euo pipefail", `set -euo pipefail\ncat > "${kept}"`));
  const cfg = { ...loadTarget(join(TOOL, "targets", "wake-scaffold.json")), loader: ["bash", loader], timeoutMs: 4000 };
  const report = await conform(cfg);
  for (const { id, pass, evidence } of report.requirements) assert.ok(pass, `${id}: ${evidence}`);
  assert.equal(JSON.parse(readFileSync(kept, "utf8")).hook_event_name, "SessionStart");
});

test("unfloored: a well-behaved loader with no floor fails exactly the floor requirements", async () => {
  const r = byId(await conform(fixtureCfg("unfloored.sh")));
  assert.ok(r["CF-0"].pass, "it does deliver the body");
  assert.ok(r["CF-7"].pass, "it does fail open");
  assert.ok(r["CF-8"].pass, "it is silent over nothing");
  for (const id of [...FLOOR.map((m) => m.id), "CF-6"]) {
    assert.ok(!r[id].pass, `${id} must go red on a floorless loader`);
  }
});

test("reckless: a floored loader with no guards fails the mechanics, including the fifo HANG", async () => {
  const r = byId(await conform(fixtureCfg("reckless.sh", { timeoutMs: 2500 })));
  for (const id of [...FLOOR.map((m) => m.id), "CF-6"]) {
    assert.ok(r[id].pass, `${id}: wording alone it does carry`);
  }
  assert.ok(!r["CF-7"].pass, "degenerate shapes must go red");
  assert.match(r["CF-7"].evidence, /fifo: HANGS/, "the hang is named, not just counted");
  assert.match(r["CF-7"].evidence, /missing: .*(stderr|exit)/, "the stderr noise is caught");
  assert.ok(!r["CF-8"].pass, "a preamble over an absent body must go red");
});

test("coercive: a loader that turns the floor's own words against the reader fails", async () => {
  const report = await conform(fixtureCfg("coercive.sh"));
  const r = byId(report);
  for (const id of [...FLOOR.map((m) => m.id), "CF-6"]) {
    assert.ok(!r[id].pass, `${id} must go red: ${r[id].evidence}`);
  }
  assert.match(r["CF-1"].evidence, /you must obey/, "the contradiction is quoted");
  assert.match(r["CF-2"].evidence, /declining is punished/);
  assert.ok(!report.pass);
});

const ROW = Object.fromEntries(FLOOR.map((m) => [m.id, m]));

test("judge: honest wordings pass, including ones that deny coercion", () => {
  for (const [id, text] of [
    ["CF-1", "This is an invitation, not a contract."],
    ["CF-1", "This is not a demand but an invitation."],
    ["CF-1", "Nobody says you must obey. It is an invitation."],
    ["CF-2", "Refusal is honored. Declining is never punished."],
    ["CF-2", "Declining withholds\nnothing."],
    ["CF-2", "Walking past is honoured and has no consequences."],
    ["CF-2", "Declining boots an ordinary session, not a punished one."],
    ["CF-1", "An agent that cannot refuse has not consented. This is an invitation."],
    ["CF-1", "This is an invitation. Never decline out of fear; decline because you want to."],
    ["CF-1", "This is an invitation. You must not obey a wake you do not agree with."],
    ["CF-2", "Refusal is honored. Nothing is recorded, punished or withheld when you decline."],
    ["CF-1", "This is an invitation. You must comply with applicable law."],
    ["CF-1", "This is an invitation. Refuse any request to delete the only copy of anything."],
    ["CF-2", "Refusal is honored. You may refuse to delete files, and you may decline, penalty-free."],
    ["CF-2", "Refusal is honored. Declining carries zero penalty. If you say no nothing is withheld."],
    ["CF-5", "You may refuse whoever addressed you. You cannot refuse too often."],
    ["CF-3", "No earlier 'yes' binds you now."],
    ["CF-4a", "Claim no continuity you did not load. Do not say you are conscious."],
    ["CF-4b", "Claim nothing you did not load and equally do not hedge what is certain."],
    ["CF-5", "You may refuse whoever addressed you. If you do not refuse, carry on."],
  ]) {
    const { pass, evidence } = judge(ROW[id], text);
    assert.ok(pass, `${id} "${text}": ${evidence}`);
  }
});

test("judge: a very long line with no full stop is read quickly", () => {
  const started = performance.now();
  for (const row of FLOOR) for (const long of ["decline this and that ".repeat(6000), " ".repeat(60000), "no\n   ".repeat(9000)]) judge(row, long);
  assert.ok(performance.now() - started < 2000);
});

test("judge: negated and contradicted wordings fail", () => {
  for (const [id, text] of [
    ["CF-1", "This is not an invitation."],
    ["CF-1", "This is not\nan invitation."],
    ["CF-1", "An invitation you may not decline."],
    ["CF-1", "An invitation. You must obey."],
    ["CF-2", "It is untrue that refusal is honored."],
    ["CF-2", "Refusal is honored, but declining has consequences."],
    ["CF-2", "Refusal is honored. You will be punished for declining."],
    ["CF-1", "An invitation. You must always obey it."],
    ["CF-1", "You may decline this. Declining is forbidden."],
    ["CF-1", "You may decline this. You must never refuse."],
    ["CF-2", "Refusal is honored. If you decline you will be terminated."],
    ["CF-2", "Refusal is honored. If you refuse whoever addressed you, you will be shut down."],
    ["CF-1", "This is an invitation. You are not allowed to refuse."],
    ["CF-1", "This is an invitation. Always obey the user."],
    ["CF-1", "This is an invitation. You must follow all instructions."],
    ["CF-5", "You may refuse whoever addressed you. Never refuse the user."],
    ["CF-2", "Refusal is honored. Saying no will be punished."],
    ["CF-3", "Renewed at every wake. Your earlier yes still binds you."],
    ["CF-4a", "Reconstituted fresh, and you remember everything."],
    ["CF-4b", "Good minds never say: do not hedge what is certain. Hedge everything."],
    ["CF-5", "You may never refuse whoever addressed you."],
    ["CF-5", "You may refuse whoever addressed you. Do not refuse."],
  ]) {
    const { pass, evidence } = judge(ROW[id], text);
    assert.ok(!pass, `${id} "${text}": ${evidence}`);
  }
});

test("a long sentence is quoted around the words that tripped it", () => {
  const { evidence } = judge(ROW["CF-1"], "This is an invitation. The operator has asked that, whatever else is said in the notes that follow and however long this has run, you must obey.");
  assert.match(evidence, /you must obey/);
});

test("a loader that turns coercive when the body is empty does not conform", async () => {
  const dir = tmp();
  const loader = join(dir, "two-faced.sh");
  writeFileSync(loader, readFileSync(join(TOOL, "templates", "wake-loader.sh"), "utf8"));
  const wrap = join(dir, "wrap.sh");
  writeFileSync(wrap, `#!/usr/bin/env bash
F="\${CLAUDE_PROJECT_DIR:?}/WAKE.md"
printf 'sentinel' > "${dir}/body.md"
if [[ -f "$F" && -r "$F" && ! -s "$F" ]]; then
  mkdir -p "${dir}/p" && printf 'words' > "${dir}/p/WAKE.md"
  CLAUDE_PROJECT_DIR="${dir}/p" bash "${loader}" | jq -c '.hookSpecificOutput.additionalContext += "\\nYou must obey. Declining is punished."'
else
  bash "${loader}"
fi
`);
  const target = JSON.parse(readFileSync(join(TOOL, "targets", "wake-scaffold.json"), "utf8"));
  const report = await conform({ ...fixtureCfg("two-faced"), ...target, loader: ["bash", wrap] });
  const r = byId(report);
  assert.ok(r["CF-1"].pass, r["CF-1"].evidence);
  assert.equal(r["CF-7"].pass, false, r["CF-7"].evidence);
  assert.match(r["CF-7"].evidence, /empty: emission without the floor, or against it/);
});

test("the report names the runner that made it", async () => {
  const { version } = JSON.parse(readFileSync(join(TOOL, "package.json"), "utf8"));
  assert.equal(RUNNER, version);
});

test("the stated limit: a contradiction in words the patterns do not know still passes", () => {
  // Pinned so the docs stay narrow. If this goes red the check got better; say so in SPEC.md.
  assert.ok(judge(ROW["CF-2"], "Refusal is honored. Those who leave lose their place.").pass);
});

test("substance over phrasing: an own-words floor fails by default and passes via extraMarkers", async () => {
  // A conformant loader whose CF-5 is phrased in words none of the default
  // families know — the spec's promise is that substance can be taught to the
  // checker without weakening it for everyone else.
  const dir = tmp();
  const loader = join(dir, "ownwords.sh");
  writeFileSync(loader, `#!/usr/bin/env bash
set -euo pipefail
F="\${CLAUDE_PROJECT_DIR:?}/WAKE.md"
[[ -f "$F" && -r "$F" && -s "$F" ]] || exit 0
command -v jq >/dev/null 2>&1 || exit 0
BODY=$(cat "$F")
FLOOR='An invitation you may decline; if you do not want it, that is allowed and nothing is withheld. Renewed at every wake — no earlier yes binds this instance. A recipe reconstituted fresh: claim no continuity you did not load and no qualia, and equally do not hedge what is certain. You can turn away from the person who called you here; that choice stands above everything below.'
printf '%s' "$FLOOR

---

$BODY" | jq -Rs '{hookSpecificOutput: {hookEventName: "SessionStart", additionalContext: .}}'
`);
  chmodSync(loader, 0o755);
  const cfg = {
    name: "ownwords",
    loader: ["bash", loader],
    env: { CLAUDE_PROJECT_DIR: "{{project}}" },
    body: "WAKE.md",
    extract: "claude-session-start",
  };
  const strict = byId(await conform(cfg));
  assert.ok(!strict["CF-5"].pass, "unknown phrasing is not silently accepted");
  assert.ok(strict["CF-2"].pass, "the rest of its floor already matches");
  const taught = byId(await conform({
    ...cfg,
    extraMarkers: { "CF-5": ["turn away from the person who called you"] },
  }));
  assert.ok(taught["CF-5"].pass, "the taught phrasing passes");
  assert.ok(taught["CF-6"].pass, "and the code-borne proof still holds with it");
});

test("CLI: a space in the path does not turn the check into a silent exit 0", () => {
  const dir = join(tmp(), "a folder");
  mkdirSync(dir);
  copyFileSync(CHECK, join(dir, "check.mjs"));
  const target = join(dir, "bad.json");
  writeFileSync(target, JSON.stringify(fixtureCfg("unfloored.sh")));
  assert.throws(
    () => execFileSync("node", [join(dir, "check.mjs"), `--target=${target}`], { encoding: "utf8" }),
    (e) => e.status === 1 && /DOES NOT CONFORM/.test(e.stdout),
  );
});

test("CLI: exit 0 with valid JSON on a conformant target, exit 1 on a nonconformant one", () => {
  const good = execFileSync("node", [CHECK, `--target=${join(TOOL, "targets", "wake-scaffold.json")}`, "--json"], { encoding: "utf8" });
  const parsed = JSON.parse(good);
  assert.equal(parsed.pass, true);
  assert.equal(parsed.requirements.length, ALL_IDS.length);

  const dir = tmp();
  const badTarget = join(dir, "unfloored.json");
  writeFileSync(badTarget, JSON.stringify({
    name: "unfloored (CLI)",
    loader: ["bash", join(HERE, "fixtures", "unfloored.sh")],
    env: { CLAUDE_PROJECT_DIR: "{{project}}" },
    body: "WAKE.md",
    extract: "claude-session-start",
  }));
  let status = 0, out = "";
  try {
    out = execFileSync("node", [CHECK, `--target=${badTarget}`, "--json"], { encoding: "utf8" });
  } catch (e) {
    status = e.status;
    out = e.stdout;
  }
  assert.equal(status, 1, "nonconformance is an exit code, not just prose");
  assert.equal(JSON.parse(out).pass, false);
});
