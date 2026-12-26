// Run diff.sh with the released dooc against a local repository in place of GitHub.
const assert = require("node:assert/strict");
const { execFileSync, spawnSync } = require("node:child_process");
const { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const test = require("node:test");

const root = mkdtempSync(join(tmpdir(), "dooc-action-"));
test.after(() => rmSync(root, { recursive: true, force: true }));
const repository = join(root, "o/r");
mkdirSync(join(root, "bin"));
mkdirSync(join(repository, "docs"), { recursive: true });
const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: repository, encoding: "utf8" }).trim();
const commit = (files) => {
    for (const [path, text] of Object.entries(files))
        text === null ? rmSync(join(repository, path)) : writeFileSync(join(repository, path), text);
    git("add", "-A");
    git("commit", "-qm", "test");
    return git("rev-parse", "HEAD");
};
git("init", "-q");
git("config", "uploadpack.allowAnySHA1InWant", "true");
const empty = commit({ "code.txt": "1" });
const added = commit({ "docs/dooc.yaml": "document:\n  url: README.md\n  title: T\n", "docs/README.md": "# Old\n" });
const edited = commit({ "docs/README.md": "# New\n" });
const unrelated = commit({ "code.txt": "2" });
const removed = commit({ "docs/dooc.yaml": null });

// The stub answers the merge base request.
writeFileSync(join(root, "bin/gh"), '#!/bin/sh\necho "$BASE"\n');
chmodSync(join(root, "bin/gh"), 0o755);

function run(BASE, HEAD, extra = {}) {
    const output = join(root, "output");
    writeFileSync(output, "");
    const result = spawnSync("bash", [join(__dirname, "../diff/diff.sh")], {
        encoding: "utf8",
        env: { ...process.env, PATH: `${join(root, "bin")}:${process.env.PATH}`, RUNNER_TEMP: root, GITHUB_OUTPUT: output, GITHUB_SERVER_URL: `file://${root}`, GITHUB_REPOSITORY: "o/r", GH_TOKEN: "secret", PROJECT: "./docs/dooc.yaml", VIEW: "only", VERSION: "latest", BASE, HEAD, ...extra },
    });
    const values = Object.fromEntries(readFileSync(output, "utf8").split("\n").filter(Boolean).map((line) => line.split(/=(.*)/s)));
    return { ...result, values };
}

test("writes the report and review for a document change", () => {
    const { status, stderr, values } = run(added, edited);
    assert.equal(status, 0, stderr);
    assert.equal(values.changed, "true");
    assert.equal(JSON.parse(readFileSync(values.report, "utf8")).changes[0].kind, "modified");
    assert.match(values.review, /dooc-diff-docs-dooc\.html$/);
    assert.ok(existsSync(values.review));
});
test("skips the review when only other files change", () => {
    const { status, stderr, values } = run(edited, unrelated);
    assert.equal(status, 0, stderr);
    assert.equal(values.changed, "false");
    assert.equal(values.review, undefined);
});
test("reports an added or removed manifest", () => {
    assert.equal(run(empty, added).values.state, "added");
    assert.equal(run(unrelated, removed).values.state, "removed");
});
test("rejects a wrong project and other events", () => {
    assert.match(run(added, edited, { PROJECT: "none.yaml" }).stdout, /was not found/);
    assert.match(run(added, edited, { PROJECT: "../dooc.yaml" }).stdout, /inside the repository/);
    assert.match(run("", "").stdout, /pull_request event/);
});
