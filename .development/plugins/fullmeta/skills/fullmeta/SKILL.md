---
name: fullmeta
description: Use FullMeta Workspace to inspect, edit, validate or run Tasks, or use FullMeta Knowledge Graph to trace dependencies and plan or verify changes to Modules, Methods and shared UI.
---

# FullMeta

Use the installation and document the user identified. When working remotely, run repository commands in that checkout. A browser connected through a tunnel can show a different installation from the local source tree.

## Work with a document

- Reuse the relevant Workspace or editor tab. Preserve unsaved drafts and running operations. In Folder contents, the filename opens the first interpreter. A badge selects a specific interpreter.
- Inspect the actions advertised by the current document. Use its supported tools or visible controls. Recheck the available actions after navigating or changing interpreters.
- Use the selected Method's declared inputs, validation and operations. Respect revision and source checks. If a revision is stale, inspect the current state before retrying.
- Before starting a long operation, check whether it is already running. Verify progress and results in FullMeta. Report what completed and which outputs, if any, you verified.

## Work with the code

Read `AGENTS.md` and `.knowledge-graph/README.md` at the target FullMeta root, including over SSH. For unfamiliar code, begin with the affected component or declaration. Trace consumers through Knowledge Graph, then inspect the relevant source and tests. Use the guide's read-only queries when a diagram is too broad.

Follow the document's interpreter, dependency and extension declarations. Keep shared behavior independent of Method names and directory locations. After a structural change, recheck affected dependencies against a current index and verify the behavior in the affected views.

For UI or reuse work, compare Knowledge Graph's Check factorization report before and after editing. Follow the checkout's .knowledge-graph/README.md for command-line queries and confirm candidate matches against source and behavior.
