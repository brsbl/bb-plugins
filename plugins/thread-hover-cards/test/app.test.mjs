import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

const dom = new JSDOM(
  `<head></head>
  <body>
    <div class="group/thread-row">
      <a data-sidebar-thread-id="thr_1" href="/threads/thr_1">Thread</a>
    </div>
    <button id="css-hidden-control" style="display: none">Hidden control</button>
    <button id="thread-row-successor">Next control</button>
  </body>`,
  { url: "http://localhost" },
);

const { window } = dom;
const realDateNow = Date.now;
const realPerformance = globalThis.performance;
let testNow = realDateNow();
let testMonotonicNow = 0;
Date.now = () => testNow;
Object.assign(globalThis, {
  document: window.document,
  Element: window.Element,
  Event: window.Event,
  FocusEvent: window.FocusEvent,
  HTMLElement: window.HTMLElement,
  KeyboardEvent: window.KeyboardEvent,
  MutationObserver: window.MutationObserver,
  Node: window.Node,
  PointerEvent: window.PointerEvent,
  performance: { now: () => testMonotonicNow },
  window,
  requestAnimationFrame(callback) {
    callback(0);
    return 1;
  },
});

// The plugin only installs on a hover-capable fine pointer. JSDOM has no real
// media support, so drive it from here and start out as a desktop pointer.
let hoverCapablePointer = true;
const mediaChangeListeners = new Set();
window.matchMedia = (query) => ({
  media: query,
  get matches() {
    return hoverCapablePointer;
  },
  addEventListener(type, listener) {
    if (type === "change") mediaChangeListeners.add(listener);
  },
  removeEventListener(type, listener) {
    if (type === "change") mediaChangeListeners.delete(listener);
  },
});

function setHoverCapablePointer(value) {
  hoverCapablePointer = value;
  for (const listener of [...mediaChangeListeners]) listener({ matches: value });
}

const requestBodies = [];
const routedModels = {
  thr_routed_claude: "account-pool-claude/claude-opus-5-6",
  thr_routed_gpt: "account-pool-codex/gpt-6.3-astra",
};
let localRepository = {
  name: "Personal",
  path: "/Users/alex/.bb/personal-workspaces/env_pmgnprh2j6",
};
const sectionRequestBodies = [];
const emptyDiagnostics = { startedAt: 0, stages: [], totalMs: 0 };
const SECTION_NOW = testNow;
const sectionSummaries = new Map([
  [
    "Design",
    {
      diagnostics: emptyDiagnostics,
      failed: 1,
      known: true,
      projects: ["bb", "moss", "ottonomous", "loop-machine"],
      questions: 2,
      total: 13,
      unread: 4,
      working: 3,
    },
  ],
  [
    "Writing",
    {
      diagnostics: emptyDiagnostics,
      failed: 0,
      known: true,
      projects: [],
      questions: 0,
      total: 0,
      unread: 0,
      working: 0,
    },
  ],
  [
    "Quiet",
    {
      diagnostics: emptyDiagnostics,
      failed: 0,
      known: true,
      projects: ["Personal"],
      questions: 0,
      total: 6,
      unread: 0,
      working: 0,
    },
  ],
  [
    "Pinned",
    {
      diagnostics: emptyDiagnostics,
      failed: 0,
      known: false,
      projects: [],
      questions: 0,
      total: 0,
      unread: 0,
      working: 0,
    },
  ],
  [
    "Delayed A",
    {
      diagnostics: emptyDiagnostics,
      failed: 0,
      known: true,
      projects: [],
      questions: 0,
      total: 1,
      unread: 0,
      working: 0,
    },
  ],
  [
    "Delayed B",
    {
      diagnostics: emptyDiagnostics,
      failed: 0,
      known: true,
      projects: [],
      questions: 0,
      total: 2,
      unread: 0,
      working: 0,
    },
  ],
]);
const summaryRequestMetadata = [];
const timingRequestBodies = [];
const pullRequestBodies = [];
let delayedRefresh = null;
let delayNextRefreshFor = null;
const delayNextSummaryFor = new Set();
const delayedSummaryResponses = new Map();
const delayNextTimingFor = new Set();
const delayedTimingResponses = new Map();
const delayNextPullRequestFor = new Set();
const delayedPullRequestResponses = new Map();
const delayNextSectionFor = new Set();
const delayedSectionResponses = new Map();
const abortedSummaryThreadIds = [];
const abortedSectionNames = [];
let activeDelayedSummaryRequests = 0;
let maxActiveDelayedSummaryRequests = 0;
let idleRestartIsActive = false;
let branchTestBranch = "branch-a";

function deferResponse({
  delayedThreads,
  resolvers,
  response,
  signal,
  threadId,
  trackSummary = false,
  abortedIds = abortedSummaryThreadIds,
}) {
  if (!delayedThreads.delete(threadId)) return null;
  if (trackSummary) {
    activeDelayedSummaryRequests += 1;
    maxActiveDelayedSummaryRequests = Math.max(
      maxActiveDelayedSummaryRequests,
      activeDelayedSummaryRequests,
    );
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    const settle = (callback) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener("abort", abort);
      if (trackSummary) activeDelayedSummaryRequests -= 1;
      resolvers.delete(threadId);
      callback();
    };
    const abort = () => {
      abortedIds.push(threadId);
      settle(() => reject(new DOMException("Aborted", "AbortError")));
    };
    if (signal?.aborted) {
      abort();
      return;
    }
    signal?.addEventListener("abort", abort, { once: true });
    resolvers.set(threadId, () => settle(() => resolve(response)));
  });
}

globalThis.fetch = async (url, init) => {
  const request = JSON.parse(init.body);
  if (String(url).endsWith("/sectionSummary")) {
    sectionRequestBodies.push(request);
    const summary = sectionSummaries.get(request.name);
    if (!summary) {
      return new Response(
        JSON.stringify({ ok: false, error: { message: "Unknown section." } }),
        { status: 404 },
      );
    }
    const response = new Response(
      JSON.stringify({ ok: true, result: summary }),
      { status: 200 },
    );
    return (
      deferResponse({
        abortedIds: abortedSectionNames,
        delayedThreads: delayNextSectionFor,
        resolvers: delayedSectionResponses,
        response,
        signal: init.signal,
        threadId: request.name,
      }) ?? response
    );
  }
  const isLocal = request.threadId.startsWith("thr_local");
  const isClaude = request.threadId === "thr_claude";
  const isClaudeVersion = request.threadId === "thr_claude_version";
  const hasNoPullRequest = request.threadId === "thr_no_pr";
  const pullRequestUnavailable = request.threadId === "thr_pr_unavailable";
  const isDraftPullRequest = request.threadId === "thr_draft_pr";
  const isBlockedPullRequest = request.threadId === "thr_blocked_pr";
  const isFailingPullRequest = request.threadId === "thr_failing_pr";
  const isPendingPullRequest = request.threadId === "thr_pending_pr";
  const isReadyPullRequest = request.threadId === "thr_ready_pr";
  const isMergedPullRequest = request.threadId === "thr_merged_pr";
  const isClosedPullRequest = request.threadId === "thr_closed_pr";
  const isDoneWithoutCompletion =
    request.threadId === "thr_done_without_completion";
  const isStateRace = request.threadId === "thr_state_race";
  const isIdleRestart = request.threadId === "thr_idle_restart";
  const isBranchIdentity = request.threadId === "thr_branch_identity";
  const now = Date.now();
  if (String(url).endsWith("/threadTiming")) {
    timingRequestBodies.push(request);
    const response = new Response(
      JSON.stringify({
        ok: true,
        result: {
          currentTurnCompletedAt:
            isLocal || isStateRace || (isIdleRestart && !idleRestartIsActive)
              ? now - 65_000
              : null,
          currentTurnStartedAt: isLocal
            ? now - 185_000
            : isStateRace
              ? now - 125_000
              : isIdleRestart
                ? now - (idleRestartIsActive ? 30_000 : 125_000)
              : hasNoPullRequest
                ? null
                : now - 65_000,
          diagnostics: {
            startedAt: now,
            stages: [
              {
                durationMs: 0.5,
                name: "timeline",
                outcome: "ok",
              },
            ],
            totalMs: 0.5,
          },
          status:
            isLocal || isDoneWithoutCompletion || isStateRace
              ? "idle"
              : isIdleRestart
                ? idleRestartIsActive
                  ? "active"
                  : "idle"
              : "active",
        },
      }),
      { headers: { "content-type": "application/json" }, status: 200 },
    );
    return (
      deferResponse({
        delayedThreads: delayNextTimingFor,
        resolvers: delayedTimingResponses,
        response,
        threadId: request.threadId,
      }) ?? response
    );
  }

  if (String(url).endsWith("/threadPullRequest")) {
    pullRequestBodies.push(request);
    const response = new Response(
      JSON.stringify({
        ok: true,
        result: {
          diagnostics: {
            startedAt: now,
            stages: [
              {
                cache: "miss",
                durationMs: 1,
                name: "pullRequest",
                outcome: "ok",
              },
            ],
            totalMs: 1,
          },
          pullRequest:
            isLocal || hasNoPullRequest
              ? { kind: "absent" }
              : pullRequestUnavailable
                ? { kind: "unavailable" }
                : {
                    kind: "available",
                    number:
                      isBranchIdentity && branchTestBranch === "branch-a"
                        ? 41
                        : 42,
                    signal: isDraftPullRequest
                      ? "Draft"
                      : isBlockedPullRequest
                        ? "Blocked"
                        : isFailingPullRequest
                          ? "Checks failing"
                          : isPendingPullRequest
                            ? "Checks pending"
                            : isReadyPullRequest
                              ? "Ready to merge"
                              : isMergedPullRequest
                                ? "Merged"
                                : isClosedPullRequest
                                  ? "Closed"
                                  : "Checks passing",
                    state: isDraftPullRequest
                      ? "draft"
                      : isMergedPullRequest
                        ? "merged"
                        : isClosedPullRequest
                          ? "closed"
                          : "open",
                    title: "Thread previews",
                    url: `https://github.com/acme/bb/pull/${
                      isBranchIdentity && branchTestBranch === "branch-a"
                        ? 41
                        : 42
                    }`,
                  },
          repository: {
            branch: isBranchIdentity
              ? branchTestBranch
              : "feature/hover-cards",
            path: "/workspace/acme/bb",
          },
        },
      }),
      { headers: { "content-type": "application/json" }, status: 200 },
    );
    return (
      deferResponse({
        delayedThreads: delayNextPullRequestFor,
        resolvers: delayedPullRequestResponses,
        response,
        threadId: request.threadId,
      }) ?? response
    );
  }

  summaryRequestMetadata.push(request);
  requestBodies.push({ threadId: request.threadId });
  const response = new Response(
    JSON.stringify({
      ok: true,
      result: {
        currentTurnCompletedAt: null,
        currentTurnStartedAt: null,
        diagnostics: {
          startedAt: now,
          stages: [
            {
              durationMs: 1,
              name: "thread",
              outcome: "ok",
            },
            {
              cache: "hit",
              durationMs: 0,
              name: "project",
              outcome: "ok",
            },
          ],
          totalMs: 1,
        },
        latestAssistantMessage: isLocal
          ? "**Done**—hover cards are *ready* for foo_bar_baz, \\_literal\\_, and __tests__ with `Cmd+R`.\n\n## Canary\nIgnore this secondary section.\n\n| Work | PR | Status |\n| --- | --- | --- |\n| Hover cards | #42 | Ready |"
          : isIdleRestart
            ? idleRestartIsActive
              ? "Restarted agent update"
              : "Finished agent update"
            : request.threadId.startsWith("thr_fanout_") ||
                request.threadId === "thr_first_content"
              ? `Agent update for ${request.threadId}`
          : hasNoPullRequest
            ? null
            : "**Agent update**—implementing concise hover cards for foo_bar_baz and \\_literal\\_",
        hostName: "Brsbl Mac",
        permissionMode: isLocal || isClaude || isClaudeVersion
          ? "auto"
          : isDraftPullRequest
            ? "accept-edits"
            : "full",
        pullRequest:
          isLocal || hasNoPullRequest
            ? { kind: "absent" }
            : { kind: "pending" },
        provider: {
          displayName: isClaude || isClaudeVersion ? "Claude" : "Codex",
          id: routedModels[request.threadId]
            ? "bb-harness"
            : isClaude || isClaudeVersion
              ? "claude-code"
              : "codex",
          logoUrl: null,
          model: routedModels[request.threadId] ?? (isClaudeVersion
            ? "claude-opus-4-8[1m]"
            : isClaude
              ? "claude-sonnet-5"
              : "gpt-5.6-sol"),
          reasoningLevel: isClaude || isClaudeVersion ? "medium" : "xhigh",
        },
        repository: isLocal
          ? {
              branch: null,
              isGitRepository: false,
              name: localRepository.name,
              path: localRepository.path,
            }
          : {
              branch: isBranchIdentity
                ? branchTestBranch
                : "feature/hover-cards",
              isGitRepository: true,
              name: "acme/bb",
              path: "/workspace/acme/bb",
            },
        status:
          isLocal || isDoneWithoutCompletion
            ? "idle"
            : isIdleRestart
              ? idleRestartIsActive
                ? "active"
                : "idle"
              : "active",
      },
    }),
    { headers: { "content-type": "application/json" }, status: 200 },
  );
  const delayedSummary = deferResponse({
    delayedThreads: delayNextSummaryFor,
    resolvers: delayedSummaryResponses,
    response,
    signal: init.signal,
    threadId: request.threadId,
    trackSummary: true,
  });
  if (delayedSummary) return delayedSummary;
  if (delayNextRefreshFor === request.threadId) {
    delayNextRefreshFor = null;
    return new Promise((resolve) => {
      delayedRefresh = () => resolve(response);
    });
  }
  return response;
};

let contentScriptRegistration = null;

globalThis.__bbPluginRuntime = {
  pluginSdkApp: {
    definePluginApp(setup) {
      setup({
        contentScripts: {
          register(registration) {
            contentScriptRegistration = registration;
          },
        },
      });
      return { __bbPluginApp: true, setup };
    },
  },
};

await import("../dist/app.js");
assert.ok(
  contentScriptRegistration,
  "registers hover behavior as a lifecycle-managed content script",
);
const contentScriptController = new AbortController();
let disposeContentScript = await contentScriptRegistration.mount({
  generation: 1,
  pluginId: "thread-hover-cards",
  signal: contentScriptController.signal,
});

let trigger = window.document.querySelector("[data-sidebar-thread-id]");
assert.ok(trigger);
const threadRowSuccessor = window.document.getElementById(
  "thread-row-successor",
);
assert.ok(threadRowSuccessor);

const style = window.document.getElementById("bb-thread-hover-card-styles");
assert.ok(style);
assert.match(style.textContent, /\.bb-thread-hover-card \{/);
assert.match(
  style.textContent,
  /background: color-mix\(in srgb, var\(--popover\) 82%, transparent\)/,
);
assert.match(style.textContent, /backdrop-filter: blur\(18px\)/);
assert.match(style.textContent, /var\(--foreground\) 4%, transparent/);
assert.match(style.textContent, /font-weight: 400/);
assert.match(
  style.textContent,
  /\.bb-thread-hover-card__message[\s\S]*?font-weight: 350/,
);
assert.match(
  style.textContent,
  /\.bb-thread-hover-card__message[\s\S]*?-webkit-line-clamp: 2/,
);
assert.match(
  style.textContent,
  /\.bb-thread-hover-card__summary \{[\s\S]*?padding-block: 0\.1875rem/,
);
assert.match(
  style.textContent,
  /\.bb-thread-hover-card__summary\[data-working="true"\][\s\S]*?\.bb-thread-hover-card__message \{[\s\S]*?background-clip: text;[\s\S]*?-webkit-text-fill-color: transparent;[\s\S]*?bb-thread-hover-card-message-shimmer/,
);
assert.doesNotMatch(
  style.textContent,
  /\.bb-thread-hover-card__summary\[data-working="true"\]::after/,
);
assert.match(
  style.textContent,
  /\.bb-thread-hover-card__time-icon\[data-tone="success"\][\s\S]*?var\(--success\)/,
);
assert.match(
  style.textContent,
  /\.bb-thread-hover-card__provider-identity \{[\s\S]*?justify-content: flex-start;[\s\S]*?gap: 0.25rem/,
);
assert.match(
  style.textContent,
  /\.bb-thread-hover-card__provider-model\.bb-thread-hover-card__truncate \{[\s\S]*?flex: 0 1 auto/,
);
assert.match(
  style.textContent,
  /\.bb-thread-hover-card__provider-model,[\s\S]*?\.bb-thread-hover-card__reasoning,[\s\S]*?\.bb-thread-hover-card__access \{[\s\S]*?font-size: 0\.75rem;[\s\S]*?line-height: 1\.25/,
);
assert.match(
  style.textContent,
  /\.bb-thread-hover-card__reasoning,[\s\S]*?\.bb-thread-hover-card__access \{[\s\S]*?--subtle-foreground/,
);
assert.match(
  style.textContent,
  /\.bb-thread-hover-card__provider-icon \{[\s\S]*?width: 1rem;[\s\S]*?height: 1rem;[\s\S]*?color: var\(--muted-foreground\)/,
);
assert.doesNotMatch(style.textContent, /--font-mono/);
assert.match(style.textContent, /\.bb-thread-hover-card__context/);
assert.match(
  style.textContent,
  /\.bb-thread-hover-card__context \{[\s\S]*?width: 100%;[\s\S]*?flex-wrap: nowrap;/,
);
assert.match(
  style.textContent,
  /\.bb-thread-hover-card__project[\s\S]*?max-width: 38%;[\s\S]*?flex: 0 1 auto/,
);
assert.match(
  style.textContent,
  /\.bb-thread-hover-card__host \{[\s\S]*?flex: 1 1 4rem;/,
);
assert.match(
  style.textContent,
  /\.bb-thread-hover-card__host \{[\s\S]*?min-width: 0;/,
);
assert.match(
  style.textContent,
  /\.bb-thread-hover-card__host-name \{[\s\S]*?text-overflow: ellipsis/,
);
assert.match(style.textContent, /\.bb-thread-hover-card__pr-status/);
assert.match(
  style.textContent,
  /\.bb-thread-hover-card__reasoning,[\s\S]*?\.bb-thread-hover-card__access \{[\s\S]*?flex: none;[\s\S]*?--subtle-foreground,[\s\S]*?white-space: nowrap/,
);
assert.match(
  style.textContent,
  /\.bb-thread-hover-card__access \{[\s\S]*?gap: 0\.1875rem;[\s\S]*?margin-left: 0\.25rem/,
);
assert.match(
  style.textContent,
  /\.bb-thread-hover-card__permission-icon \{[\s\S]*?width: 0\.75rem;[\s\S]*?height: 0\.75rem/,
);
assert.match(
  style.textContent,
  /\.bb-thread-hover-card__access\[data-permission-mode="accept-edits"\],[\s\S]*?\.bb-thread-hover-card__access\[data-permission-mode="auto"\] \{[\s\S]*?var\(--muted-foreground\) 72%, transparent/,
);
assert.match(
  style.textContent,
  /\.bb-thread-hover-card__access\[data-permission-mode="full"\][\s\S]*?var\(--warning-text, var\(--warning\)\)/,
);
assert.match(
  style.textContent,
  /\.bb-thread-hover-card__pr \{[\s\S]*?flex: none;[\s\S]*?overflow: visible/,
);
assert.match(style.textContent, /var\(--success\) 9%, transparent/);
assert.match(style.textContent, /var\(--pr-merged\) 9%, transparent/);
assert.match(style.textContent, /@supports not/);

const pointerOver = new window.Event("pointerover", { bubbles: true });
Object.defineProperties(pointerOver, {
  pointerType: { value: "mouse" },
  relatedTarget: { value: null },
});
delayNextSummaryFor.add("thr_1");
trigger.dispatchEvent(pointerOver);
await new Promise((resolve) => setTimeout(resolve, 100));
assert.ok(
  window.document.getElementById("bb-thread-hover-card")?.hidden ?? true,
  "keeps an uncached card closed while the pointer settles",
);
assert.deepEqual(
  requestBodies,
  [],
  "waits for the pointer to settle before requesting a summary",
);
await new Promise((resolve) => setTimeout(resolve, 60));
const card = window.document.getElementById("bb-thread-hover-card");
assert.ok(card, "opens the hover card once the pointer settles");
assert.equal(card.hidden, false);
assert.equal(card.dataset.bbHoverCardRenderState, "loading");
assert.equal(card.getAttribute("aria-busy"), "true");
assert.deepEqual(
  requestBodies,
  [{ threadId: "thr_1" }],
  "requests the summary once the pointer settles",
);
assert.equal(typeof summaryRequestMetadata[0]?.clientId, "string");
assert.equal(summaryRequestMetadata[0]?.generation, 1);
assert.deepEqual(
  timingRequestBodies,
  [],
  "does not block first paint on timing hydration",
);
assert.match(card.textContent, /Loading thread summary/);
delayedSummaryResponses.get("thr_1")?.();
await new Promise((resolve) => setTimeout(resolve, 20));

assert.equal(card.hidden, false);
assert.equal(card.dataset.bbHoverCardRenderState, "complete");
assert.equal(card.hasAttribute("aria-busy"), false);
assert.equal(card.dataset.bbPlugin, "thread-hover-cards");
assert.equal(card.hasAttribute("data-bb-portaled-overlay"), true);
assert.equal(trigger.getAttribute("aria-describedby"), "bb-thread-hover-card");
assert.deepEqual(requestBodies, [{ threadId: "thr_1" }]);
assert.deepEqual(pullRequestBodies, [{ threadId: "thr_1" }]);
assert.doesNotMatch(card.textContent, /Agent working/);
assert.equal(
  card.querySelector(".bb-thread-hover-card__runtime [data-time-value]")
    ?.textContent,
  "1m",
);
assert.equal(
  card.querySelector(".bb-thread-hover-card__runtime .bb-thread-hover-card__sr-only")
    ?.textContent,
  "Run time ",
);
assert.equal(
  card.querySelector(".bb-thread-hover-card__times")?.children.length,
  1,
);
assert.equal(card.querySelector(".bb-thread-hover-card__updated"), null);
assert.equal(
  card.querySelector(".bb-thread-hover-card__provider .bb-thread-hover-card__sr-only")
    ?.textContent,
  "Codex, ",
);
assert.equal(
  card
    .querySelector(".bb-thread-hover-card__runtime")
    ?.querySelector('[data-icon="Loading03Icon"]')
    ?.getAttribute("data-animated"),
  "true",
);
assert.equal(
  card
    .querySelector(".bb-thread-hover-card__runtime")
    ?.querySelector('[data-icon="AlarmClockIcon"]'),
  null,
);
assert.equal(card.querySelector('[data-icon="Appointment02Icon"]'), null);
assert.match(
  card.textContent,
  /Agent update—implementing concise hover cards for foo_bar_baz and _literal_/,
);
assert.ok(card.querySelector(".bb-thread-hover-card__inline-strong"));
assert.equal(card.querySelector(".bb-thread-hover-card__inline-emphasis"), null);
assert.match(card.textContent, /5\.6-Sol/);
assert.match(card.textContent, /Extra High/);
assert.doesNotMatch(card.textContent, /gpt-5\.6-sol/);
assert.match(card.textContent, /Full access/);
assert.doesNotMatch(card.textContent, /Context window|82%/);
assert.match(card.textContent, /acme\/bb/);
assert.match(card.textContent, /#42Checks passing/);
assert.doesNotMatch(card.textContent, /Latest request/i);
assert.ok(card.querySelector('[data-icon="Loading03Icon"]'));
assert.ok(
  card
    .querySelector(".bb-thread-hover-card__times")
    ?.querySelector('[data-icon="Loading03Icon"]'),
);
assert.equal(card.querySelector(".bb-thread-hover-card__status-icon"), null);
assert.ok(card.querySelector('[data-icon="OpenAiIcon"]'));
assert.ok(
  card
    .querySelector(".bb-thread-hover-card__header")
    ?.querySelector('[data-icon="OpenAiIcon"]'),
);
assert.ok(card.querySelector('[data-icon="Folder01Icon"]'));
assert.ok(card.querySelector('[data-icon="LaptopIcon"]'));
assert.doesNotMatch(card.textContent, /feature\/hover-cards/);
assert.ok(card.querySelector('[data-icon="LinkSquare01Icon"]'));
assert.equal(
  card.querySelector(".bb-thread-hover-card__provider")?.parentElement,
  card.querySelector(".bb-thread-hover-card__header"),
);
assert.equal(
  card.querySelector(".bb-thread-hover-card__reasoning")?.textContent,
  "Extra High",
);
assert.equal(
  card.querySelector(".bb-thread-hover-card__provider")?.title,
  "Codex: 5.6-Sol · Extra High reasoning",
);
assert.equal(
  card.querySelector(".bb-thread-hover-card__provider-model")?.parentElement,
  card.querySelector(".bb-thread-hover-card__provider-identity"),
);
assert.equal(
  card.querySelector(".bb-thread-hover-card__reasoning")?.parentElement,
  card.querySelector(".bb-thread-hover-card__provider-identity"),
);
assert.equal(
  card.querySelector(".bb-thread-hover-card__provider-model")?.nextElementSibling,
  card.querySelector(".bb-thread-hover-card__reasoning"),
);
assert.deepEqual(
  Array.from(card.children).map((child) => child.className),
  [
    "bb-thread-hover-card__header",
    "bb-thread-hover-card__summary",
    "bb-thread-hover-card__context",
  ],
);
assert.equal(
  card.querySelector(".bb-thread-hover-card__summary")?.dataset.working,
  "true",
);

const pullRequestLink = card.querySelector(".bb-thread-hover-card__pr-link");
assert.ok(pullRequestLink);
assert.equal(
  pullRequestLink.firstElementChild?.getAttribute("data-icon"),
  "LinkSquare01Icon",
);
assert.equal(
  card.querySelector(".bb-thread-hover-card__pr")?.parentElement,
  card.querySelector(".bb-thread-hover-card__context"),
);
assert.equal(
  card.querySelector(".bb-thread-hover-card__project")?.parentElement,
  card.querySelector(".bb-thread-hover-card__context"),
);
assert.equal(
  card.querySelector(".bb-thread-hover-card__host")?.parentElement,
  card.querySelector(".bb-thread-hover-card__context"),
);
assert.deepEqual(
  Array.from(
    card.querySelector(".bb-thread-hover-card__context")?.children ?? [],
  ).map((child) => child.className),
  [
    "bb-thread-hover-card__project",
    "bb-thread-hover-card__host",
    "bb-thread-hover-card__pr",
  ],
);
assert.equal(
  card.querySelector(".bb-thread-hover-card__access")?.dataset.permissionMode,
  "full",
);
assert.ok(
  card
    .querySelector(".bb-thread-hover-card__access")
    ?.querySelector('[data-icon="SquareUnlock02Icon"]'),
);
assert.equal(
  card.querySelector(".bb-thread-hover-card__access")?.getAttribute("aria-label"),
  "Permission: Full access",
);
assert.equal(
  card.querySelector(".bb-thread-hover-card__access")?.dataset.location,
  "header",
);
assert.equal(
  card.querySelector(".bb-thread-hover-card__access")?.parentElement,
  card.querySelector(".bb-thread-hover-card__provider-identity"),
);
assert.equal(
  card.querySelector(".bb-thread-hover-card__reasoning")?.nextElementSibling,
  card.querySelector(".bb-thread-hover-card__access"),
);
assert.equal(
  card
    .querySelector(".bb-thread-hover-card__host")
    ?.firstElementChild?.getAttribute("data-icon"),
  "LaptopIcon",
);
assert.equal(
  card.querySelector(".bb-thread-hover-card__project-name")?.title,
  "acme/bb",
);
assert.equal(
  card.querySelector(".bb-thread-hover-card__host-name")?.title,
  "Brsbl Mac",
);
assert.equal(
  card.querySelector(".bb-thread-hover-card__pr .bb-thread-hover-card__meta-label"),
  null,
);
assert.equal(pullRequestLink.href, "https://github.com/acme/bb/pull/42");
assert.equal(pullRequestLink.target, "_blank");
assert.equal(
  card.querySelector(".bb-thread-hover-card__pr-status")?.dataset.tone,
  "success",
);
assert.equal(
  card.querySelector(".bb-thread-hover-card__pr-status")?.dataset.state,
  "open",
);

const initialTimingRecords = globalThis.__bbThreadHoverCardTimings;
assert.ok(initialTimingRecords);
for (const operation of [
  "firstContent",
  "open",
  "summary",
  "timing",
  "pullRequest",
]) {
  assert.ok(
    initialTimingRecords.some((record) => record.operation === operation),
    `records ${operation} timing`,
  );
}
const initialOpenTiming = initialTimingRecords.find(
  (record) => record.operation === "open",
);
assert.equal(initialOpenTiming?.cache, "miss");
assert.equal(initialOpenTiming?.outcome, "ok");
assert.ok((initialOpenTiming?.durationMs ?? -1) >= 0);
const summaryTiming = initialTimingRecords.find(
  (record) => record.operation === "summary" && record.server,
);
assert.deepEqual(
  summaryTiming?.server?.stages.map((stage) => stage.name),
  ["thread", "project"],
  "retains per-source server timings in the client diagnostic buffer",
);

trigger.focus();
const focusedPointerOut = new window.Event("pointerout", { bubbles: true });
Object.defineProperties(focusedPointerOut, {
  pointerType: { value: "mouse" },
  relatedTarget: { value: window.document.body },
});
trigger.dispatchEvent(focusedPointerOut);
await new Promise((resolve) => setTimeout(resolve, 140));
assert.equal(card.hidden, false);

trigger.dispatchEvent(
  new window.KeyboardEvent("keydown", { bubbles: true, key: "Tab" }),
);
assert.equal(window.document.activeElement, pullRequestLink);

card.dispatchEvent(new window.Event("pointerleave"));
await new Promise((resolve) => setTimeout(resolve, 140));
assert.equal(card.hidden, false);
assert.equal(window.document.activeElement, pullRequestLink);

pullRequestLink.dispatchEvent(
  new window.KeyboardEvent("keydown", {
    bubbles: true,
    key: "Tab",
    shiftKey: true,
  }),
);
assert.equal(window.document.activeElement, trigger);

trigger.dispatchEvent(
  new window.KeyboardEvent("keydown", { bubbles: true, key: "Tab" }),
);
assert.equal(window.document.activeElement, pullRequestLink);
pullRequestLink.dispatchEvent(
  new window.KeyboardEvent("keydown", { bubbles: true, key: "Tab" }),
);
assert.equal(card.hidden, true);
assert.equal(window.document.activeElement, threadRowSuccessor);

trigger.focus();
await new Promise((resolve) => setTimeout(resolve, 20));
let rerenderedPullRequestLink = card.querySelector(
  ".bb-thread-hover-card__pr-link",
);
assert.ok(rerenderedPullRequestLink);
trigger.dispatchEvent(
  new window.KeyboardEvent("keydown", { bubbles: true, key: "Tab" }),
);
const shiftTabReplacement = trigger.cloneNode(true);
shiftTabReplacement.removeAttribute("aria-describedby");
trigger.replaceWith(shiftTabReplacement);
trigger = shiftTabReplacement;
rerenderedPullRequestLink.dispatchEvent(
  new window.KeyboardEvent("keydown", {
    bubbles: true,
    key: "Tab",
    shiftKey: true,
  }),
);
assert.equal(
  window.document.activeElement,
  trigger,
  "Shift+Tab resolves the current thread trigger after a row rerender",
);

trigger.dispatchEvent(
  new window.KeyboardEvent("keydown", { bubbles: true, key: "Tab" }),
);
const escapeReplacement = trigger.cloneNode(true);
escapeReplacement.removeAttribute("aria-describedby");
trigger.replaceWith(escapeReplacement);
trigger = escapeReplacement;
rerenderedPullRequestLink.dispatchEvent(
  new window.KeyboardEvent("keydown", { bubbles: true, key: "Escape" }),
);
assert.equal(card.hidden, true);
assert.equal(
  window.document.activeElement,
  trigger,
  "Escape restores focus to the replacement thread trigger",
);

threadRowSuccessor.focus();
trigger.focus();
await new Promise((resolve) => setTimeout(resolve, 20));
rerenderedPullRequestLink = card.querySelector(
  ".bb-thread-hover-card__pr-link",
);
assert.ok(rerenderedPullRequestLink);
trigger.dispatchEvent(
  new window.KeyboardEvent("keydown", { bubbles: true, key: "Tab" }),
);
assert.equal(window.document.activeElement, rerenderedPullRequestLink);
const triggerRow = trigger.parentElement;
assert.ok(triggerRow);
trigger.remove();
rerenderedPullRequestLink.dispatchEvent(
  new window.KeyboardEvent("keydown", { bubbles: true, key: "Tab" }),
);
assert.equal(card.hidden, true);
assert.equal(
  window.document.activeElement,
  threadRowSuccessor,
  "forward Tab uses the saved native successor when the row is removed",
);
trigger = window.document.createElement("a");
trigger.dataset.sidebarThreadId = "thr_1";
trigger.href = "/threads/thr_1";
trigger.textContent = "Thread";
triggerRow.append(trigger);

trigger.focus();
await new Promise((resolve) => setTimeout(resolve, 20));
const reopenedPullRequestLink = card.querySelector(
  ".bb-thread-hover-card__pr-link",
);
assert.ok(reopenedPullRequestLink);
trigger.dispatchEvent(
  new window.KeyboardEvent("keydown", { bubbles: true, key: "Tab" }),
);
assert.equal(window.document.activeElement, reopenedPullRequestLink);
reopenedPullRequestLink.dispatchEvent(
  new window.KeyboardEvent("keydown", { bubbles: true, key: "Escape" }),
);
assert.equal(card.hidden, true);
assert.equal(trigger.hasAttribute("aria-describedby"), false);
assert.equal(window.document.activeElement, trigger);
await new Promise((resolve) => setTimeout(resolve, 20));
assert.equal(card.hidden, true);

testNow += 11_000;
delayNextRefreshFor = "thr_1";
trigger.blur();
trigger.focus();
await new Promise((resolve) => setTimeout(resolve, 20));

assert.equal(card.hidden, false);
const stalePullRequestLink = card.querySelector(
  ".bb-thread-hover-card__pr-link",
);
assert.ok(stalePullRequestLink);
trigger.dispatchEvent(
  new window.KeyboardEvent("keydown", { bubbles: true, key: "Tab" }),
);
assert.equal(window.document.activeElement, stalePullRequestLink);
assert.ok(delayedRefresh);
delayedRefresh();
await new Promise((resolve) => setTimeout(resolve, 20));

const refreshedPullRequestLink = card.querySelector(
  ".bb-thread-hover-card__pr-link",
);
assert.ok(refreshedPullRequestLink);
assert.notEqual(refreshedPullRequestLink, stalePullRequestLink);
assert.equal(window.document.activeElement, refreshedPullRequestLink);
delayedRefresh = null;
refreshedPullRequestLink.dispatchEvent(
  new window.KeyboardEvent("keydown", { bubbles: true, key: "Escape" }),
);
assert.equal(card.hidden, true);

trigger.blur();
threadRowSuccessor.focus();
trigger.dataset.sidebarThreadId = "thr_2";
const quickPointerOver = new window.Event("pointerover", { bubbles: true });
Object.defineProperties(quickPointerOver, {
  pointerType: { value: "mouse" },
  relatedTarget: { value: null },
});
trigger.dispatchEvent(quickPointerOver);
await new Promise((resolve) => setTimeout(resolve, 30));

const quickPointerOut = new window.Event("pointerout", { bubbles: true });
Object.defineProperties(quickPointerOut, {
  pointerType: { value: "mouse" },
  relatedTarget: { value: window.document.body },
});
trigger.dispatchEvent(quickPointerOut);
await new Promise((resolve) => setTimeout(resolve, 280));

assert.equal(card.hidden, true);
assert.deepEqual(
  requestBodies,
  [{ threadId: "thr_1" }, { threadId: "thr_1" }],
  "skips the summary request when the pointer passes over a row",
);

trigger.blur();
trigger.dataset.sidebarThreadId = "thr_local";
trigger.focus();
await new Promise((resolve) => setTimeout(resolve, 20));

assert.equal(card.hidden, false);
assert.match(card.textContent, /~\/\.bb\/…\/env_pmgnprh2j6/);
assert.equal(
  card.querySelector(".bb-thread-hover-card__runtime [data-time-value]")
    ?.textContent,
  "2m",
);
assert.equal(
  card.querySelector(".bb-thread-hover-card__runtime")?.title,
  "Total agent time 2m",
);
assert.equal(
  card.querySelector(".bb-thread-hover-card__runtime .bb-thread-hover-card__sr-only")
    ?.textContent,
  "Total agent time ",
);
assert.equal(
  card.querySelector(".bb-thread-hover-card__runtime")?.parentElement,
  card.querySelector(".bb-thread-hover-card__times"),
);
assert.equal(
  card.querySelector(".bb-thread-hover-card__times")?.parentElement,
  card.querySelector(".bb-thread-hover-card__header"),
);
assert.equal(
  card
    .querySelector(".bb-thread-hover-card__runtime")
    ?.querySelector('[data-icon="CheckmarkCircle02Icon"]')
    ?.getAttribute("data-tone"),
  "success",
);
assert.equal(
  card
    .querySelector(".bb-thread-hover-card__runtime")
    ?.querySelector('[data-icon="CheckmarkCircle02Icon"]')
    ?.hasAttribute("data-animated"),
  false,
);
assert.equal(
  card
    .querySelector(".bb-thread-hover-card__runtime")
    ?.querySelector('[data-icon="AlarmClockIcon"]'),
  null,
);
assert.deepEqual(
  Array.from(
    card.querySelector(".bb-thread-hover-card__context")?.children ?? [],
  ).map((child) => child.textContent),
  ["Personal", "Local workspace: ~/.bb/…/env_pmgnprh2j6"],
  "a local folder shares the project's line",
);
assert.equal(
  card.querySelector(".bb-thread-hover-card__host-name")?.title,
  "/Users/alex/.bb/personal-workspaces/env_pmgnprh2j6",
);
assert.deepEqual(
  Array.from(card.children).map((child) => child.className),
  [
    "bb-thread-hover-card__header",
    "bb-thread-hover-card__summary",
    "bb-thread-hover-card__context",
  ],
);
assert.match(
  card.textContent,
  /Done—hover cards are ready for foo_bar_baz, _literal_, and tests with Cmd\+R\./,
);
assert.doesNotMatch(card.textContent, /Agent update—implementing/);
assert.doesNotMatch(card.textContent, /##|\|\s*Work\s*\||---|Canary/);
assert.doesNotMatch(card.textContent, /No Git repository/);
assert.equal(
  card.querySelector(".bb-thread-hover-card__summary")?.dataset.working,
  undefined,
);
assert.ok(card.querySelector(".bb-thread-hover-card__inline-strong"));
assert.ok(card.querySelector(".bb-thread-hover-card__inline-emphasis"));
assert.ok(card.querySelector(".bb-thread-hover-card__inline-code"));
assert.ok(card.querySelector('[data-icon="LaptopIcon"]'));
assert.ok(card.querySelector('[data-icon="CheckmarkCircle02Icon"]'));
assert.equal(
  card.querySelector(".bb-thread-hover-card__access")?.textContent,
  "Auto",
);
assert.equal(
  card
    .querySelector(".bb-thread-hover-card__access")
    ?.querySelector("[data-icon]")
    ?.getAttribute("data-icon"),
  "SecurityCheckIcon",
);
assert.equal(
  card.querySelector(".bb-thread-hover-card__access")?.parentElement,
  card.querySelector(".bb-thread-hover-card__provider-identity"),
);
assert.equal(card.querySelector(".bb-thread-hover-card__status-icon"), null);
assert.deepEqual(requestBodies, [
  { threadId: "thr_1" },
  { threadId: "thr_1" },
  { threadId: "thr_local" },
]);

for (const [name, expected] of [
  ["Contours", ["Contours"]],
  ["Repository unavailable", ["Local workspace: Local"]],
]) {
  localRepository = { name, path: null };
  trigger.blur();
  await new Promise((resolve) => setTimeout(resolve, 140));
  trigger.dataset.sidebarThreadId = `thr_local_${name}`;
  trigger.focus();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(
    Array.from(
      card.querySelector(".bb-thread-hover-card__context")?.children ?? [],
    ).map((child) => child.textContent),
    expected,
    "a thread without a folder names its project once",
  );
}
assert.deepEqual(requestBodies.splice(3), [
  { threadId: "thr_local_Contours" },
  { threadId: "thr_local_Repository unavailable" },
]);

trigger.blur();
await new Promise((resolve) => setTimeout(resolve, 140));
trigger.dataset.sidebarThreadId = "thr_no_pr";
trigger.focus();
await new Promise((resolve) => setTimeout(resolve, 20));

assert.equal(card.hidden, false);
assert.match(card.textContent, /acme\/bb/);
assert.ok(
  card
    .querySelector(".bb-thread-hover-card__times")
    ?.querySelector('[data-icon="Loading03Icon"]'),
);
assert.equal(card.querySelector(".bb-thread-hover-card__runtime"), null);
assert.doesNotMatch(card.textContent, /No PR/);
assert.equal(card.querySelector(".bb-thread-hover-card__summary"), null);
assert.equal(card.querySelector(".bb-thread-hover-card__pr"), null);
assert.deepEqual(
  Array.from(card.children).map((child) => child.className),
  [
    "bb-thread-hover-card__header",
    "bb-thread-hover-card__context",
  ],
);
assert.deepEqual(requestBodies, [
  { threadId: "thr_1" },
  { threadId: "thr_1" },
  { threadId: "thr_local" },
  { threadId: "thr_no_pr" },
]);

trigger.blur();
await new Promise((resolve) => setTimeout(resolve, 140));
trigger.dataset.sidebarThreadId = "thr_pr_unavailable";
trigger.focus();
await new Promise((resolve) => setTimeout(resolve, 20));

assert.equal(card.hidden, false);
assert.equal(card.querySelector(".bb-thread-hover-card__pr"), null);
assert.doesNotMatch(card.textContent, /PR unavailable/);
assert.deepEqual(requestBodies, [
  { threadId: "thr_1" },
  { threadId: "thr_1" },
  { threadId: "thr_local" },
  { threadId: "thr_no_pr" },
  { threadId: "thr_pr_unavailable" },
]);

trigger.blur();
await new Promise((resolve) => setTimeout(resolve, 140));
trigger.dataset.sidebarThreadId = "thr_draft_pr";
trigger.focus();
await new Promise((resolve) => setTimeout(resolve, 20));

assert.equal(card.hidden, false);
assert.match(card.textContent, /#42Draft/);
assert.equal(
  card.querySelector(".bb-thread-hover-card__pr-status")?.dataset.tone,
  "muted",
);
assert.equal(
  card.querySelector(".bb-thread-hover-card__pr-status")?.dataset.state,
  "draft",
);
assert.equal(
  card.querySelector(".bb-thread-hover-card__access")?.textContent,
  "Accept edits",
);
assert.ok(
  card
    .querySelector(".bb-thread-hover-card__access")
    ?.querySelector('[data-icon="FolderEditIcon"]'),
);
assert.deepEqual(requestBodies, [
  { threadId: "thr_1" },
  { threadId: "thr_1" },
  { threadId: "thr_local" },
  { threadId: "thr_no_pr" },
  { threadId: "thr_pr_unavailable" },
  { threadId: "thr_draft_pr" },
]);

contentScriptController.abort();
disposeContentScript?.();

assert.equal(card.isConnected, false);
assert.equal(window.document.getElementById("bb-thread-hover-card-styles"), null);

const replacementContentScriptController = new AbortController();
disposeContentScript = await contentScriptRegistration.mount({
  generation: 2,
  pluginId: "thread-hover-cards",
  signal: replacementContentScriptController.signal,
});

assert.ok(window.document.getElementById("bb-thread-hover-card-styles"));

trigger.blur();
trigger.dataset.sidebarThreadId = "thr_reload";
const reloadPointerOver = new window.Event("pointerover", { bubbles: true });
Object.defineProperties(reloadPointerOver, {
  pointerType: { value: "mouse" },
  relatedTarget: { value: null },
});
trigger.dispatchEvent(reloadPointerOver);
await new Promise((resolve) => setTimeout(resolve, 170));

const reloadedCard = window.document.getElementById("bb-thread-hover-card");
assert.ok(reloadedCard);
assert.equal(reloadedCard.hidden, false);
assert.deepEqual(requestBodies, [
  { threadId: "thr_1" },
  { threadId: "thr_1" },
  { threadId: "thr_local" },
  { threadId: "thr_no_pr" },
  { threadId: "thr_pr_unavailable" },
  { threadId: "thr_draft_pr" },
  { threadId: "thr_reload" },
]);
trigger.focus();
const reloadedPullRequestLink = reloadedCard.querySelector(
  ".bb-thread-hover-card__pr-link",
);
assert.ok(reloadedPullRequestLink);
trigger.dispatchEvent(
  new window.KeyboardEvent("keydown", { bubbles: true, key: "Tab" }),
);
assert.equal(window.document.activeElement, reloadedPullRequestLink);

reloadedPullRequestLink.blur();
await new Promise((resolve) => setTimeout(resolve, 140));
trigger.dataset.sidebarThreadId = "thr_done_without_completion";
trigger.focus();
await new Promise((resolve) => setTimeout(resolve, 80));

assert.equal(
  reloadedCard.querySelector(".bb-thread-hover-card__runtime [data-time-value]")
    ?.textContent,
  "1m",
);
assert.equal(
  reloadedCard.querySelector(".bb-thread-hover-card__runtime")?.title,
  "Total agent time 1m",
);
assert.ok(
  reloadedCard
    .querySelector(".bb-thread-hover-card__runtime")
    ?.querySelector('[data-icon="CheckmarkCircle02Icon"]'),
);
assert.deepEqual(requestBodies.at(-1), {
  threadId: "thr_done_without_completion",
});

trigger.blur();
await new Promise((resolve) => setTimeout(resolve, 140));
trigger.dataset.sidebarThreadId = "thr_state_race";
trigger.focus();
await new Promise((resolve) => setTimeout(resolve, 80));

assert.equal(
  reloadedCard.querySelector(".bb-thread-hover-card__runtime")?.title,
  "Total agent time 1m",
);
assert.ok(
  reloadedCard
    .querySelector(".bb-thread-hover-card__runtime")
    ?.querySelector('[data-icon="CheckmarkCircle02Icon"]'),
);
assert.equal(
  reloadedCard.querySelector(".bb-thread-hover-card__summary")?.dataset.working,
  undefined,
  "timing hydration updates status with its timestamps",
);
assert.equal(
  timingRequestBodies.filter(({ threadId }) => threadId === "thr_state_race")
    .length,
  1,
  "applies a newer status mismatch without retrying timing indefinitely",
);

async function closeAndOpenThread(threadId, settleMs = 20) {
  trigger.blur();
  threadRowSuccessor.focus();
  await new Promise((resolve) => setTimeout(resolve, 140));
  trigger.dataset.sidebarThreadId = threadId;
  trigger.focus();
  await new Promise((resolve) => setTimeout(resolve, settleMs));
}

delayNextSummaryFor.add("thr_first_content");
const firstContentRecordCount =
  globalThis.__bbThreadHoverCardTimings?.filter(
    ({ operation, threadId }) =>
      operation === "firstContent" && threadId === "thr_first_content",
  ).length ?? 0;
await closeAndOpenThread("thr_first_content", 0);
assert.match(reloadedCard.textContent, /Loading thread summary/);
assert.equal(
  globalThis.__bbThreadHoverCardTimings?.filter(
    ({ operation, threadId }) =>
      operation === "firstContent" && threadId === "thr_first_content",
  ).length ?? 0,
  firstContentRecordCount,
  "does not complete first-content timing while cold data is pending",
);
await new Promise((resolve) => setTimeout(resolve, 25));
testMonotonicNow += 25;
delayedSummaryResponses.get("thr_first_content")?.();
await new Promise((resolve) => setTimeout(resolve, 20));
const coldFirstContent = globalThis.__bbThreadHoverCardTimings
  ?.filter(
    ({ operation, threadId }) =>
      operation === "firstContent" && threadId === "thr_first_content",
  )
  .at(-1);
assert.equal(coldFirstContent?.cache, "miss");
assert.equal(coldFirstContent?.outcome, "ok");
assert.ok(
  (coldFirstContent?.durationMs ?? 0) >= 20,
  "measures hover-to-content latency across the delayed cold request",
);
await closeAndOpenThread("thr_first_content", 0);
const cachedFirstContent = globalThis.__bbThreadHoverCardTimings
  ?.filter(
    ({ operation, threadId }) =>
      operation === "firstContent" && threadId === "thr_first_content",
  )
  .at(-1);
assert.equal(cachedFirstContent?.cache, "fresh");
assert.ok((cachedFirstContent?.durationMs ?? 100) < 10);

const fanoutTriggers = [];
for (const threadId of ["thr_fanout_a", "thr_fanout_b", "thr_fanout_c"]) {
  const row = window.document.createElement("div");
  row.className = "group/thread-row";
  const fanoutTrigger = window.document.createElement("a");
  fanoutTrigger.dataset.sidebarThreadId = threadId;
  fanoutTrigger.href = `/threads/${threadId}`;
  fanoutTrigger.textContent = threadId;
  row.append(fanoutTrigger);
  window.document.body.insertBefore(row, threadRowSuccessor);
  fanoutTriggers.push(fanoutTrigger);
  delayNextSummaryFor.add(threadId);
}
trigger.blur();
threadRowSuccessor.focus();
await new Promise((resolve) => setTimeout(resolve, 140));
activeDelayedSummaryRequests = 0;
maxActiveDelayedSummaryRequests = 0;
for (let index = 0; index < fanoutTriggers.length; index += 1) {
  const pointerOver = new window.Event("pointerover", { bubbles: true });
  Object.defineProperties(pointerOver, {
    pointerType: { value: "mouse" },
    relatedTarget: { value: fanoutTriggers[index - 1] ?? null },
  });
  fanoutTriggers[index].dispatchEvent(pointerOver);
  await new Promise((resolve) => setTimeout(resolve, 160));
}
assert.deepEqual(
  abortedSummaryThreadIds.slice(-2),
  ["thr_fanout_a", "thr_fanout_b"],
  "aborts superseded cold summary requests",
);
assert.equal(maxActiveDelayedSummaryRequests, 1);
assert.equal(activeDelayedSummaryRequests, 1);
const fanoutMetadata = summaryRequestMetadata.filter(({ threadId }) =>
  threadId.startsWith("thr_fanout_"),
);
assert.equal(fanoutMetadata.length, 3);
assert.equal(new Set(fanoutMetadata.map(({ clientId }) => clientId)).size, 1);
assert.deepEqual(
  fanoutMetadata.map(({ generation }) => generation),
  [...fanoutMetadata.map(({ generation }) => generation)].sort(
    (left, right) => left - right,
  ),
  "sends monotonic generations so the server can discard queued requests",
);
delayedSummaryResponses.get("thr_fanout_c")?.();
await new Promise((resolve) => setTimeout(resolve, 20));
assert.match(reloadedCard.textContent, /Agent update for thr_fanout_c/);
assert.equal(activeDelayedSummaryRequests, 0);

await closeAndOpenThread("thr_summary_before_timing", 20);
const summaryFirstTimingCount = timingRequestBodies.filter(
  ({ threadId }) => threadId === "thr_summary_before_timing",
).length;
const summaryFirstRuntime = reloadedCard.querySelector(
  ".bb-thread-hover-card__runtime",
);
assert.ok(summaryFirstRuntime);
testNow += 2_100;
delayNextTimingFor.add("thr_summary_before_timing");
await closeAndOpenThread("thr_summary_before_timing", 10);
assert.ok(delayedTimingResponses.has("thr_summary_before_timing"));
assert.equal(
  reloadedCard.dataset.bbHoverCardRenderState,
  "summary",
  "does not advertise screenshot readiness while timing is still pending",
);
assert.equal(reloadedCard.getAttribute("aria-busy"), "true");
assert.ok(
  reloadedCard.querySelector(".bb-thread-hover-card__runtime"),
  "keeps hydrated runtime while summary resolves before timing",
);
delayedTimingResponses.get("thr_summary_before_timing")?.();
await new Promise((resolve) => setTimeout(resolve, 20));
assert.equal(reloadedCard.dataset.bbHoverCardRenderState, "complete");
assert.equal(reloadedCard.hasAttribute("aria-busy"), false);
assert.ok(reloadedCard.querySelector(".bb-thread-hover-card__runtime"));
assert.equal(
  timingRequestBodies.filter(
    ({ threadId }) => threadId === "thr_summary_before_timing",
  ).length,
  summaryFirstTimingCount + 1,
  "issues one timing request when summary resolves first",
);

await closeAndOpenThread("thr_timing_before_summary", 20);
const timingFirstRequestCount = timingRequestBodies.filter(
  ({ threadId }) => threadId === "thr_timing_before_summary",
).length;
testNow += 1_100;
delayNextTimingFor.add("thr_timing_before_summary");
await closeAndOpenThread("thr_timing_before_summary", 10);
assert.ok(delayedTimingResponses.has("thr_timing_before_summary"));
trigger.blur();
threadRowSuccessor.focus();
await new Promise((resolve) => setTimeout(resolve, 140));
testNow += 1_100;
delayNextSummaryFor.add("thr_timing_before_summary");
trigger.focus();
await new Promise((resolve) => setTimeout(resolve, 0));
assert.ok(delayedSummaryResponses.has("thr_timing_before_summary"));
delayedTimingResponses.get("thr_timing_before_summary")?.();
await new Promise((resolve) => setTimeout(resolve, 0));
assert.ok(
  reloadedCard.querySelector(".bb-thread-hover-card__runtime"),
  "renders newer timing before the delayed summary settles",
);
delayedSummaryResponses.get("thr_timing_before_summary")?.();
await new Promise((resolve) => setTimeout(resolve, 20));
assert.ok(
  reloadedCard.querySelector(".bb-thread-hover-card__runtime"),
  "does not erase newer timing when the summary arrives later",
);
assert.equal(
  timingRequestBodies.filter(
    ({ threadId }) => threadId === "thr_timing_before_summary",
  ).length,
  timingFirstRequestCount + 2,
  "retries an older timing snapshot once after the newer summary settles",
);

idleRestartIsActive = false;
await closeAndOpenThread("thr_idle_restart", 20);
assert.match(reloadedCard.textContent, /Finished agent update/);
const idleRestartSummaryCount = requestBodies.filter(
  ({ threadId }) => threadId === "thr_idle_restart",
).length;
idleRestartIsActive = true;
testNow += 5_100;
delayNextSummaryFor.add("thr_idle_restart");
await closeAndOpenThread("thr_idle_restart", 0);
assert.match(
  reloadedCard.textContent,
  /Finished agent update/,
  "paints the stale idle card synchronously",
);
assert.ok(delayedSummaryResponses.has("thr_idle_restart"));
assert.equal(
  requestBodies.filter(({ threadId }) => threadId === "thr_idle_restart")
    .length,
  idleRestartSummaryCount + 1,
  "starts one soft-TTL revalidation",
);
delayedSummaryResponses.get("thr_idle_restart")?.();
await new Promise((resolve) => setTimeout(resolve, 20));
assert.match(reloadedCard.textContent, /Restarted agent update/);
assert.equal(
  reloadedCard.querySelector(".bb-thread-hover-card__summary")?.dataset.working,
  "true",
);

branchTestBranch = "branch-a";
delayNextPullRequestFor.add("thr_branch_identity");
await closeAndOpenThread("thr_branch_identity", 20);
assert.match(reloadedCard.textContent, /Brsbl Mac/);
assert.doesNotMatch(reloadedCard.textContent, /branch-a/);
assert.ok(delayedPullRequestResponses.has("thr_branch_identity"));
branchTestBranch = "branch-b";
testNow += 2_100;
await closeAndOpenThread("thr_branch_identity", 20);
assert.match(reloadedCard.textContent, /Brsbl Mac/);
assert.doesNotMatch(reloadedCard.textContent, /branch-b/);
assert.match(reloadedCard.textContent, /#42/);
assert.doesNotMatch(reloadedCard.textContent, /#41/);
delayedPullRequestResponses.get("thr_branch_identity")?.();
await new Promise((resolve) => setTimeout(resolve, 20));
assert.match(reloadedCard.textContent, /Brsbl Mac/);
assert.doesNotMatch(reloadedCard.textContent, /branch-b/);
assert.match(reloadedCard.textContent, /#42/);
assert.doesNotMatch(
  reloadedCard.textContent,
  /#41/,
  "ignores a late PR response for the previous branch",
);

delayNextPullRequestFor.add("thr_slow_pr");
await closeAndOpenThread("thr_slow_pr", 20);
assert.ok(delayedPullRequestResponses.has("thr_slow_pr"));
assert.equal(
  reloadedCard.dataset.bbHoverCardRenderState,
  "summary",
  "does not advertise screenshot readiness while PR content is still pending",
);
delayedPullRequestResponses.get("thr_slow_pr")?.();
await new Promise((resolve) => setTimeout(resolve, 20));
assert.equal(reloadedCard.dataset.bbHoverCardRenderState, "complete");

for (const expected of [
  {
    threadId: "thr_blocked_pr",
    signal: "Blocked",
    state: "open",
    tone: "danger",
  },
  {
    threadId: "thr_failing_pr",
    signal: "Checks failing",
    state: "open",
    tone: "danger",
  },
  {
    threadId: "thr_ready_pr",
    signal: "Ready to merge",
    state: "open",
    tone: "success",
  },
  {
    threadId: "thr_pending_pr",
    signal: "Checks pending",
    state: "open",
    tone: "muted",
  },
  {
    threadId: "thr_merged_pr",
    signal: "Merged",
    state: "merged",
    tone: "merged",
  },
  {
    threadId: "thr_closed_pr",
    signal: "Closed",
    state: "closed",
    tone: "danger",
  },
]) {
  trigger.blur();
  await new Promise((resolve) => setTimeout(resolve, 140));
  trigger.dataset.sidebarThreadId = expected.threadId;
  trigger.focus();
  await new Promise((resolve) => setTimeout(resolve, 80));

  const status = reloadedCard.querySelector(
    ".bb-thread-hover-card__pr-status",
  );
  assert.equal(status?.textContent, expected.signal);
  assert.equal(status?.dataset.state, expected.state);
  assert.equal(status?.dataset.tone, expected.tone);
}

const lruTriggers = [];
for (const threadId of [
  "thr_lru_old",
  "thr_lru_recent",
  ...Array.from({ length: 126 }, (_, index) => `thr_lru_fill_${index}`),
]) {
  const row = window.document.createElement("div");
  row.className = "group/thread-row";
  const lruTrigger = window.document.createElement("a");
  lruTrigger.dataset.sidebarThreadId = threadId;
  lruTrigger.href = `/threads/${threadId}`;
  lruTrigger.textContent = threadId;
  row.append(lruTrigger);
  window.document.body.insertBefore(row, threadRowSuccessor);
  lruTriggers.push(lruTrigger);
}

for (const lruTrigger of lruTriggers) {
  lruTrigger.focus();
  await new Promise((resolve) => setTimeout(resolve, 0));
}
await new Promise((resolve) => setTimeout(resolve, 20));

const oldRequestsBefore = requestBodies.filter(
  ({ threadId }) => threadId === "thr_lru_old",
).length;

threadRowSuccessor.focus();
lruTriggers[1].focus();
await new Promise((resolve) => setTimeout(resolve, 20));
const recentRequestsBefore = requestBodies.filter(
  ({ threadId }) => threadId === "thr_lru_recent",
).length;
threadRowSuccessor.focus();
lruTriggers[1].focus();
await new Promise((resolve) => setTimeout(resolve, 20));
assert.equal(
  requestBodies.filter(({ threadId }) => threadId === "thr_lru_recent").length,
  recentRequestsBefore,
);

const evictionRow = window.document.createElement("div");
evictionRow.className = "group/thread-row";
const evictionTrigger = window.document.createElement("a");
evictionTrigger.dataset.sidebarThreadId = "thr_lru_eviction";
evictionTrigger.href = "/threads/thr_lru_eviction";
evictionTrigger.textContent = "thr_lru_eviction";
evictionRow.append(evictionTrigger);
window.document.body.insertBefore(evictionRow, threadRowSuccessor);
evictionTrigger.focus();
await new Promise((resolve) => setTimeout(resolve, 20));

lruTriggers[1].focus();
await new Promise((resolve) => setTimeout(resolve, 20));
assert.equal(
  requestBodies.filter(({ threadId }) => threadId === "thr_lru_recent").length,
  recentRequestsBefore,
);

lruTriggers[0].focus();
await new Promise((resolve) => setTimeout(resolve, 20));
assert.equal(
  requestBodies.filter(({ threadId }) => threadId === "thr_lru_old").length,
  oldRequestsBefore + 1,
);

assert.ok(
  (globalThis.__bbThreadHoverCardTimings?.length ?? 0) <= 200,
  "bounds the client timing history",
);

// Section hover cards.
function sectionHeaderRow(label) {
  const row = window.document.createElement("div");
  row.dataset.sidebarStickyTier = "label";
  const titleGroup = window.document.createElement("span");
  const title = window.document.createElement("span");
  title.textContent = label;
  const toggle = window.document.createElement("button");
  toggle.setAttribute("aria-expanded", "true");
  toggle.setAttribute("aria-label", `Collapse ${label} section`);
  titleGroup.append(title, toggle);
  row.append(titleGroup);
  return { row, title, toggle };
}

function hoverOver(node) {
  node.dispatchEvent(
    new window.PointerEvent("pointerover", {
      bubbles: true,
      pointerType: "mouse",
    }),
  );
}

const sectionStyle = window.document.getElementById(
  "bb-section-hover-card-styles",
);
assert.ok(sectionStyle, "installs the section card stylesheet");
assert.match(
  sectionStyle.textContent,
  /\.bb-thread-hover-card\[data-bb-card="section"\]/,
);

const sectionGroup = window.document.createElement("div");
sectionGroup.dataset.sidebarStickyGroup = "";
const designHeader = sectionHeaderRow("Design");
sectionGroup.append(designHeader.row);
window.document.body.append(sectionGroup);
assert.equal(
  sectionGroup.querySelector("[data-sidebar-section-id], [data-sidebar-project-id]"),
  null,
  "models the 0.0.34 sidebar DOM without stable section or project ids",
);

hoverOver(designHeader.title);
await new Promise((resolve) => setTimeout(resolve, 100));
assert.ok(
  window.document.getElementById("bb-section-hover-card")?.hidden ?? true,
  "keeps an uncached section card closed while the pointer settles",
);
await new Promise((resolve) => setTimeout(resolve, 70));

const sectionCard = window.document.getElementById("bb-section-hover-card");
assert.ok(sectionCard, "opens a card from the section header row");
assert.equal(sectionCard.hidden, false);
assert.equal(sectionCard.dataset.bbHoverCardRenderState, "complete");
assert.equal(
  designHeader.toggle.getAttribute("aria-describedby"),
  "bb-section-hover-card",
  "describes the keyboard-focusable section toggle",
);
assert.equal(designHeader.row.hasAttribute("aria-describedby"), false);
assert.deepEqual(sectionRequestBodies.at(-1), {
  name: "Design",
  projectId: null,
  projectName: null,
});
// Band 1: the projects the section spans, two names then +N.
assert.deepEqual(
  [...sectionCard.querySelectorAll(".bb-section-hover-card__project")].map(
    (node) => node.textContent,
  ),
  ["bb", "moss"],
);
assert.equal(
  sectionCard.querySelector(".bb-section-hover-card__more").textContent,
  "+2",
);

// Band 2: questions and failures read as separate states.
assert.equal(
  sectionCard.querySelector(".bb-section-hover-card__chip--question")
    .textContent,
  "2 questions",
);
assert.equal(
  sectionCard.querySelector(".bb-section-hover-card__chip--failed").textContent,
  "1 failed",
);
assert.equal(
  sectionCard
    .querySelector(".bb-section-hover-card__chip--question [data-icon]")
    .getAttribute("data-icon"),
  "HelpCircleIcon",
  "a question uses bb's own pending glyph",
);
assert.equal(
  sectionCard
    .querySelector(".bb-section-hover-card__chip--question [data-icon]")
    .getAttribute("aria-hidden"),
  "true",
  "the decorative glyph does not repeat the adjacent count for assistive technology",
);

// Band 3: counts in fixed order.
assert.deepEqual(
  [...sectionCard.querySelectorAll(".bb-section-hover-card__count")].map(
    (node) => node.textContent,
  ),
  ["13 threads", "3 working", "4 unread"],
);

// Nothing the sidebar already gives away for free.
assert.equal(
  sectionCard.querySelector(".bb-section-hover-card__thread-title"),
  null,
  "no thread titles: expanding the section already lists them",
);

// Switching sections aborts the full summary request for the superseded row.
const delayedAHeader = sectionHeaderRow("Delayed A");
const delayedBHeader = sectionHeaderRow("Delayed B");
sectionGroup.append(delayedAHeader.row, delayedBHeader.row);
hoverOver(delayedBHeader.title);
await new Promise((resolve) => setTimeout(resolve, 170));
assert.match(sectionCard.textContent, /2 threads/);

delayNextSectionFor.add("Delayed A");
hoverOver(delayedAHeader.title);
await new Promise((resolve) => setTimeout(resolve, 160));
assert.equal(sectionCard.dataset.bbHoverCardRenderState, "loading");
assert.equal(sectionCard.getAttribute("aria-busy"), "true");
delayedSectionResponses.get("Delayed A")?.();
await new Promise((resolve) => setTimeout(resolve, 20));
assert.equal(sectionCard.dataset.bbHoverCardRenderState, "complete");
assert.equal(sectionCard.hasAttribute("aria-busy"), false);

hoverOver(delayedBHeader.title);
await new Promise((resolve) => setTimeout(resolve, 170));
testNow += 4_100;
delayNextSectionFor.add("Delayed A");
hoverOver(delayedAHeader.title);
await new Promise((resolve) => setTimeout(resolve, 160));
assert.ok(delayedSectionResponses.has("Delayed A"));
hoverOver(delayedBHeader.title);
await new Promise((resolve) => setTimeout(resolve, 170));
assert.ok(
  abortedSectionNames.includes("Delayed A"),
  "a cached section still aborts the superseded summary request",
);
assert.match(sectionCard.textContent, /2 threads/);

testNow += 4_100;
const requestsBeforeSectionSweep = sectionRequestBodies.length;
hoverOver(delayedAHeader.title);
hoverOver(delayedBHeader.title);
hoverOver(designHeader.title);
await new Promise((resolve) => setTimeout(resolve, 170));
assert.deepEqual(
  sectionRequestBodies.slice(requestsBeforeSectionSweep).map(({ name }) => name),
  ["Design"],
  "a pointer sweep across section headers fetches only where it settles",
);

// Pointer movement must not dismiss a card whose toggle still owns focus.
designHeader.toggle.focus();
await new Promise((resolve) => setTimeout(resolve, 20));
designHeader.toggle.dispatchEvent(
  new window.PointerEvent("pointerout", {
    bubbles: true,
    pointerType: "mouse",
    relatedTarget: window.document.body,
  }),
);
await new Promise((resolve) => setTimeout(resolve, 140));
assert.equal(sectionCard.hidden, false);
assert.equal(
  designHeader.toggle.getAttribute("aria-describedby"),
  "bb-section-hover-card",
  "keeps the focused toggle associated with its card after pointer leave",
);
threadRowSuccessor.focus();
await new Promise((resolve) => setTimeout(resolve, 140));
assert.equal(sectionCard.hidden, true);
assert.equal(designHeader.toggle.hasAttribute("aria-describedby"), false);

// The thread card and the section card are never open at the same time.
assert.equal(window.document.getElementById("bb-thread-hover-card").hidden, true);

// An empty section states the absence instead of rendering an empty shell.
const writingHeader = sectionHeaderRow("Writing");
sectionGroup.append(writingHeader.row);
hoverOver(writingHeader.title);
await new Promise((resolve) => setTimeout(resolve, 170));
assert.equal(
  sectionCard.querySelector(".bb-section-hover-card__empty").textContent,
  "No threads yet",
);
assert.equal(
  sectionCard.querySelector(".bb-section-hover-card__headline"),
  null,
  "no headline when nothing wants action — absent, not a reassurance line",
);

// A sidebar rerender rebinds the open card, and removing the replacement
// closes the portaled card instead of leaving a stale accessible relation.
const writingReplacement = sectionHeaderRow("Writing");
writingHeader.row.replaceWith(writingReplacement.row);
await new Promise((resolve) => setTimeout(resolve, 0));
assert.equal(writingHeader.toggle.hasAttribute("aria-describedby"), false);
assert.equal(
  writingReplacement.toggle.getAttribute("aria-describedby"),
  "bb-section-hover-card",
);
assert.equal(sectionCard.hidden, false);
writingReplacement.row.remove();
await new Promise((resolve) => setTimeout(resolve, 0));
assert.equal(sectionCard.hidden, true);
assert.equal(
  writingReplacement.toggle.hasAttribute("aria-describedby"),
  false,
);

// A section nested under a project reports only that project's threads.
const projectItem = window.document.createElement("div");
projectItem.dataset.sidebarStickyProjectItem = "";
projectItem.dataset.sidebarProjectId = "proj_1";
const projectGroup = window.document.createElement("div");
projectGroup.dataset.sidebarStickyGroup = "";
const projectHeader = sectionHeaderRow("bb");
const nestedGroup = window.document.createElement("div");
nestedGroup.dataset.sidebarStickyGroup = "";
nestedGroup.dataset.sidebarSectionId = "sec_design";
const nestedHeader = sectionHeaderRow("Design");
nestedGroup.append(nestedHeader.row);
projectGroup.append(projectHeader.row, nestedGroup);
projectItem.append(projectGroup);
window.document.body.append(projectItem);

hoverOver(nestedHeader.title);
await new Promise((resolve) => setTimeout(resolve, 170));
assert.deepEqual(sectionRequestBodies.at(-1), {
  name: "Design",
  projectId: "proj_1",
  projectName: "bb",
  sectionId: "sec_design",
});

// A project row reuses the section header markup but is not a section.
const requestsBeforeProjectHover = sectionRequestBodies.length;
hoverOver(projectHeader.title);
await new Promise((resolve) => setTimeout(resolve, 170));
assert.equal(
  sectionRequestBodies.length,
  requestsBeforeProjectHover,
  "never opens a card for a project row",
);

// Hovering a thread inside an expanded section leaves the section card alone.
const nestedThreadRow = window.document.createElement("div");
nestedThreadRow.className = "group/thread-row";
const nestedThread = window.document.createElement("a");
nestedThread.dataset.sidebarThreadId = "thr_1";
nestedThread.href = "/threads/thr_1";
nestedThread.textContent = "Nested thread";
nestedThreadRow.append(nestedThread);
nestedGroup.append(nestedThreadRow);
const requestsBeforeThreadHover = sectionRequestBodies.length;
hoverOver(nestedThread);
await new Promise((resolve) => setTimeout(resolve, 170));
assert.equal(
  sectionRequestBodies.length,
  requestsBeforeThreadHover,
  "hovering a thread row does not open its section's card",
);

// A populated section with nothing wanting action: no headline, counts dimmed.
const quietHeader = sectionHeaderRow("Quiet");
sectionGroup.append(quietHeader.row);
hoverOver(quietHeader.title);
await new Promise((resolve) => setTimeout(resolve, 170));
assert.equal(
  sectionCard.querySelector(".bb-section-hover-card__headline"),
  null,
  "the headline is absent, not an empty reassurance line",
);
assert.deepEqual(
  [...sectionCard.querySelectorAll(".bb-section-hover-card__count")].map(
    (node) => node.textContent,
  ),
  ["6 threads", "0 working", "0 unread"],
  "zero counts keep their positions",
);
assert.deepEqual(
  [...sectionCard.querySelectorAll(".bb-section-hover-card__count")].map(
    (node) => node.dataset.zero ?? null,
  ),
  [null, "true", "true"],
  "zero counts dim rather than disappear",
);

// A built-in group is not a stored section: the card closes and stops asking.
const pinnedHeader = sectionHeaderRow("Pinned");
sectionGroup.append(pinnedHeader.row);
hoverOver(pinnedHeader.title);
await new Promise((resolve) => setTimeout(resolve, 170));
assert.equal(
  sectionCard.hidden,
  true,
  "closes rather than showing an error for a built-in group",
);
const requestsAfterFirstPinnedHover = sectionRequestBodies.length;
hoverOver(pinnedHeader.title);
await new Promise((resolve) => setTimeout(resolve, 170));
assert.equal(
  sectionRequestBodies.length,
  requestsAfterFirstPinnedHover,
  "does not re-ask about a group already known not to be a section",
);
assert.equal(sectionCard.hidden, true);

delayNextSectionFor.add("Delayed A");
hoverOver(delayedAHeader.title);
await new Promise((resolve) => setTimeout(resolve, 160));
const delayedAAbortCount = abortedSectionNames.filter(
  (name) => name === "Delayed A",
).length;
hoverOver(pinnedHeader.title);
await new Promise((resolve) => setTimeout(resolve, 170));
assert.equal(
  abortedSectionNames.filter((name) => name === "Delayed A").length,
  delayedAAbortCount + 1,
  "a cached non-section verdict closes and aborts the previous section",
);
assert.equal(sectionCard.hidden, true);

// Moving from a section header onto a thread row swaps the cards.
hoverOver(designHeader.title);
await new Promise((resolve) => setTimeout(resolve, 170));
assert.equal(sectionCard.hidden, false);
hoverOver(nestedThread);
await new Promise((resolve) => setTimeout(resolve, 20));
assert.equal(
  sectionCard.hidden,
  true,
  "opening a thread card closes the section card",
);
assert.equal(
  window.document.getElementById("bb-thread-hover-card").hidden,
  false,
);

nestedThread.dispatchEvent(
  new window.PointerEvent("pointerout", {
    bubbles: true,
    pointerType: "mouse",
    relatedTarget: window.document.body,
  }),
);
await new Promise((resolve) => setTimeout(resolve, 140));
nestedThread.dataset.sidebarThreadId = "thr_claude";
hoverOver(nestedThread);
await new Promise((resolve) => setTimeout(resolve, 170));
assert.equal(
  window.document.querySelector(".bb-thread-hover-card__provider-model")
    ?.textContent,
  "Sonnet 5",
);
assert.equal(
  window.document.querySelector(".bb-thread-hover-card__reasoning")?.textContent,
  "Medium",
);
assert.equal(
  window.document.querySelector(".bb-thread-hover-card__access")?.textContent,
  "Auto",
);
assert.equal(
  window.document
    .querySelector(".bb-thread-hover-card__access")
    ?.querySelector("[data-icon]")
    ?.getAttribute("data-icon"),
  "SecurityCheckIcon",
);

nestedThread.dispatchEvent(
  new window.PointerEvent("pointerout", {
    bubbles: true,
    pointerType: "mouse",
    relatedTarget: window.document.body,
  }),
);
await new Promise((resolve) => setTimeout(resolve, 140));
nestedThread.dataset.sidebarThreadId = "thr_claude_version";
hoverOver(nestedThread);
await new Promise((resolve) => setTimeout(resolve, 170));
assert.equal(
  window.document.querySelector(".bb-thread-hover-card__provider-model")
    ?.textContent,
  "Opus 4.8 (1M)",
);

for (const [threadId, label] of [
  ["thr_routed_claude", "Opus 5.6"],
  ["thr_routed_gpt", "6.3-Astra"],
]) {
  window.document.dispatchEvent(
    new window.KeyboardEvent("keydown", { bubbles: true, key: "Escape" }),
  );
  nestedThread.dataset.sidebarThreadId = threadId;
  hoverOver(nestedThread);
  await new Promise((resolve) => setTimeout(resolve, 170));
  assert.equal(
    window.document.querySelector(".bb-thread-hover-card__provider-model")
      ?.textContent,
    label,
    "shows the model, not the route it runs through",
  );
}

// Sweeping from an open card onto rows that have not loaded hides the old
// card immediately and opens only the row the pointer settles on.
const sweepRow = window.document.createElement("div");
sweepRow.className = "group/thread-row";
const sweepA = window.document.createElement("a");
sweepA.dataset.sidebarThreadId = "thr_sweep_a";
sweepA.href = "/threads/thr_sweep_a";
sweepA.textContent = "Sweep A";
const sweepB = window.document.createElement("a");
sweepB.dataset.sidebarThreadId = "thr_sweep_b";
sweepB.href = "/threads/thr_sweep_b";
sweepB.textContent = "Sweep B";
sweepRow.append(sweepA, sweepB);
nestedGroup.append(sweepRow);
const threadCard = window.document.getElementById("bb-thread-hover-card");
assert.equal(threadCard.hidden, false);
function moveBetween(from, to) {
  from.dispatchEvent(
    new window.PointerEvent("pointerout", {
      bubbles: true,
      pointerType: "mouse",
      relatedTarget: to,
    }),
  );
  to.dispatchEvent(
    new window.PointerEvent("pointerover", {
      bubbles: true,
      pointerType: "mouse",
      relatedTarget: from,
    }),
  );
}
moveBetween(nestedThread, sweepA);
assert.equal(
  threadCard.hidden,
  true,
  "hides the previous row's card while a cold row settles",
);
await new Promise((resolve) => setTimeout(resolve, 100));
moveBetween(sweepA, sweepB);
await new Promise((resolve) => setTimeout(resolve, 100));
assert.equal(threadCard.hidden, true, "keeps the card closed during a sweep");
assert.equal(
  requestBodies.some(({ threadId }) => threadId === "thr_sweep_a"),
  false,
  "skips rows the pointer only passed over",
);
await new Promise((resolve) => setTimeout(resolve, 70));
assert.equal(threadCard.hidden, false);
assert.equal(sweepB.getAttribute("aria-describedby"), "bb-thread-hover-card");
sweepB.dispatchEvent(
  new window.PointerEvent("pointerout", {
    bubbles: true,
    pointerType: "mouse",
    relatedTarget: window.document.body,
  }),
);
await new Promise((resolve) => setTimeout(resolve, 140));
sweepRow.remove();

// Touch devices — mobile web, tablets — have no hover, so the plugin must not
// install anything and must not intercept taps on a thread row.
setHoverCapablePointer(false);
assert.equal(window.document.getElementById("bb-thread-hover-card-styles"), null);
assert.equal(window.document.getElementById("bb-thread-hover-card"), null);

const requestsBeforeTouch = requestBodies.length;
hoverOver(trigger);
await new Promise((resolve) => setTimeout(resolve, 140));
assert.equal(window.document.getElementById("bb-thread-hover-card"), null);
assert.equal(requestBodies.length, requestsBeforeTouch);

// A pointer arriving later — an iPad gaining a trackpad — reinstalls it.
setHoverCapablePointer(true);
assert.ok(window.document.getElementById("bb-thread-hover-card-styles"));

replacementContentScriptController.abort();
disposeContentScript?.();
assert.equal(window.document.getElementById("bb-thread-hover-card-styles"), null);
assert.equal(window.document.getElementById("bb-section-hover-card-styles"), null);
assert.equal(window.document.getElementById("bb-section-hover-card"), null);
Date.now = realDateNow;
globalThis.performance = realPerformance;
dom.window.close();
