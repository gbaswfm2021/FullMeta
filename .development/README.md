# FullMeta development tools

Run commands from the FullMeta root with Node.js and Python available.

- Check the frontend in an isolated source tree with `python3 -IB .development/components/build-components.py --check`.
- Omit the check flag to publish compiled browser assets next to their JSX sources.
- Build the server with `node .kernel/build-kernel-server.mjs` after fetching the locked Cargo dependencies.
- Use `python3 -IB .metadata/metadata.py sync` to refresh the index.

The frontend tools use the dependencies in .development/node_modules. Testing dependencies live under testing/. The browser test runtime lives under .runtime/.
