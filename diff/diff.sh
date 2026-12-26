#!/usr/bin/env bash
# Compare a pull request's merge base with its head, and write the report files.
set -euo pipefail

fail() {
    echo "::error::$1"
    exit 1
}
output() { echo "$1=$2" >> "$GITHUB_OUTPUT"; }

[ -n "$HEAD" ] || fail "dooc diff needs a pull_request event."
[[ $PROJECT =~ ^[A-Za-z0-9._/\ -]+$ && $PROJECT != /* && /$PROJECT/ != */../* ]] ||
    fail "project must be a path inside the repository."
PROJECT=${PROJECT#./}

work=$(mktemp -d "$RUNNER_TEMP/dooc-diff.XXXXXX")
merge_base=$(gh api "repos/$GITHUB_REPOSITORY/compare/$BASE...$HEAD?per_page=1" --jq .merge_base_commit.sha)
output merge-base "$merge_base"

# Pass the token through the environment so that it is never written to disk.
credentials=$(printf 'x-access-token:%s' "$GH_TOKEN" | base64 | tr -d '\n')
echo "::add-mask::$credentials"
git init --quiet "$work/source"
cd "$work/source"
GIT_CONFIG_COUNT=1 \
    GIT_CONFIG_KEY_0="http.$GITHUB_SERVER_URL/.extraheader" \
    GIT_CONFIG_VALUE_0="Authorization: basic $credentials" \
    git fetch --quiet --no-tags --depth=1 "$GITHUB_SERVER_URL/$GITHUB_REPOSITORY" "$merge_base" "$HEAD"
GIT_LFS_SKIP_SMUDGE=1 git checkout --quiet --detach "$HEAD"

has_project() { git cat-file -e "$1:$PROJECT" 2> /dev/null; }
if ! has_project "$HEAD"; then
    has_project "$merge_base" || fail "$PROJECT was not found. Set the project input to your manifest."
    output state removed
    output changed true
    exit
elif ! has_project "$merge_base"; then
    output state added
    output changed true
    exit
fi

curl --fail --silent --show-error --location --proto '=https' --retry 3 \
    https://github.com/dooc-dev/dooc/releases/latest/download/install.sh -o "$work/install.sh"
DOOC_VERSION=$VERSION DOOC_INSTALL_PATH=$work/dooc sh "$work/install.sh" > /dev/null

compare() { env -u GH_TOKEN "$work/dooc" diff "git:$merge_base" "git:$HEAD" --project "$PROJECT" "$@"; }
compare --format json --out "$work/report.json"
output state compared
output report "$work/report.json"
if [ "$(jq '.changes | length' "$work/report.json")" = 0 ]; then
    output changed false
    exit
fi
output changed true
# The file name becomes the artifact name, so keep it different for each project.
name=$(printf '%s' "${PROJECT%.yaml}" | tr -c 'A-Za-z0-9._-' '-')
review="$work/dooc-diff-$name.html"
compare --format html --view "$VIEW" --out "$review"
output review "$review"
