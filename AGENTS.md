# Agent instructions

Generic working rules, reusable as they are in any repository.
**Read `.agents/project.md` before any task**: it holds what is specific to this one (overview, commands, rules,
known failures). On a conflict, it wins.

A folder may have its own `AGENTS.md`: read it before editing there.

## Work

- Change what the task needs, nothing more. Match the style around you.
- Behaviour changes come with a test: as few as protect the behaviour. Extend an existing one before adding one, test
  what is seen from outside (not the wiring or private structure), no wall-clock limits, and drop the scaffolding
  written while searching.
- Architecture boundaries (layers, allowed dependencies) are decisions: ask before loosening one.
- Update the documentation that describes what you changed.
- Comments are short and say what a thing is for.

## Safety

- Keep secrets out of files and logs.
- Local data and generated files are neither edited by hand nor committed.
- Stop only the processes you started. Commit or push only when asked.

## Economy

- Search before reading; read the matching section, not whole long files.
- Skip build output, dependencies, lock files and binaries.
- Run the narrowest check while editing, the wider ones at the end.

## Done

Checks run and their result stated, including what failed or was not checked.

## Skills

Procedures in `.agents/skills/<name>/SKILL.md`: read the one that matches the task before starting.

| Skill | When |
| --- | --- |
| `verify` | before reporting work as done |
| `fix-bug` | something behaves wrongly |
| `clean-tests` | tests are too many, slow, flaky or repetitive |
| `add-by-example` | a new item of a family that already exists (rule, route, plugin, component…) |
| `change-contract` | an API, a data format or a schema that several parts rely on |

The project's own skills are listed in `.agents/project.md`.
