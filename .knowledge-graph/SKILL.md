---
name: knowledge-graph
description: Trace FullMeta file dependencies, callers, shared implementations and declaration ownership. Use for impact analysis, UI audits and refactoring checks.
---

# Explore FullMeta dependencies

Work in the checkout identified by the user. Read `.knowledge-graph/README.md` there for the supported queries. For an unfamiliar component, start with its declaring document. Query its consumers, then follow the particular file pairs or resolved calls that affect the change.

In Workspace, open the folder's `.metadata.task` with the knowledge-graph badge. Use Folder focus for physical layout and Declaration focus for ownership. Click a box or arrow, promote the lower diagram for more detail, and use Back to return.

Check source imports and public exports before recommending extraction. A helper can already be shared appropriately. Distinguish ID matches, declarations, imports and resolved calls. After a change, compare the same query against a current index and verify behavior separately.

For reuse and duplication, run Check factorization with the relevant folder and declaration before and after the change. See README.md for the CLI and Query examples. Verify matches in authored source. Declared reuse is informational.

For size questions, use Code size or the code_size Query table documented in README.md. Report the exact focus and check skipped files. Compare independently collected counts outside Knowledge Graph only when requested. Line counts include comments.
