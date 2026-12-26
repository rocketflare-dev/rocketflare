# Replanting a 0.x app onto 1.x

`kit:upgrade` does not take a 0.x app to 1.x. The app is replanted: a fresh 1.x tree on a branch of its own
repository, with its code, settings and migrations carried in.

**The replant is frozen at kit 1.19.0**, the last release that carries its tool. Run it from there, whatever
the newest release is:

```bash
git clone --branch 1.19.0 <the kit's repository> kit-1.19.0
cd kit-1.19.0 && pnpm install
node scripts/replant.mjs check <path to the app>
```

Then open Claude Code in `kit-1.19.0` and run `/rf-replant <path to the app>`. The full guide is this same file
[at 1.19.0](https://github.com/rocketflare-dev/rocketflare/blob/1.19.0/docs/REPLANT.md): what it costs, the order
of the work, the database step, and what is not verified.

The app lands on 1.19.0. From there it takes later releases with `pnpm kit:upgrade` (`/rf-upgrade`).
