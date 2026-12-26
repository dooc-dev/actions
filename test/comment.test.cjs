const assert = require("node:assert/strict");
const { mkdtempSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const test = require("node:test");
const { render, run } = require("../diff/comment.cjs");

const change = (path, extra) => ({
    kind: "modified", fromPath: path, toPath: path, binary: false,
    hunks: [{ lines: [" same", "-old", "+new", "+more"] }], ...extra,
});
const page = { project: "dooc.yaml", state: "compared", reviewUrl: "https://review", filesUrl: "https://pr/files", base: "a".repeat(40), head: "b".repeat(40) };

function setup({ changes = [change("a.md")], comments = [], state = "compared", latest = "head", status } = {}) {
    const report = join(mkdtempSync(join(tmpdir(), "dooc-action-")), "report.json");
    writeFileSync(report, JSON.stringify({ changes }));
    const calls = [];
    const write = (name) => async (input) => {
        if (status) throw Object.assign(new Error("denied"), { status });
        calls.push([name, input]);
    };
    const pages = [[{ databaseId: 1, body: "hello", viewerDidAuthor: true }], comments];
    return {
        calls,
        env: { PROJECT: "./dooc.yaml", STATE: state, REPORT: state === "compared" ? report : "", COMMENT: "true", MERGE_BASE: "base", REVIEW_URL: "https://review" },
        context: { repo: { owner: "o", repo: "r" }, payload: { pull_request: { number: 7, head: { sha: "head" }, html_url: "https://pr" } } },
        core: { info() {}, warning: (text) => calls.push(["warning", text]), summary: { addRaw() { return this; }, async write() { calls.push(["summary"]); } } },
        github: {
            graphql: async (_, { cursor }) => ({ repository: { pullRequest: { comments: { nodes: pages[cursor ? 1 : 0], pageInfo: { hasNextPage: !cursor, endCursor: "next" } } } } }),
            rest: { pulls: { get: async () => ({ data: { head: { sha: latest } } }) }, issues: { createComment: write("create"), updateComment: write("update") } },
        },
    };
}
const names = ({ calls }) => calls.map(([name]) => name);
const own = (viewerDidAuthor = true) => [{ databaseId: 9, body: render({ ...page, changes: [] }), viewerDidAuthor }];

test("lists changes with line counts and escapes file names", () => {
    const body = render({ ...page, changes: [change("a|b`@x</code>_c_.md"), change("n.md", { kind: "renamed", fromPath: "o.md", hunks: [] }), change("i.png", { binary: true })] });
    assert.match(body, /2 updated, 1 renamed/);
    assert.match(body, /\+2 −1/);
    assert.match(body, /<code>a&#124;b&#96;&#64;x&#60;\/code&#62;&#95;c&#95;\.md<\/code>/);
    assert.match(body, /<code>o\.md<\/code> → \[<code>n\.md/);
    assert.match(body, /\| binary \|/);
});
test("limits the table", () => {
    const body = render({ ...page, changes: Array.from({ length: 53 }, (_, i) => change(`${i}.md`)) });
    assert.match(body, /3 more files/);
    assert.equal(body.match(/#diff-/g).length, 50);
});
test("creates one comment, then updates it", async () => {
    const first = setup();
    await run(first);
    assert.deepEqual(names(first), ["summary", "create"]);
    const next = setup({ comments: own() });
    await run(next);
    assert.deepEqual(names(next), ["summary", "update"]);
    assert.equal(next.calls[1][1].comment_id, 9);
});
test("does not touch a copied marker from another account", async () => {
    const state = setup({ comments: own(false) });
    await run(state);
    assert.deepEqual(names(state), ["summary", "create"]);
});
test("stays quiet without changes, but corrects an existing comment", async () => {
    const quiet = setup({ changes: [] });
    await run(quiet);
    assert.deepEqual(names(quiet), ["summary"]);
    const stale = setup({ changes: [], comments: own() });
    await run(stale);
    assert.match(stale.calls[1][1].body, /No document changes/);
});
test("explains a new manifest", async () => {
    const state = setup({ state: "added" });
    await run(state);
    assert.match(state.calls[1][1].body, /adds the manifest/);
});
test("leaves the comment to a newer commit", async () => {
    const state = setup({ latest: "newer" });
    await run(state);
    assert.deepEqual(names(state), ["summary"]);
});
test("warns on a read-only token and reports other errors", async () => {
    const state = setup({ status: 403 });
    await run(state);
    assert.deepEqual(names(state), ["summary", "warning"]);
    await assert.rejects(run(setup({ status: 500 })), /denied/);
});
