# Contributing

## Commit messages

Commit messages and pull request descriptions must not carry AI tool attribution: no `Co-authored-by` lines for AI tools and no "Generated with ..." lines. The `commit-msg` hook in this repository removes them automatically. It is switched on by `npm install`; on an existing clone run `git config core.hooksPath .githooks` once (repositories using husky need nothing extra).
