# dooc actions

Official GitHub Actions for [dooc](https://github.com/dooc-dev/dooc). Each folder is one action.

## diff

Adds one comment to a pull request with the document files it changes and a link to the rendered review from `dooc diff`. Later pushes update the same comment.

```yaml
# .github/workflows/dooc.yml
name: dooc
on: pull_request
permissions:
  contents: read
  pull-requests: write
jobs:
  diff:
    runs-on: ubuntu-latest
    steps:
      - uses: dooc-dev/actions/diff@v1
```

No checkout step is needed. The action compares the pull request's head with the commit where it left the base branch.

| Input | Default | Meaning |
| --- | --- | --- |
| `project` | `dooc.yaml` | Manifest path from the repository root |
| `view` | `only` | Documents in the review: `only` the changed ones, or `all` |
| `version` | `latest` | dooc version, such as `0.0.69` |
| `comment` | `true` | `false` writes only the job summary and the review |
| `retention-days` | `0` | Days to keep the review. `0` uses the repository setting |
| `token` | `github.token` | Token that reads the repository and writes the comment |

| Output | Meaning |
| --- | --- |
| `changed` | `true` when documents changed, otherwise `false` |
| `review-url` | URL of the HTML review, empty without a comparison |

- The review is a workflow artifact. Opening it needs a GitHub sign-in, and the link stops working when the artifact expires.
- The review contains both versions of each changed file, including deleted text.
- Pull requests from forks and Dependabot get a read-only token. The result is then in the job summary instead of a comment.
- Linux and macOS runners are supported.

Report problems in the [dooc repository](https://github.com/dooc-dev/dooc/issues).
