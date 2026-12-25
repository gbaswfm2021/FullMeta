# Working in FullMeta

For unfamiliar code or changes to a shared interface, start with [Knowledge Graph](.knowledge-graph/README.md). Find the declaring component, check its consumers and inspect the relevant source before editing. After a structural change, compare the affected links and test the affected behavior.

- Follow the [document resolution rules](README.md). Keep shared code independent of specific Methods, Tasks and collection names.
- Treat `name.module`, `name.method` or `name.task` and its optional sibling `.name/` as a pair. Use Workspace for moves and renames that need reference updates.
- Put temporary work under `.scratch/`. Keep research data and generated results out of unrelated changes.

The [FullMeta skill source](.development/plugins/fullmeta/skills/fullmeta/SKILL.md) covers both Workspace operations and code navigation.

## Component skills

For a trusted `name.module`, `name.method` or `name.task`, put optional agent instructions in `.name/SKILL.md`. Use YAML frontmatter with a short `name` and a `description` that explains when to use the skill. See [.knowledge-graph/SKILL.md](.knowledge-graph/SKILL.md) for an example. Review incoming skills before placing a component in a trusted checkout.

Metadata sync maintains relative links in the document's own folder under `.agents/skills/name` and `.claude/skills/name`. These links are generated. Edit the source beside the component. Keep the two project-wide `fullmeta` links to the plugin skill when packaging the checkout.

Run `python3 -IB .metadata/metadata.py sync` from the FullMeta root to refresh discovery after manual changes. Start the agent in the intended checkout. When connecting over SSH from a different workspace, read the remote AGENTS.md and relevant component skills explicitly.

## Reuse shared code

Before adding a control or duplicating behavior, use [Check factorization](.knowledge-graph/README.md#check-factorization) with the relevant declaration, such as `x-fullmeta-widgets` for UI. Reuse a suitable public entry, extend it when the behavior is common, or add a new one when there is a distinct reusable contract. Keep local behavior with its consumer. After editing, repeat the check and test the affected consumers. Review evidence instead of minimizing a count.
