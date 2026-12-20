# Plan: what is left to keep Worker startup cheap

How startup works and what to keep off it: `docs/CONCEPTS.md` §10, "Worker startup". Left to do:

1. **Plugins** (rocketflare-plugins, rocketflare-commercial-plugins): move analytics' cube router and tools, sso's SAML routes and
   sites' engine behind loaders and `lazyHandler`.
2. **Kit**: make `banMode` default to `'fail'` (`packages/kit-tools/src/deploy/worker-build-report.mjs`), once no published plugin
   loads a banned library at startup.
3. **Kit**: run `pnpm startup --cloud` under both module registries. Set `new_module_registry` in both tomls when its median and
   maximum are no worse than the legacy registry's. Test invalid import attributes, and `require()` of a module with a top-level
   await, at that point. Never pin `legacy_module_registry` to postpone this.
