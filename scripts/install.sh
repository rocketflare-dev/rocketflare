#!/usr/bin/env bash
# Canonical file: scripts/install.sh in https://github.com/rocketflare-dev/rocketflare — a byte
# copy is served from https://rocketflare.dev/install.sh. It does nothing the README's clone path
# does not: clone, detach the kit's history (packages/kit-tools/bin/detach.sh) (README / .claude/skills/rf-adapt/adapting.md §0), then hand over to
# packages/kit-tools/bin/bootstrap.sh. No sudo, no version-manager downloads, no writes outside the target dir.
#
#   curl -fsSL https://rocketflare.dev/install.sh | bash -s -- [dir] [bootstrap options]
#
# Default dir: rocketflare-app. Piped through `bash -s`, stdin is the script, so the interactive
# bootstrap is re-attached to /dev/tty when there is one; otherwise it runs --no-dev --yes.
set -euo pipefail

# Wrapped in a function so bash parses the WHOLE file before running anything: piped through
# `bash -s`, a child that reads stdin would otherwise swallow the rest of the script.
main() {
REPO="https://github.com/rocketflare-dev/rocketflare.git"
DIR="rocketflare-app"
if [ $# -gt 0 ] && [ "${1#-}" = "$1" ]; then DIR="$1"; shift; fi

[ "${EUID:-$(id -u)}" -ne 0 ] || { echo "install: refusing to run as root — run as your own user" >&2; exit 3; }
command -v git >/dev/null 2>&1 || { echo "install: git is required (xcode-select --install / apt install git)" >&2; exit 3; }
if [ -e "$DIR" ] && [ -n "$(ls -A "$DIR" 2>/dev/null)" ]; then
  echo "install: $DIR exists and is not empty — pick another directory: bash -s -- <dir>" >&2; exit 3
fi

# The newest release tag (X.Y.Z), never `main`, which holds unreleased work. Asked of the repository,
# so no copy of this file has to change when the kit releases.
VERSION="$(git ls-remote --tags --refs "$REPO" | sed -nE 's#.*refs/tags/([0-9]+\.[0-9]+\.[0-9]+)$#\1#p' \
  | sort -t. -k1,1n -k2,2n -k3,3n | tail -n 1)"
[ -n "$VERSION" ] || { echo "install: no release found at $REPO" >&2; exit 1; }
echo "Cloning Rocketflare $VERSION into $DIR …"
git -c advice.detachedHead=false clone --depth 1 --branch "$VERSION" "$REPO" "$DIR"
cd "$DIR"
# Your history starts here (README / .claude/skills/rf-adapt/adapting.md §0). `packages/kit-tools/bin/detach.sh` records the kit
# commit in `.rocketflare.json` and the first commit's message, then replaces the history with one
# commit. It is the same script `/rf-start` and `/rf-setup` run, so every path detaches alike.
# The tooling's place: kit-tools' bin/ from 1.0, scripts/ in an earlier release.
TOOLS=packages/kit-tools/bin
[ -f "$TOOLS/detach.sh" ] || TOOLS=scripts
BOOTSTRAP="$TOOLS/bootstrap.sh"
bash "$TOOLS/detach.sh"

# Opened, not only tested: with no terminal (CI, a container) it is readable and cannot be opened.
if (: </dev/tty) 2>/dev/null; then
  exec bash "$BOOTSTRAP" ${1+"$@"} </dev/tty
fi
bash "$BOOTSTRAP" --no-dev --yes ${1+"$@"} </dev/null
echo
echo "Next, in $DIR:"
echo "  pnpm dev                      # then http://localhost:3000/login?as=owner@example.test"
echo "  pnpm cli login --server http://localhost:3000"
}

main ${1+"$@"}
