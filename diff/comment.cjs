// Report the comparison in the job summary and in one pull request comment.
const { createHash } = require("node:crypto");
const { readFileSync } = require("node:fs");

const MAX_ROWS = 50;
const LABELS = { modified: "Updated", added: "Created", deleted: "Deleted", renamed: "Renamed" };

// File names come from the pull request author. Leave no Markdown, HTML or mention active.
const code = (text) =>
    `<code>${text.replace(/[^\p{L}\p{N} ./_-]/gu, (char) => `&#${char.codePointAt(0)};`).replaceAll("_", "&#95;")}</code>`;

const lineCounts = ({ binary, hunks }) => {
    if (binary) return "binary";
    const lines = hunks.flatMap((hunk) => hunk.lines);
    const count = (sign) => lines.filter((line) => line.startsWith(sign)).length;
    return `+${count("+")} −${count("-")}`;
};

const marker = (project) => `<!-- dooc-diff ${encodeURIComponent(project).replaceAll("-", "%2D")} -->`;

function render({ project, state, changes, reviewUrl, filesUrl, base, head }) {
    const lines = [marker(project), `### Document changes in ${code(project)}`, ""];
    if (state === "added") lines.push("This pull request adds the manifest, so there is no earlier version to compare.");
    else if (state === "removed") lines.push("This pull request removes the manifest.");
    else if (!changes.length) lines.push("No document changes.");
    else {
        const counts = Object.entries(LABELS)
            .map(([kind, label]) => [label, changes.filter((change) => change.kind === kind).length])
            .filter(([, count]) => count)
            .map(([label, count]) => `${count} ${label.toLowerCase()}`);
        lines.push(`**[Open the rendered review](${reviewUrl})** · ${counts.join(", ")}`, "");
        lines.push("| File | Change | Lines |", "| --- | --- | --- |");
        for (const change of changes.slice(0, MAX_ROWS)) {
            const path = change.toPath ?? change.fromPath;
            const anchor = createHash("sha256").update(path).digest("hex");
            const from = change.kind === "renamed" ? `${code(change.fromPath)} → ` : "";
            lines.push(
                `| ${from}[${code(path)}](${filesUrl}#diff-${anchor}) | ${LABELS[change.kind]} | ${lineCounts(change)} |`,
            );
        }
        const hidden = changes.length - MAX_ROWS;
        if (hidden > 0) lines.push("", `${hidden} more files are in the review.`);
    }
    lines.push("", `<sub>${base.slice(0, 7)} → ${head.slice(0, 7)}</sub>`);
    return lines.join("\n");
}

/** Only accept a comment by the token's own account: anyone can copy the marker. */
async function findComment(github, { owner, repo, number, project }) {
    let cursor = null;
    do {
        const { repository } = await github.graphql(
            `query ($owner: String!, $repo: String!, $number: Int!, $cursor: String) {
                repository(owner: $owner, name: $repo) {
                    pullRequest(number: $number) {
                        comments(first: 100, after: $cursor) {
                            nodes { databaseId body viewerDidAuthor }
                            pageInfo { hasNextPage endCursor }
                        }
                    }
                }
            }`,
            { owner, repo, number, cursor },
        );
        const { nodes, pageInfo } = repository.pullRequest.comments;
        const found = nodes.find((node) => node.viewerDidAuthor && node.body.startsWith(marker(project)));
        if (found) return found.databaseId;
        cursor = pageInfo.hasNextPage ? pageInfo.endCursor : null;
    } while (cursor);
}

async function run({ github, context, core, env = process.env }) {
    const { owner, repo } = context.repo;
    const { number, head, html_url } = context.payload.pull_request;
    const project = env.PROJECT.replace(/^\.\//, "");
    const changes = env.REPORT ? JSON.parse(readFileSync(env.REPORT, "utf8")).changes : [];
    const body = render({
        project,
        state: env.STATE,
        changes,
        reviewUrl: env.REVIEW_URL,
        filesUrl: `${html_url}/files`,
        base: env.MERGE_BASE,
        head: head.sha,
    });
    await core.summary.addRaw(body, true).write();
    if (env.COMMENT !== "true") return;
    try {
        const { data: current } = await github.rest.pulls.get({ owner, repo, pull_number: number });
        if (current.head.sha !== head.sha) {
            core.info("A newer commit was pushed. Its own run updates the comment.");
            return;
        }
        const comment_id = await findComment(github, { owner, repo, number, project });
        if (comment_id) await github.rest.issues.updateComment({ owner, repo, comment_id, body });
        else if (env.STATE !== "compared" || changes.length)
            await github.rest.issues.createComment({ owner, repo, issue_number: number, body });
    } catch (error) {
        if (error.status !== 403) throw error;
        core.warning(
            "The token cannot write a pull request comment. Grant pull-requests: write. Pull requests from forks and Dependabot get a read-only token, so read the job summary instead.",
        );
    }
}

module.exports = { render, run };
