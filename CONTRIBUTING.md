# Contributing to FullMeta

Jensen Li (@gbaswfm2021) reviews contributions and decides what enters the official repository and each release. Work in your own fork of [FullMeta](https://github.com/gbaswfm2021/FullMeta). No write access to the upstream repository is needed.

| Contributor | Methods under `collections/research/` | Associated folders |
| --- | --- | --- |
| Yuee (@yuee2026-beep) | `fem.method`, `optimizer.method`, `rcwa.method` | `.fem/`, `.optimizer/`, `.rcwa/` |
| Armin (@arminhgh) | `raytracing.method`, `raytracing3d.method`, `rcwa.method` | `.raytracing/`, `.raytracing3d/`, `.rcwa/` |

For RCWA changes, start from [the public RCWA source](collections/research/.rcwa/) and [its method](collections/research/rcwa.method). Yuee and Armin can both submit changes here. Keep unpublished work and private project data out of forks and pull requests.

1. Sync your fork with upstream main. Create a branch for one change.
2. Edit the relevant method and its associated files. Coordinate shared platform, runtime authorization or release changes with Jensen separately.
3. Test the change. Review your diff before pushing to your fork. Never publish private projects, research data, credentials, build output or local paths.
4. Open a pull request against `gbaswfm2021/FullMeta:main`. Explain the change and how you tested it.
5. Jensen inspects the diff, tests as needed, and approves or requests changes. Only Jensen merges and publishes releases.

The folder report is advisory. It cannot approve, merge, or publish anything.
