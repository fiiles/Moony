# Implementation Plans

Plans are working documents for one build, one per feature, named `YYYY-MM-DD-<topic>.md`
(pairs with a spec in `docs/specs/`).

A plan lives here only while its work is unbuilt or in progress. It is deleted in the commit
that merges the work (or right after). The lasting record is the code, the ADR in
`docs/architecture/decisions/`, the design in `docs/specs/` and `CHANGELOG.md`.

An old plan can still be read from git history:

```bash
git log --diff-filter=D --name-only -- docs/plans/
git show <commit>^:docs/plans/<file>
```
