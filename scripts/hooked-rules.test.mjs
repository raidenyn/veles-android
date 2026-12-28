// Tests of this repository's hook-delivered rules. They send events through the real hook entry, with the
// real rule files and settings; only the two gate commands are stand-ins. How the engine works is tested
// upstream. No test depends on time: each hook process answers and ends.
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { after, describe, test } from "node:test"
import { fileURLToPath } from "node:url"

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const TASK_END = "node .agents/harness/verify-gate/cli.mjs run task-end"
const RULES = [
  "repo-commit-types",
  "repo-pre-push-checks",
  "repo-real-device-testing",
  "repo-ship-flow",
  "superspec-reminder",
]
const ruleText = (name) => fs.readFileSync(path.join(ROOT, ".agents/hooked-rules", `${name}.md`), "utf8")
const BODIES = new Map(RULES.map((name) => [name, ruleText(name).split(/^---$/m).slice(2).join("---").trim()]))

const TMP = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "veles-hooked-rules-")))
after(() => fs.rmSync(TMP, { recursive: true, force: true }))
const ENV = {
  ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(GIT_|CLAUDE)/.test(name))),
  HOME: TMP,
  GIT_CONFIG_GLOBAL: os.devNull,
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "Fixture",
  GIT_AUTHOR_EMAIL: "fixture@example.invalid",
  GIT_COMMITTER_NAME: "Fixture",
  GIT_COMMITTER_EMAIL: "fixture@example.invalid",
}

// ---- processes ------------------------------------------------------------------------------------------

// At most four processes run at once, whatever number of tests is waiting.
let free = 4
const waiting = []
async function run(command, args, { cwd, env = ENV, input = "" }) {
  if (free > 0) free -= 1
  else await new Promise((resolve) => waiting.push(resolve))
  try {
    return await new Promise((resolve, reject) => {
      const child = spawn(command, args, { cwd, env })
      const out = { stdout: "", stderr: "" }
      for (const name of ["stdout", "stderr"]) {
        child[name].setEncoding("utf8")
        child[name].on("data", (chunk) => (out[name] += chunk))
      }
      child.on("error", reject)
      child.on("close", (code) => resolve({ code, ...out }))
      child.stdin.on("error", () => {})
      child.stdin.end(input)
    })
  } finally {
    const next = waiting.shift()
    if (next) next()
    else free += 1
  }
}

// ---- the fixture repository -----------------------------------------------------------------------------

/** A stand-in gate command: it logs its run in the ignored `build/`, and fails while a file `bad` exists. */
const standIn = (word) => ["sh", "-c", `echo ${word} >> build/log; test ! -e bad`]

let repos = 0
/** A git repository with this checkout's `.agents/`, on branch `feat`, with a local `origin/master`. */
async function makeRepo() {
  repos += 1
  const dir = path.join(TMP, `repo-${repos}`)
  fs.mkdirSync(path.join(dir, "build"), { recursive: true })
  fs.cpSync(path.join(ROOT, ".agents"), path.join(dir, ".agents"), { recursive: true, verbatimSymlinks: true })
  fs.copyFileSync(path.join(ROOT, "AGENTS.md"), path.join(dir, "AGENTS.md"))
  fs.writeFileSync(path.join(dir, ".gitignore"), "build/\n")
  const settingsFile = path.join(dir, ".agents/harness.json")
  const settings = JSON.parse(fs.readFileSync(settingsFile, "utf8"))
  settings["verify-gate"].gates["turn-end"].commands[0].command = standIn("fast")
  settings["verify-gate"].gates["task-end"].commands[0].command = standIn("push")
  fs.writeFileSync(settingsFile, JSON.stringify(settings, null, 2))

  const git = async (...args) => {
    const result = await run("git", args, { cwd: dir })
    assert.equal(result.code, 0, `git ${args.join(" ")}: ${result.stderr}`)
    return result.stdout.trim()
  }
  await git("init", "-q", "-b", "master")
  await git("add", "-A")
  await git("commit", "-q", "-m", "init")
  await git("update-ref", "refs/remotes/origin/master", "HEAD")
  await git("switch", "-q", "-c", "feat")

  let calls = 0
  /** Send one event to the hook entry and return what it adds or decides. */
  const hook = async (event, session, fields = {}) => {
    calls += 1
    const payload = {
      hook_event_name: event,
      session_id: session,
      cwd: dir,
      transcript_path: path.join(TMP, "transcript"),
      ...("tool_name" in fields ? { tool_use_id: `call-${calls}` } : {}),
      ...fields,
    }
    const result = await run("node", [path.join(dir, ".agents/harness/hook-runtime/claude.mjs")], {
      cwd: dir,
      env: { ...ENV, CLAUDE_PROJECT_DIR: dir },
      input: JSON.stringify(payload),
    })
    assert.equal(result.code, 0, result.stderr)
    const answer = result.stdout.trim() === "" ? {} : JSON.parse(result.stdout)
    const specific = answer.hookSpecificOutput ?? {}
    const denied = specific.permissionDecision === "deny"
    return {
      denied,
      blocked: answer.decision === "block",
      text: (denied ? specific.permissionDecisionReason : (specific.additionalContext ?? answer.reason)) ?? "",
    }
  }
  const bash = (command) => ({ tool_name: "Bash", tool_input: { command } })
  const write = (name, text) => {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true })
    fs.writeFileSync(path.join(dir, name), text)
  }
  return {
    dir,
    git,
    hook,
    write,
    remove: (name) => fs.rmSync(path.join(dir, name)),
    log: () => fs.readFileSync(path.join(dir, "build/log"), "utf8").trim().split("\n").join(" "),
    before: (session, command, fields) => hook("PreToolUse", session, { ...bash(command), ...fields }),
    ran: (session, command) =>
      hook("PostToolUse", session, {
        ...bash(command),
        tool_response: { stdout: "", stderr: "", interrupted: false },
      }),
    failed: (session, command) => hook("PostToolUseFailure", session, { ...bash(command), error: "Exit code 1" }),
    skill: (session, skill) =>
      hook("PostToolUse", session, {
        tool_name: "Skill",
        tool_input: { skill },
        tool_response: { success: true, commandName: skill },
      }),
    prompt: (session, prompt) => hook("UserPromptSubmit", session, { prompt }),
    readSkill: (session, skill) =>
      hook("PostToolUse", session, {
        tool_name: "Read",
        tool_input: { file_path: path.join(dir, ".agents/skills", skill, "SKILL.md") },
        tool_response: { type: "text" },
      }),
    edit: (session, file) =>
      hook("PreToolUse", session, {
        tool_name: "Edit",
        tool_input: { file_path: path.join(dir, file), old_string: "a", new_string: "b" },
      }),
    stop: (session, fields) => hook("Stop", session, { stop_hook_active: false, ...fields }),
    level: (name) => run("node", [".agents/harness/verify-gate/cli.mjs", "run", name], { cwd: dir }),
    tool: (...args) => run("node", [".agents/harness/rule-engine/cli.mjs", ...args], { cwd: dir }),
  }
}

/** The rules whose whole body is in the text, by name. */
const delivered = (answer) => RULES.filter((name) => answer.text.includes(BODIES.get(name)))
/** Run every case and report all the ones that fail, not only the first. */
async function every(cases, check) {
  const results = await Promise.allSettled(cases.map((item, index) => check(item, index)))
  const errors = results.flatMap((result) => (result.status === "rejected" ? [result.reason.message] : []))
  assert.deepEqual(errors, [])
}

// ---- the tests ------------------------------------------------------------------------------------------

describe("hooked rules", { concurrency: true }, () => {
  test("the device rule points to the owner-input page", async () => {
    const repo = await makeRepo()
    const answer = await repo.skill("owner-input", "openspec-ff-change")
    assert.match(answer.text, /docs\/device-runs\.md/)
  })

  test("push forms", async () => {
    const repo = await makeRepo()
    const exempt = [
      "git push origin --delete feat",
      "git push --delete origin feat",
      "git push -d origin feat",
      "git push origin -d feat",
      "git push origin :feat",
      "git push origin +:feat",
      "git push origin :a :b",
    ]
    const gated = [
      "git push",
      "git push origin feat",
      "git push --tags",
      "git -C dir push origin x",
      "git push origin feat :old",
      "git push origin feat && git branch -d tmp",
      "git push origin feat; echo -d",
      "git push origin feat 2>&1",
      "git push  origin feat # wip",
      "git push origin feat # -d",
      "git push origin feat # --delete",
      "git push # :x",
      "git push -f # :wip",
      "GIT_TRACE=1 git push origin feat",
      "git push origin feat -o -d",
      "git push origin feat > -d",
      "echo $(git push origin feat) -d",
    ]
    await every(exempt, async (command, index) => {
      const answer = await repo.before(`exempt-${index}`, command)
      assert.deepEqual([answer.denied, answer.text], [false, ""], command)
    })
    await every(gated, async (command, index) => {
      const answer = await repo.before(`gated-${index}`, command)
      assert.ok(answer.denied, `not denied: ${command}`)
      assert.deepEqual(delivered(answer), ["repo-pre-push-checks"], command)
      // Calls at the same time wait for one lock, so the reason may also be that a check is running.
      // The test "push proof" pins the reasons, one call after another.
      assert.match(answer.text, /\nverify-task-end-pass: (no task-end pass|verification is running)$/, command)
    })
  })

  test("out-of-scope and quoted forms pass", async () => {
    const repo = await makeRepo()
    const forms = [
      'bash -c "git push origin feat"',
      '"git" push',
      'bash -c "git commit -m x"',
      '"git" commit -m x',
      'git log --grep "git commit"',
      "cat > notes.txt <<'EOF'\ngit commit\ngit push\nEOF",
    ]
    await every(forms, async (command, index) => {
      assert.equal((await repo.before(`form-${index}`, command)).denied, false, command)
    })
  })

  test("commit and pull request forms", async () => {
    const repo = await makeRepo()
    const forms = [
      'git -C "work tree" commit',
      'git -C "work;tree" commit',
      "git -c k=v commit",
      "git --no-pager commit",
      'git --git-dir="a b/.git" commit',
      "git --work-tree . commit",
      "GIT_AUTHOR_NAME=x git commit",
      "git add -A && git commit -m x",
      "git add -A\ngit commit -m x",
      "gh pr create --fill",
      "gh pr edit 5 --title x",
    ]
    await every(forms, async (command, index) => {
      const answer = await repo.before(`form-${index}`, command)
      const created = command.startsWith("gh pr create")
      const rules = ["repo-commit-types", ...(created ? ["repo-real-device-testing", "superspec-reminder"] : [])]
      assert.ok(answer.denied, `not denied: ${command}`)
      assert.deepEqual(delivered(answer), rules, command)
    })
  })

  test("the reminder gates a pull request that is marked ready", async () => {
    const repo = await makeRepo()
    const first = await repo.before("ready", "gh pr ready 5")
    assert.ok(first.denied)
    assert.deepEqual(delivered(first), ["superspec-reminder"])
    assert.equal((await repo.before("ready", "gh pr ready 5")).denied, false)
  })

  test("a gate blocks once in a context", async () => {
    const repo = await makeRepo()
    const denied = async (session, commands, fields) => {
      const answers = []
      for (const command of commands) answers.push((await repo.before(session, command, fields)).denied)
      return answers
    }
    await every(
      [
        async () =>
          assert.deepEqual(await denied("retry", ['git commit -m "feat: x"', 'git commit -m "docs: x"']), [true, false]),
        async () =>
          assert.deepEqual(await denied("mixed", ["git commit", "gh pr edit 5 --title x", "git commit"]), [
            true,
            true,
            false,
          ]),
        async () => {
          assert.deepEqual(await denied("parent", ["git commit", "git commit"]), [true, false])
          const child = { agent_id: "child", agent_type: "general-purpose" }
          assert.deepEqual(await denied("parent", ["git commit"], child), [true])
          assert.deepEqual(await denied("parent", ["git commit"]), [false])
        },
        async () => {
          assert.deepEqual(await denied("compacted", ["git commit", "git commit"]), [true, false])
          await repo.hook("PreCompact", "compacted", { trigger: "manual" })
          await repo.hook("SessionStart", "compacted", { source: "compact" })
          assert.deepEqual(await denied("compacted", ["git commit"]), [true])
        },
        async () => {
          // A moment confirms a delivery that is still pending after a denial.
          assert.deepEqual(await denied("moment", ["git commit"]), [true])
          assert.ok(delivered(await repo.skill("moment", "openspec-apply-change")).includes("repo-commit-types"))
          assert.deepEqual(await denied("moment", ["gh pr edit 5 --title x"]), [false])
        },
        async () => {
          assert.ok(delivered(await repo.ran("finalize", "openspec instructions finalize")).includes("repo-commit-types"))
          assert.deepEqual(await denied("finalize", ["git commit"]), [false])
        },
      ],
      (check) => check(),
    )
  })

  // Every moment and the rules that arrive at it, in the order of RULES.
  const device = "repo-real-device-testing"
  const ship = "repo-ship-flow"
  const reminder = "superspec-reminder"
  const skills = {
    "openspec-ff-change": [device, reminder],
    "openspec-propose": [device],
    "openspec-new-change": [reminder],
    "openspec-continue-change": [device, ship, reminder],
    "openspec-apply-change": ["repo-commit-types", device, reminder],
    "openspec-verify-change": [device, ship, reminder],
    "openspec-sync-specs": [reminder],
    "openspec-archive-change": [ship, reminder],
    "openspec-explore": [],
  }
  const commands = {
    "openspec new change x": [],
    "openspec instructions brainstorm --change x": [reminder],
    "openspec instructions proposal --change x": [reminder],
    "openspec instructions design --change x": [reminder],
    "openspec instructions specs --change x": [reminder],
    "openspec instructions tasks --change x": [device, reminder],
    "openspec instructions plan --change x": [device, reminder],
    "openspec instructions verify --change x": [ship, reminder],
    "openspec instructions finalize --change x": RULES,
    "gh pr create --draft --fill": [ship],
    "gh pr ready 5": [ship],
    "gh pr merge 5 --auto --squash": [ship],
    "gh pr view 5": [],
    "git push origin x": [reminder],
    "openspec status --change x": [],
  }

  test("moments", async () => {
    const repo = await makeRepo()
    const cases = [
      ...Object.entries(skills).flatMap(([skill, rules]) => [
        ["skill call", skill, rules, repo.skill],
        ["prompt", `/${skill} x`, rules, repo.prompt],
        ["skill file", skill, rules, repo.readSkill],
      ]),
      ...Object.entries(commands).flatMap(([command, rules]) => [
        ["command", command, rules, repo.ran],
        ["failed command", command, [], repo.failed],
      ]),
    ]
    await every(cases, async ([kind, value, rules, send], index) => {
      const answer = await send(`moment-${index}`, value)
      assert.deepEqual(delivered(answer), rules, `${kind}: ${value}`)
      if (rules.length === 0) assert.equal(answer.text, "", `${kind}: ${value}`)
    })
  })

  test("a repeated trigger delivers once, another trigger again", async () => {
    const repo = await makeRepo()
    const apply = skills["openspec-apply-change"]
    const finalize = "openspec instructions finalize --change x"
    assert.deepEqual(delivered(await repo.skill("s", "openspec-apply-change")), apply)
    assert.deepEqual(delivered(await repo.readSkill("s", "openspec-apply-change")), [])
    assert.deepEqual(delivered(await repo.ran("s", finalize)), commands[finalize])
    assert.deepEqual(delivered(await repo.ran("s", finalize)), [])
    await repo.hook("PreCompact", "s", { trigger: "auto" })
    assert.deepEqual(delivered(await repo.skill("s", "openspec-apply-change")), apply)
  })

  test("push proof", async () => {
    const repo = await makeRepo()
    let session = 0
    const push = async (reason) => {
      session += 1
      for (const attempt of [1, 2]) {
        const answer = await repo.before(`push-${session}`, "git push origin feat")
        if (reason === null) assert.equal(answer.denied, false, answer.text)
        else {
          assert.ok(answer.denied, `attempt ${attempt} was not denied: ${reason}`)
          assert.deepEqual(delivered(answer), ["repo-pre-push-checks"])
          assert.ok(answer.text.includes(reason), `${reason}: ${answer.text.slice(-200)}`)
        }
      }
    }
    const pass = async (level) => {
      const result = await repo.level(level)
      assert.equal(result.code, 0, result.stdout + result.stderr)
    }

    await push("verify-task-end-pass: no task-end pass")
    await pass("turn-end")
    await push("no task-end pass")
    await pass("task-end")
    assert.match(repo.log(), /push$/)
    await push(null)

    await repo.git("commit", "-q", "--allow-empty", "-m", "later")
    await push("HEAD changed")
    await pass("task-end")
    await push(null)

    repo.write("new.txt", "x")
    await push("dirty checkout")
    repo.remove("new.txt")
    await push(null)

    await repo.git("switch", "-q", "-c", "other")
    await push("verification inputs changed")
    await pass("task-end")
    await push(null)

    await repo.git("update-ref", "refs/remotes/origin/master", "HEAD")
    await push("verification inputs changed")
    await pass("task-end")
    await push(null)

    repo.write("bad", "x")
    await repo.git("add", "-A")
    await repo.git("commit", "-q", "-m", "bad")
    assert.notEqual((await repo.level("task-end")).code, 0)
    session += 1
    assert.ok((await repo.before(`push-${session}`, "git push origin feat")).denied)
  })

  const receipt = (iteration) => `# Receipt\n\n**Iteration**: ${iteration}\n`
  const decision = (iteration, fail, warnings, pass) =>
    `${receipt(iteration)}\n- [${pass}] ✅ PASS\n- [${warnings}] ⚠️ PASS WITH WARNINGS\n- [${fail}] ❌ FAIL\n`
  const change = (name) => `openspec/changes/${name}`
  // [name, files, whether the stop is blocked]
  const receipts = [
    ["after-apply", { "apply.md": receipt("`1`") }, true],
    ["plain-iteration", { "apply.md": receipt("1") }, true],
    ["before-apply", { "tasks.md": "- [ ] 1.1 x\n" }, false],
    ["passing-verify", { "apply.md": receipt("`1`"), "verify.md": decision("`1`", " ", " ", "x") }, true],
    ["warnings-verify", { "apply.md": receipt("`1`"), "verify.md": decision("`1`", " ", "x", " ") }, true],
    ["failing-verify", { "apply.md": receipt("`1`"), "verify.md": decision("`1`", "x", " ", " ") }, false],
    ["plain-failing-verify", { "apply.md": receipt("1"), "verify.md": decision("1", "x", " ", " ") }, false],
    ["earlier-failing-verify", { "apply.md": receipt("`2`"), "verify.md": decision("`1`", "x", " ", " ") }, true],
    ["finalized", { "apply.md": receipt("`1`"), "finalize.md": "x\n" }, false],
    ["archived", { "apply.md": receipt("`1`"), "../archive/2026-01-02-archived/apply.md": receipt("`1`") }, false],
  ]

  test("finalize reminder reads the receipts", async () => {
    const repo = await makeRepo()
    for (const [name, files] of receipts)
      for (const [file, text] of Object.entries(files)) repo.write(path.join(change(name), file), text)
    // One after another: every stop also runs the turn-end gate, which holds a lock.
    for (const [name, , blocked] of receipts) {
      await repo.skill(name, "openspec-apply-change")
      await repo.ran(name, `openspec status --change ${name}`)
      const answer = await repo.stop(name)
      assert.equal(answer.blocked, blocked, `${name}: ${answer.text}`)
      if (!blocked) continue
      assert.deepEqual(delivered(answer), ["superspec-reminder"], name)
      assert.ok(answer.text.includes(`\`${name}\``), name)
      assert.equal((await repo.stop(name)).blocked, false, `${name}: second stop`)
    }
  })

  test("finalize reminder follows the phases of a session", async () => {
    const repo = await makeRepo()
    const apply = async (session, name) => {
      await repo.skill(session, "openspec-apply-change")
      await repo.ran(session, `openspec status --change ${name}`)
    }
    const blocked = async (session, fields) => (await repo.stop(session, fields)).blocked
    repo.write(`${change("demo")}/apply.md`, receipt("`1`"))

    await apply("phases", "demo")
    const running = { background_tasks: [{ id: "child", type: "subagent", status: "running" }] }
    assert.equal(await blocked("phases", running), false, "a running subagent holds the reminder back")
    assert.equal(await blocked("phases"), true, "after apply")
    await repo.hook("PreCompact", "phases", { trigger: "manual" })
    assert.equal(await blocked("phases"), false, "a compaction keeps the record")
    assert.equal(await blocked("phases", { stop_hook_active: true }), false, "same phase in a continued turn")
    repo.write(`${change("demo")}/verify.md`, decision("`1`", " ", " ", "x"))
    assert.equal(await blocked("phases", { stop_hook_active: true }), true, "after a passing verify")
    repo.write(`${change("demo")}/apply.md`, receipt("`2`"))
    assert.equal(await blocked("phases"), true, "a new iteration")
    assert.equal(await blocked("phases"), false, "the same iteration")

    // A session that did not apply, or that names the change only in another command, is not reminded.
    await repo.ran("no-apply", "openspec status --change demo")
    await repo.ran("no-apply", "openspec instructions apply --change demo")
    assert.equal(await blocked("no-apply"), false, "no apply skill")
    await repo.skill("other-command", "openspec-apply-change")
    await repo.ran("other-command", 'grep -- "--change demo" notes.txt')
    assert.equal(await blocked("other-command"), false, "no openspec command")

    // A subagent's own turn end is never blocked by the reminder.
    await apply("subagent", "demo")
    const child = { agent_id: "child", agent_type: "general-purpose", stop_hook_active: false }
    assert.equal((await repo.hook("SubagentStop", "subagent", child)).blocked, false, "a subagent's stop")

    // The receipts may be in a linked worktree only.
    const linked = path.join(TMP, "linked")
    await repo.git("worktree", "add", "-q", linked, "-b", "linked")
    fs.mkdirSync(path.join(linked, change("elsewhere")), { recursive: true })
    fs.writeFileSync(path.join(linked, change("elsewhere"), "apply.md"), receipt("`1`"))
    await apply("linked", "elsewhere")
    assert.equal(await blocked("linked"), true, "receipts in a linked worktree")
  })

  // A subagent call of the main agent. The marker makes it a reviewer, so that the guard against a second
  // writing helper has nothing to say.
  const subagent = (input) => ({
    tool_name: "Agent",
    tool_input: { description: "x", prompt: "<!-- superspec:child-role=reviewer-docs -->\nx", ...input },
  })

  test("a session without a run mark meets no conductor rule", async () => {
    const repo = await makeRepo()
    const start = await repo.hook("PreToolUse", "none", subagent())
    assert.deepEqual([start.denied, start.text], [false, ""], "a background subagent")
    await repo.hook("PostToolUse", "none", { ...subagent(), tool_response: { status: "completed" } })
    assert.equal((await repo.stop("none")).blocked, false, "a turn end")
    for (const command of ["gh pr ready 1", "gh pr merge 1"]) {
      const { text } = await repo.before("none", command)
      assert.doesNotMatch(text, /conductor|head.review/i, command)
    }
  })

  test("a conductor run is held until its hand-off", async () => {
    const repo = await makeRepo()
    const markFile = ".git/agent-harness/conductor-run.json"
    const mark = (phase, handoff) => repo.write(markFile, JSON.stringify({ launchKey: "k", phase, handoff }))
    const running = { background_tasks: [{ id: "child", type: "subagent", status: "running" }] }

    // The session whose shell command wrote the mark owns the run.
    mark("plan", null)
    await repo.ran("owner", "true")
    const denied = await repo.hook("PreToolUse", "owner", subagent())
    assert.ok(denied.denied, "a background subagent of the run")
    assert.match(denied.text, /run_in_background: false/)
    const inFront = await repo.hook("PreToolUse", "owner", subagent({ run_in_background: false }))
    assert.equal(inFront.denied, false, "a foreground subagent of the run")
    await repo.hook("PostToolUse", "owner", {
      ...subagent({ run_in_background: false }),
      tool_response: { status: "completed" },
    })

    assert.equal((await repo.stop("owner", running)).blocked, false, "work still runs in the background")
    const held = await repo.stop("owner")
    assert.ok(held.blocked, "an open phase")
    const rule = path.join(repo.dir, ".agents/harness/conductor-guards/rules/conductor-run.md")
    assert.ok(held.text.includes(fs.readFileSync(rule, "utf8").split(/^---$/m).slice(2).join("---").trim()))
    assert.equal((await repo.stop("owner")).blocked, false, "the same phase again")
    assert.equal((await repo.stop("reviewer")).blocked, false, "a session that does not own the run")

    mark("implement", null)
    await repo.ran("owner", "true")
    assert.ok((await repo.stop("owner")).blocked, "the next phase")
    mark("implement", "pr-armed")
    assert.equal((await repo.stop("handed-off")).blocked, false, "a phase that was handed off")
    repo.write(markFile, "{")
    assert.equal((await repo.stop("damaged")).blocked, false, "a damaged mark locks nobody")
  })

  test("the harness copies are read-only", async () => {
    const repo = await makeRepo()
    for (const attempt of [1, 2]) {
      const answer = await repo.edit("s", ".agents/harness/lock.json")
      assert.ok(answer.denied, `attempt ${attempt}`)
    }
    for (const file of [".agents/harness.json", ".agents/hooked-rules/repo-commit-types.md"])
      assert.equal((await repo.edit("s", file)).denied, false, file)
  })

  test("rules checked out with CRLF are valid and leave the pointer block current", async () => {
    const repo = await makeRepo()
    for (const name of RULES) repo.write(`.agents/hooked-rules/${name}.md`, ruleText(name).replaceAll("\n", "\r\n"))
    for (const args of [["check"], ["pointers", "--check"]]) {
      const result = await repo.tool(...args)
      assert.equal(result.code, 0, `${args.join(" ")}: ${result.stdout}${result.stderr}`)
    }
  })
})

test("the listed rules are the files on disk", () => {
  const files = fs.readdirSync(path.join(ROOT, ".agents/hooked-rules"))
  assert.deepEqual(files.sort(), RULES.map((name) => `${name}.md`))
})

test("texts", () => {
  const pointer = (name) => /^pointer: "(.*)"$/m.exec(ruleText(name))[1]
  const settings = JSON.parse(fs.readFileSync(path.join(ROOT, ".agents/harness.json"), "utf8"))
  const guide = BODIES.get("repo-commit-types")
  const types = [...guide.matchAll(/^- `([a-z]+)` — /gm)].map((match) => match[1])
  assert.equal(types.length, 11)
  assert.deepEqual(types.sort(), [...settings.commits.types].sort())
  const flat = guide.replace(/\s+/g, " ")
  assert.ok(
    flat.includes(
      "Use `!` or a `BREAKING CHANGE:` footer only with `feat`: any `!` bumps the major version of the " +
        "touched components, and major bumps are reserved for features.",
    ),
  )
  for (const text of [guide, pointer("repo-commit-types")]) assert.ok(text.includes("type(scope): description"))

  const push = BODIES.get("repo-pre-push-checks").replace(/\s+/g, " ")
  assert.ok(push.includes(TASK_END))
  assert.ok(pointer("repo-pre-push-checks").includes(TASK_END))
  assert.ok(!pointer("repo-pre-push-checks").includes("verify.py"))
  const order = ["Commit everything first", TASK_END, "in the background", "do not edit", "Fix every `FAIL`", "then push"]
  const places = order.map((part) => push.indexOf(part))
  assert.ok(places.every((place, index) => place >= 0 && (index === 0 || place > places[index - 1])), `${places}`)
  assert.match(push, /`python3 -I scripts\/verify\.py`, with or without `--branch`, is for checking by hand\. It does not open/)
  assert.ok(push.includes("CI runs every test"))

  for (const name of RULES) assert.ok(!ruleText(name).includes("opsx:"), name)
})
