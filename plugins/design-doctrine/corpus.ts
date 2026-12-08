import { execFile } from "node:child_process";
import {
  mkdir,
  mkdtemp,
  readlink,
  rename,
  rm,
  symlink,
} from "node:fs/promises";
import { dirname, join } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/** Bounds every git and gh call so a hung remote cannot wedge the caller. */
const COMMAND_TIMEOUT_MS = 60_000;

/** Bounds the dependency install and bundle rebuild a publication runs. */
const BUILD_TIMEOUT_MS = 10 * 60_000;

export interface CorpusSource {
  /** Git repository that publishes the rule corpus. */
  repositoryRoot: string;
  /** Branch rules are published on. */
  baseBranch: string;
  /** The plugin's directory within that repository, e.g. plugins/design-doctrine. */
  prefix: string;
  /** Directory the published rules are extracted into for reading. */
  readPath: string;
  /** Directory publication worktrees are created under. */
  workPath: string;
}

interface DirectPublication {
  originThreadId: string;
  title: string;
  parents?: string[];
  trustedBranch?: string;
  autoMerge?: boolean;
}

/** A PR already exists, even though GitHub could not finish setting it up. */
export class PublicationSetupError extends Error {
  constructor(readonly url: string, cause: unknown) {
    super("The rule pull request was created but GitHub could not finish setting it up", { cause });
  }
}

async function git(
  cwd: string,
  args: string[],
  signal?: AbortSignal,
): Promise<string> {
  const result = await execFileAsync("git", ["-C", cwd, ...args], {
    encoding: "utf8",
    timeout: COMMAND_TIMEOUT_MS,
    signal,
  });
  return result.stdout.trim();
}

/**
 * The plugin's own data directory, derived from the SQLite file bb opens for
 * it. Everything this module materializes lives there, so it belongs to bb
 * rather than to a source tree somebody might delete.
 */
export function pluginDataDirectory(databasePath: string): string {
  return dirname(databasePath);
}

/**
 * Resolves the repository that publishes a rule corpus. Returns null when the
 * path is not inside a git repository — the normal case for an install from
 * the marketplace, which reads the rules it shipped with.
 */
export async function resolveRepositoryRoot(
  path: string,
): Promise<string | null> {
  try {
    return await git(path, ["rev-parse", "--show-toplevel"]);
  } catch {
    return null;
  }
}

/** The branch a repository publishes from, falling back to `main`. */
export async function resolveBaseBranch(
  repositoryRoot: string,
): Promise<string> {
  try {
    const head = await git(repositoryRoot, [
      "symbolic-ref",
      "--short",
      "refs/remotes/origin/HEAD",
    ]);
    const branch = head.replace(/^origin\//, "");
    return branch.length > 0 ? branch : "main";
  } catch {
    return "main";
  }
}

/** GitHub owner/repository identity encoded by a standard origin URL. */
export function githubRepositoryFromRemote(remote: string): string | null {
  const match = remote
    .trim()
    .match(
      /^(?:git@github\.com:|ssh:\/\/git@github\.com\/|https?:\/\/github\.com\/)([^\s]+)$/i,
    );
  if (!match) return null;
  const repository = match[1].replace(/\/$/, "").replace(/\.git$/i, "");
  return /^[^/]+\/[^/]+$/.test(repository) ? repository : null;
}

/** GitHub repository published by origin, or null for a non-GitHub remote. */
export async function resolveGitHubRepository(
  repositoryRoot: string,
): Promise<string | null> {
  try {
    return githubRepositoryFromRemote(
      await git(repositoryRoot, ["remote", "get-url", "origin"]),
    );
  } catch {
    return null;
  }
}

/** Commit currently recorded in the local origin tracking ref. */
export async function publishedBranchId(
  source: CorpusSource,
  signal?: AbortSignal,
): Promise<string> {
  return git(
    source.repositoryRoot,
    ["rev-parse", `refs/remotes/origin/${source.baseBranch}`],
    signal,
  );
}

/**
 * Commit currently published by origin without downloading any objects or
 * changing the local tracking ref.
 */
export async function remoteBranchId(
  source: CorpusSource,
  signal?: AbortSignal,
): Promise<string> {
  const ref = `refs/heads/${source.baseBranch}`;
  const output = await git(
    source.repositoryRoot,
    ["ls-remote", "--exit-code", "--refs", "origin", ref],
    signal,
  );
  const fields = output.split(/\s+/);
  if (
    fields.length !== 2 ||
    fields[1] !== ref ||
    !/^[0-9a-f]{40,64}$/i.test(fields[0])
  ) {
    throw new Error(`origin returned an invalid ${ref} identity`);
  }
  return fields[0];
}

/**
 * Identity of the published rules: the git tree hash of the rules directory on
 * the base branch. Comparing it is exact and costs one `rev-parse`, so the read
 * copy is only rewritten when the rules genuinely changed.
 */
export async function publishedRulesId(
  source: CorpusSource,
  signal?: AbortSignal,
): Promise<string> {
  // `ls-tree` prints nothing when the directory is absent and fails only on a
  // genuine error, so "no rules published yet" stays distinguishable from "git
  // is broken" — collapsing the two would publish or serve the wrong thing.
  return git(
    source.repositoryRoot,
    [
      "ls-tree",
      "--object-only",
      `origin/${source.baseBranch}`,
      "--",
      `${source.prefix}/rules`,
    ],
    signal,
  );
}

/**
 * Extracts the published rules into the read copy, replacing it atomically so
 * a reader never observes a half-written corpus. Returns the id it wrote, or
 * null when the copy was already current.
 *
 * The read copy is plain files with no git metadata: nothing commits here, so
 * there is no branch to reset and nothing to lose by rebuilding it.
 */
export async function materializeRules(
  source: CorpusSource,
  currentId: string | null,
  signal?: AbortSignal,
): Promise<string | null> {
  const { repositoryRoot, baseBranch, prefix, readPath } = source;
  await git(repositoryRoot, ["fetch", "--quiet", "origin", baseBranch], signal);
  const publishedId = await publishedRulesId(source, signal);
  if (publishedId === currentId) return null;

  // Build the new copy beside the old one under a content-addressed name, then
  // move a symlink onto it. Renaming a symlink is one atomic step, so a search
  // running at that instant sees either the whole old corpus or the whole new
  // one — swapping the directories themselves would leave a window with no
  // rules directory at all.
  const target = `${readPath}.${publishedId.length > 0 ? publishedId : "empty"}`;
  await rm(target, { recursive: true, force: true });
  await mkdir(join(target, "rules"), { recursive: true });
  if (publishedId.length > 0) {
    await execFileAsync(
      "sh",
      [
        "-c",
        'set -e; git -C "$1" archive --format=tar "$2" | tar -x -C "$3"',
        "sh",
        repositoryRoot,
        publishedId,
        join(target, "rules"),
      ],
      { encoding: "utf8", timeout: COMMAND_TIMEOUT_MS, signal },
    );
  }

  const previous = await readlink(readPath).catch(() => null);
  const pending = `${readPath}.pending`;
  await rm(pending, { recursive: true, force: true });
  await symlink(target, pending);
  if (previous === null) {
    // Upgrading from a real directory left by an earlier version: it has to go
    // before a symlink can take its place.
    await rm(readPath, { recursive: true, force: true });
  }
  await rename(pending, readPath);
  if (previous && previous !== target) {
    await rm(previous, { recursive: true, force: true });
  }
  return publishedId;
}

export interface Publication {
  /** The plugin directory to read, write, and commit rules in. */
  root: string;
  /**
   * Publishes the batch when `committed`, then always removes the worktree.
   * Returns the pull request URL, or null when nothing was published.
   */
  finish(committed: boolean): Promise<string | null>;
}

/**
 * Opens a throwaway checkout of the published branch for one batch of rules.
 *
 * Nothing outside this worktree is touched and nothing survives the batch, so
 * a failure cannot strand rules, reset a branch, or collide with a concurrent
 * batch. The caller must always call `finish`.
 */
export async function openPublication(
  source: CorpusSource,
  signal?: AbortSignal,
  direct?: DirectPublication,
): Promise<Publication> {
  const { repositoryRoot, baseBranch, prefix, workPath } = source;
  if (direct?.autoMerge && direct.parents?.length) {
    throw new Error("Automatic rule publication must target the protected default branch");
  }
  const base = await fetchedCommit(source, baseBranch, signal);
  if (direct?.parents?.length) {
    if (!direct.trustedBranch) throw new Error("Stacked publication requires a trusted branch");
    const trusted = await fetchedCommit(source, direct.trustedBranch, signal);
    await assertRuleOnlyChanges(source, trusted, base, signal);
  }
  const directory = await mkdtemp(join(workPath, "publish-"));
  await git(
    repositoryRoot,
    ["worktree", "add", "--detach", "--quiet", directory, base],
    signal,
  );

  return {
    root: join(directory, prefix),
    async finish(committed) {
      try {
        if (!committed) return null;
        return await publish(source, directory, base, signal, direct);
      } finally {
        await git(
          repositoryRoot,
          ["worktree", "remove", "--force", directory],
          signal,
        ).catch(() => undefined);
        await rm(directory, { recursive: true, force: true });
      }
    },
  };
}

async function publish(
  source: CorpusSource,
  directory: string,
  reviewedBase: string,
  signal?: AbortSignal,
  direct?: DirectPublication,
): Promise<string | null> {
  // A batch can take minutes to write, and the base branch keeps moving; replay
  // it onto the branch as it is now so the pull request never starts behind.
  const base = direct?.parents?.length ? reviewedBase : await fetchedCommit(source, source.baseBranch, signal);
  if (direct?.autoMerge && await git(directory, [
    "diff", "--name-only", reviewedBase, base, "--", join(source.prefix, "rules"),
  ], signal)) {
    throw new Error("The rule corpus changed during review; retry against the current corpus");
  }
  try {
    await git(directory, ["rebase", "--quiet", base], signal);
  } catch (error) {
    await git(directory, ["rebase", "--abort"], signal).catch(() => undefined);
    throw error;
  }
  await rebuildCommittedBundles(source, directory, signal);
  const head = await git(directory, ["rev-parse", "HEAD"], signal);
  const branch = `doctrine/${await git(directory, ["rev-parse", "--short", head], signal)}`;
  let repositoryArgs: string[] = [];
  if (direct?.autoMerge) {
    await assertRuleOnlyChanges(source, base, head, signal);
    repositoryArgs = ["--repo", await requireProtectedDefaultBranch(source, signal)];
  }
  await git(
    directory,
    ["push", "--quiet", "origin", `HEAD:refs/heads/${branch}`],
    signal,
  );
  let createdUrl: string | null = null;
  try {
    const created = await execFileAsync(
      "gh",
      [
        "pr",
        "create",
        ...repositoryArgs,
        "--head",
        branch,
        "--base",
        source.baseBranch,
        "--title",
        direct ? `doctrine: ${direct.title}` : "doctrine: publish harvested rules",
        "--body",
        direct
          ? `Records a directly stated design rule after doctrine review.\n\n${direct.autoMerge ? "Merges once required checks pass." : "Awaiting merge approval."}\n\nBB-Thread-ID: ${direct.originThreadId}`
          : "Rules harvested from bb thread feedback by the Design Doctrine plugin.\n\nMerges itself once the repository's required checks pass.",
      ],
      { cwd: directory, encoding: "utf8", timeout: COMMAND_TIMEOUT_MS, signal },
    );
    createdUrl = created.stdout.trim().split("\n").filter(Boolean).pop() ?? branch;
    if (direct?.parents?.length) {
      await execFileAsync("gh", ["stack", "link", ...direct.parents, createdUrl], {
        cwd: directory, encoding: "utf8", timeout: COMMAND_TIMEOUT_MS, signal,
      });
    }
    if (!direct || direct.autoMerge) await execFileAsync("gh", ["pr", "merge", createdUrl, "--auto", "--squash", "--match-head-commit", head, ...repositoryArgs], {
      cwd: directory,
      encoding: "utf8",
      timeout: COMMAND_TIMEOUT_MS,
      signal,
    });
    return createdUrl;
  } catch (error) {
    // Keep a created PR intact if stack registration needs repair; deleting its
    // branch would discard a reviewable rule after it was already published.
    if (createdUrl) throw new PublicationSetupError(createdUrl, error);
    await git(
      directory,
      ["push", "--quiet", "--delete", "origin", branch],
      signal,
    ).catch(() => undefined);
    throw error;
  }
}

async function requireProtectedDefaultBranch(
  source: CorpusSource,
  signal?: AbortSignal,
): Promise<string> {
  const { repositoryRoot, baseBranch } = source;
  const repository = await resolveGitHubRepository(repositoryRoot);
  const options = { cwd: repositoryRoot, encoding: "utf8", timeout: COMMAND_TIMEOUT_MS, signal } as const;
  if (!repository) throw new Error("Automatic rule publication requires a GitHub origin");
  const info = await execFileAsync("gh", ["api", `repos/${repository}`], options);
  const { default_branch, allow_auto_merge } = JSON.parse(info.stdout);
  if (default_branch !== baseBranch || allow_auto_merge !== true) {
    throw new Error("Automatic rule publication requires GitHub auto-merge on the default branch");
  }
  const protection = await execFileAsync(
    "gh",
    ["api", `repos/${repository}/branches/${encodeURIComponent(baseBranch)}/protection/required_status_checks`],
    options,
  );
  const { strict, contexts, checks } = JSON.parse(protection.stdout);
  if (strict !== true || ![contexts, checks].some((entries) => Array.isArray(entries) && entries.length > 0)) {
    throw new Error("Automatic rule publication requires status checks on an up-to-date branch");
  }
  return repository;
}

/**
 * Rebuilds the plugin's committed bundles and folds any change into the head
 * commit. The app stylesheet is generated from every file in the plugin, rule
 * Markdown included, so adding or removing a rule can change it, and CI
 * rejects a committed bundle that no longer matches a fresh build. Installing
 * from the checkout's own lockfile makes the output match CI rather than
 * whatever the publishing repository last installed.
 */
async function rebuildCommittedBundles(
  source: CorpusSource,
  directory: string,
  signal?: AbortSignal,
): Promise<void> {
  const dist = join(source.prefix, "dist");
  if (!(await git(directory, ["ls-files", "--", dist], signal))) return;
  const options = {
    encoding: "utf8",
    timeout: BUILD_TIMEOUT_MS,
    maxBuffer: 16 * 1024 * 1024,
    signal,
  } as const;
  await execFileAsync(
    "npm",
    // bb runs plugins with NODE_ENV=production, which would skip the build tools.
    ["ci", "--include=dev", "--ignore-scripts", "--prefer-offline", "--no-audit", "--no-fund", "--loglevel=error"],
    { ...options, cwd: directory },
  );
  await execFileAsync("npm", ["run", "build", "--silent"], {
    ...options,
    cwd: join(directory, source.prefix),
  });
  await git(directory, ["add", "--update", "--", dist], signal);
  if (await git(directory, ["diff", "--cached", "--name-only"], signal)) {
    await git(directory, ["commit", "--quiet", "--amend", "--no-edit"], signal);
  }
}

export interface OpenPublication {
  url: string;
  branch: string;
  baseBranch?: string;
  mergeStateStatus: string;
  ageHours: number;
}

/**
 * Lists the doctrine pull requests this plugin opened that are still open. The
 * branch prefix alone is not proof: anyone can open a pull request from a fork
 * branch named `doctrine/...`, so only same-repository pull requests count,
 * which need push access to open. This lists pull requests directly rather than
 * through GitHub search, whose index can miss one opened seconds earlier and
 * let a second publication reuse its rule IDs.
 */
export async function readOpenPublications(
  source: CorpusSource,
  signal?: AbortSignal,
): Promise<OpenPublication[]> {
  const result = await execFileAsync(
    "gh",
    [
      "pr",
      "list",
      "--state",
      "open",
      "--limit",
      "200",
      "--json",
      "url,headRefName,baseRefName,mergeStateStatus,createdAt,isCrossRepository",
    ],
    {
      cwd: source.repositoryRoot,
      encoding: "utf8",
      timeout: COMMAND_TIMEOUT_MS,
      signal,
    },
  );
  const rows = JSON.parse(result.stdout) as Array<{
    url: string;
    headRefName: string;
    baseRefName?: string;
    mergeStateStatus: string;
    createdAt: string;
    isCrossRepository: boolean;
  }>;
  return rows
    .filter((row) => !row.isCrossRepository && row.headRefName.startsWith("doctrine/"))
    .map((row) => ({
      url: row.url,
      branch: row.headRefName,
      baseBranch: row.baseRefName ?? source.baseBranch,
      mergeStateStatus: row.mergeStateStatus,
      ageHours: (Date.now() - Date.parse(row.createdAt)) / (60 * 60 * 1_000),
    }));
}

/** Include pending rules in review and ID allocation without merging their PRs. */
export function directPublicationBase(
  source: CorpusSource,
  open: readonly OpenPublication[],
): { source: CorpusSource; parents: string[] } {
  let baseBranch = source.baseBranch;
  const remaining = new Set(open);
  const parents: string[] = [];
  while (remaining.size) {
    const children = [...remaining].filter((pr) => (pr.baseBranch ?? source.baseBranch) === baseBranch);
    if (children.length !== 1) {
      throw new Error("Open doctrine PRs do not form one chain; resolve their branches before publishing another rule");
    }
    const parent = children[0];
    if (parent.branch === source.baseBranch) throw new Error("Invalid doctrine publication chain");
    remaining.delete(parent);
    parents.push(parent.url);
    baseBranch = parent.branch;
  }
  return { source: { ...source, baseBranch }, parents };
}

/**
 * Merges the base branch into an open doctrine pull request. Strict branch
 * protection blocks auto-merge on a branch that has fallen behind, and nothing
 * else ever updates it, so the rules would wait forever.
 */
export async function updatePublicationBranch(
  source: CorpusSource,
  url: string,
  signal?: AbortSignal,
): Promise<void> {
  await execFileAsync("gh", ["pr", "update-branch", url], {
    cwd: source.repositoryRoot,
    encoding: "utf8",
    timeout: COMMAND_TIMEOUT_MS,
    signal,
  });
}

/**
 * Reports doctrine pull requests that are open but not merging. Auto-merge
 * waits indefinitely, so without this a failing check or an unresolved comment
 * stops the corpus learning without ever saying so.
 */
export async function readStalledPublications(
  source: CorpusSource,
  stallAfterHours = 6,
  signal?: AbortSignal,
): Promise<OpenPublication[]> {
  return (await readOpenPublications(source, signal))
    .filter((row) => row.ageHours >= stallAfterHours)
    .map((row) => ({ ...row, ageHours: Math.round(row.ageHours) }));
}

const PUBLICATION_BRANCH_PATTERN = /^doctrine\/[A-Za-z0-9._-]+$/;

export type RuleWithdrawal =
  | { kind: "published" }
  | { kind: "unpublished" }
  | { kind: "withdrawn"; url: string; remainingRules: number };

async function fetchedCommit(
  source: CorpusSource,
  branch: string,
  signal?: AbortSignal,
): Promise<string> {
  const ref = `refs/remotes/origin/${branch}`;
  await git(
    source.repositoryRoot,
    ["fetch", "--quiet", "origin", `+refs/heads/${branch}:${ref}`],
    signal,
  );
  return git(source.repositoryRoot, ["rev-parse", "--verify", `${ref}^{commit}`], signal);
}

/** Never execute build scripts from an unapproved publication. Pin the checked
 * commit and allow only ordinary rule Markdown and its generated stylesheet. */
async function assertRuleOnlyChanges(
  source: CorpusSource,
  trusted: string,
  head: string,
  signal?: AbortSignal,
): Promise<void> {
  const changes = await git(source.repositoryRoot, [
    "diff", "--raw", "--no-abbrev", "--no-renames", "-z", `${trusted}...${head}`,
  ], signal);
  const fields = changes.split("\0");
  for (let index = 0; index + 1 < fields.length; index += 2) {
    const [oldMode, newMode] = fields[index].slice(1).split(" ");
    const path = fields[index + 1];
    const rules = `${source.prefix ? `${source.prefix}/` : ""}rules/`;
    const css = `${source.prefix ? `${source.prefix}/` : ""}dist/app.css`;
    if (![oldMode, newMode].every((mode) => mode === "100644" || mode === "000000") ||
      !(path === css || (path.startsWith(rules) && path.endsWith(".md")))) {
      throw new Error(`Pending doctrine PR changes executable or non-rule content: ${path}`);
    }
  }
}

/** Rule files a commit adds relative to where it forked from `base`. */
async function addedRuleFiles(
  source: CorpusSource,
  base: string,
  head: string,
  signal?: AbortSignal,
): Promise<string[]> {
  const output = await git(
    source.repositoryRoot,
    [
      "diff",
      "--name-only",
      "--no-renames",
      "--diff-filter=A",
      `${base}...${head}`,
      "--",
      `${source.prefix}/rules`,
    ],
    signal,
  );
  return output.split("\n").filter(Boolean);
}

async function pullRequestState(
  source: CorpusSource,
  url: string,
  signal?: AbortSignal,
): Promise<string> {
  const result = await execFileAsync("gh", ["pr", "view", url, "--json", "state"], {
    cwd: source.repositoryRoot,
    encoding: "utf8",
    timeout: COMMAND_TIMEOUT_MS,
    signal,
  });
  return (JSON.parse(result.stdout) as { state: string }).state;
}

async function ruleFileTitled(
  source: CorpusSource,
  commit: string,
  path: string,
  title: string,
  signal?: AbortSignal,
): Promise<boolean> {
  const content = await git(source.repositoryRoot, ["show", `${commit}:${path}`], signal).catch(
    () => "",
  );
  return content.split("\n").some((line) => line.trim() === `# ${title}`);
}

/**
 * Removes one unmerged rule from the open doctrine pull request that adds it,
 * committing from a throwaway checkout and pushing only to that pull request's
 * branch. The push is never forced, so a branch that moved since it was read
 * rejects it rather than losing someone else's commit. A rule already on the
 * base branch, or in a pull request that merged meanwhile, is reported as
 * published and nothing changes.
 */
export async function withdrawRuleFile(
  source: CorpusSource,
  rulePath: string,
  title: string,
  message: string,
  signal?: AbortSignal,
): Promise<RuleWithdrawal> {
  const { repositoryRoot, baseBranch, prefix, workPath } = source;
  const path = join(prefix, rulePath);
  await git(repositoryRoot, ["fetch", "--quiet", "origin", baseBranch], signal);
  const base = await publishedBranchId(source, signal);
  // Rule IDs can be reused after a publication fails, so a path alone does not
  // identify this proposal's rule; its title must match too.
  if (await ruleFileTitled(source, base, path, title, signal)) return { kind: "published" };

  const publications = await readOpenPublications(source, signal);
  const heads = new Map<string, string>([[baseBranch, base]]);
  async function headOf(branch: string): Promise<string> {
    const known = heads.get(branch);
    if (known) return known;
    const head = await fetchedCommit(source, branch, signal);
    heads.set(branch, head);
    return head;
  }
  for (const publication of publications) {
    if (!PUBLICATION_BRANCH_PATTERN.test(publication.branch)) continue;
    const head = await headOf(publication.branch);
    const parent = await headOf(publication.baseBranch ?? baseBranch);
    if (!(await addedRuleFiles(source, parent, head, signal)).includes(path)) continue;
    if (!(await ruleFileTitled(source, head, path, title, signal))) continue;
    const state = await pullRequestState(source, publication.url, signal);
    if (state === "MERGED") return { kind: "published" };
    if (state !== "OPEN") return { kind: "unpublished" };

    // Remove inherited copies before their owner. A failed push leaves the owner
    // pending so retry can finish; no descendant can later restore the rule.
    const affected = [publication];
    const seen = new Set([publication.branch]);
    for (let index = 0; index < affected.length; index++) {
      for (const child of publications.filter((pr) => pr.baseBranch === affected[index].branch)) {
        if (seen.has(child.branch)) throw new Error("Invalid doctrine publication chain");
        seen.add(child.branch);
        affected.push(child);
      }
    }
    // Validate every immutable head before running any checkout's build tools.
    for (const item of affected) {
      await assertRuleOnlyChanges(source, base, await headOf(item.branch), signal);
      await execFileAsync("gh", ["pr", "merge", item.url, "--disable-auto"], {
        cwd: repositoryRoot, encoding: "utf8", timeout: COMMAND_TIMEOUT_MS, signal,
      });
    }
    let remainingRules = 0;
    for (const item of affected.reverse()) {
      const itemHead = await headOf(item.branch);
      if (!(await ruleFileTitled(source, itemHead, path, title, signal))) continue;
      const directory = await mkdtemp(join(workPath, "cancel-"));
      try {
        await git(repositoryRoot, ["worktree", "add", "--detach", "--quiet", directory, itemHead], signal);
        await git(directory, ["rm", "--quiet", "--", path], signal);
        await git(directory, ["commit", "--quiet", "-m", message], signal);
        await rebuildCommittedBundles(source, directory, signal);
        await git(directory, ["push", "--quiet", "origin", `HEAD:refs/heads/${item.branch}`], signal);
        if (item === publication) {
          const withdrawn = await git(directory, ["rev-parse", "HEAD"], signal);
          remainingRules = (await addedRuleFiles(source, parent, withdrawn, signal)).length;
        }
      } finally {
        await git(repositoryRoot, ["worktree", "remove", "--force", directory], signal).catch(() => undefined);
        await rm(directory, { recursive: true, force: true });
      }
    }
    return { kind: "withdrawn", url: publication.url, remainingRules };
  }
  return { kind: "unpublished" };
}

/** Closes a doctrine pull request that no longer adds any rule, and deletes its branch. */
export async function closePublication(
  source: CorpusSource,
  url: string,
  comment: string,
  signal?: AbortSignal,
): Promise<void> {
  const open = await readOpenPublications(source, signal);
  const closing = open.find((pr) => pr.url === url);
  if (closing) {
    for (const child of open.filter((pr) => pr.baseBranch === closing.branch)) {
      await execFileAsync("gh", ["pr", "edit", child.url, "--base", closing.baseBranch ?? source.baseBranch], {
        cwd: source.repositoryRoot, encoding: "utf8", timeout: COMMAND_TIMEOUT_MS, signal,
      });
    }
  }
  await execFileAsync(
    "gh",
    ["pr", "close", url, "--delete-branch", "--comment", comment],
    {
      cwd: source.repositoryRoot,
      encoding: "utf8",
      timeout: COMMAND_TIMEOUT_MS,
      signal,
    },
  );
}
