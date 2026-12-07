# Releasing PlinyCode

Desktop uses a separate release track: see [Desktop releases](#desktop-releases).

PlinyCode is not on the VS Code Marketplace or Open VSX. It updates itself from **GitHub Releases**:
<https://github.com/lgiaccar/PlinyCode/releases>. That needs no login or setup, and works on Windows, macOS, Linux
and Remote-SSH hosts.

In Claude Code, the `/release` skill walks through the steps below. The `/prerelease` skill ticks the `-test.N`
version on a PR branch and publishes pre-releases (see [Testing a release before users get it](#testing-a-release-before-users-get-it)).
To try a PR without publishing anything, install the build its CI attaches (see
[Installing a pull request's build](#installing-a-pull-requests-build)).

> **The repository is public**, so GitHub releases (and the `.vsix` files) can be downloaded by anyone.

## What a release contains

The editor and CLI have separate release tracks. The editor uses `release_<version>`
and owns the repository's latest release / `latest.json`. The CLI uses `cli-v<version>`
and is always published with `--latest=false`; see [Publishing CLI downloads](#publishing-cli-downloads).

**GitHub:** a release tagged `release_<version>` (e.g. `release_0.1.3`), whose description is the release notes.
It has two assets:

- `PlinyCode-<version>.vsix`
- `latest.json`, with URLs pinned to that release's tag:

  ```json
  {
  	"product": "plinycode",
  	"version": "0.1.3",
  	"vsix": "https://github.com/lgiaccar/PlinyCode/releases/download/release_0.1.3/PlinyCode-0.1.3.vsix",
  	"sha256": "<lowercase hex sha256 of the .vsix>",
  	"notes": "https://github.com/lgiaccar/PlinyCode/releases/tag/release_0.1.3",
  	"releasedAt": "2026-09-24"
  }
  ```

The updater fetches `https://github.com/lgiaccar/PlinyCode/releases/latest/download/latest.json`, which GitHub
always serves from the newest published (non-draft, non-prerelease) release. Until an official release exists,
that URL answers 404.

Never edit a `latest.json` by hand; `bun run release:publish` writes it.

## How auto-update works

The code is in `apps/vscode/src/hosts/vscode/auto-update/`. `release-remote.ts` talks to GitHub,
`release-manifest.ts` parses `latest.json` and checks downloads, and `AutoUpdater.ts` runs the checks, install and
prompts.

1. About 30 seconds after startup, and every 6 hours after that, the extension reads:
   - **The official release:** `latest.json` from `plinycode.updates.url` (empty means the default URL).
   - **GitHub pre-releases**, only with `plinycode.updates.prerelease` on (see
     [Official releases and pre-releases](#official-releases-and-pre-releases)).

   Requests use the extension's shared `fetch`, which honours proxy settings and retries certificate failures
   with the bundled Synopsys CAs. The manifest may only point at `https` URLs on the same host.
2. It picks the newest version found (the official release wins a tie). If that version is newer than the running
   one, it downloads the `.vsix` into its own storage and checks the sha256. It then installs it and offers
   **Reload Now** and **Release Notes**.
3. If a check fails, it tries again at the next one.

Automatic checks show nothing unless there is an update. **PlinyCode: Check for Updates** in the Command Palette,
or the **Check for Updates** button in PlinyCode's **Settings → About**, always reports a result: an update, "up to date" (with the newest version on GitHub when that is older than the
running one), "no release published yet", or why GitHub couldn't be reached.

| Setting                        | Default                                                                      | Meaning                                                       |
| ------------------------------ | ---------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `plinycode.updates.enabled`    | `true`                                                                       | Check and install automatically.                              |
| `plinycode.updates.prerelease` | `false`                                                                      | Also install `-test.N` pre-releases (developers and testers). |
| `plinycode.updates.url`        | `https://github.com/lgiaccar/PlinyCode/releases/latest/download/latest.json` | `latest.json` of the newest official release.                 |

### Official releases and pre-releases

By default an editor gets **official releases only** (`0.1.3`, `0.1.4`, …): `/releases/latest` never serves a
pre-release, so a `-test.N` build can't replace an official install.

Developers and testers turn on **Install pre-releases** in PlinyCode's **Settings → About**, or tick
`plinycode.updates.prerelease` in VS Code's Settings. Both control the same user setting, so it persists across
restarts (and follows Settings Sync). With it on, the updater also reads
`https://github.com/lgiaccar/PlinyCode/releases.atom`, tries the newest five `release_*` versions in order, and
offers the first whose `latest.json` exists. Turning it on checks immediately and reports the result. When
**Check for Updates** finds no official release, it offers **Include Pre-releases**, which turns the setting on.

- **Pre-releases and releases share one track.** `0.1.4-test.1` < `0.1.4-test.2` < `0.1.4` < `0.1.5-test.1`, so a
  tester moves to each official release automatically when it ships, then on to the next pre-release.
- **Turning it off never downgrades.** An editor on `0.1.4-test.2` stays there until `0.1.4` (or later) ships, then
  follows official releases only.
- **The feed, not `api.github.com`.** GitHub's API allows 60 anonymous requests an hour per IP address, and one
  office behind one proxy address uses that up; the feed on github.com has no such limit. If the feed can't be
  read, the updater still installs official releases.

**Limits:**
- The updater only installs versions that are **newer** than the running one. It never downgrades.
- **0.1.3** is the first release with the updater. Users on 0.1.2 or earlier install it by hand once.
- **0.1.0** used a different extension ID (`synopsys-plinycode.claude-dev`; later releases are
  `synopsys-plinycode.plinycode-dev`), so VS Code keeps both installed side by side, and they clash over the same
  commands. On startup, PlinyCode uninstalls the old `claude-dev` build if it finds it, then offers a reload
  (`legacy-extension.ts`).

## One-time setup for users

1. Download `PlinyCode-<version>.vsix` from the newest [GitHub release](https://github.com/lgiaccar/PlinyCode/releases).
2. Install it: **Extensions → ⋯ → Install from VSIX…**, then reload the window. If you still have PlinyCode
   0.1.0, it's removed automatically; reload again when asked.

That's all; later releases install themselves.

## Publishing a release

Run these from the repo root unless noted. `/release` in Claude Code does the same.

**Once per machine:** run `gh auth login` with an account that can create releases on `lgiaccar/PlinyCode`.

1. **Branch.** Create `lgiaccar/release_<major>_<minor>_<patch>` from the up-to-date `stage` branch, with a
   clean working tree.
2. **Bump the version.** Set `version` in `apps/vscode/package.json`, then run `bun install` so the `plinycode-dev`
   entry in `bun.lock` matches. The diff should be two lines.
   Review and update the [public repository information](#public-repository-information-on-every-release) before
   tagging. Keep those documentation changes separate from the two-line version bump.
3. **Build and test.**
   ```sh
   bun install
   bun run build:sdk
   bun run types
   bun -F plinycode-dev test:unit
   ```
4. **Commit and tag.** Commit as `Release <version>: bump extension version.`, then tag and push:
   ```sh
   git tag release_<version>
   git push origin <release branch> release_<version>
   ```
   The GitHub release is created from this tag, and publish refuses to run unless the tag is on `origin` and
   points at `HEAD`.
5. **Package.**
   ```sh
   cd apps/vscode
   bun run release:package
   ```
   This runs the production build (`vscode:prepublish`) and writes
   `apps/vscode/dist/release/<version>/PlinyCode-<version>.vsix`, packaged with `README.marketplace.md`.
   It checks that the backend registers every declared RPC service and every service requested by the
   webview. Both packaging and publish preflight inspect the actual VSIX: a fresh webview paired with an
   older `dist/extension.js` is rejected. Always rebuild both bundles; do not copy a backend from an older release.
6. **Write the release notes** in `apps/vscode/dist/release/<version>/README.md`. Follow
   `.claude/skills/release/release-notes-template.md`: what changed for users since the last release (from
   `git log release_<previous>..HEAD`), any upgrade steps, and build info. They become the GitHub release
   description.
7. **Smoke test.** Install the `.vsix` in VS Code and in Cursor (**Install from VSIX…**), reload, and send one
   message through the Pliny gateway.
8. **Publish.**
   ```sh
   cd apps/vscode
   bun run release:publish -- --dry-run   # runs every check, publishes nothing
   bun run release:publish
   ```
   All checks run before anything is published: `gh` is logged in, the tag is on `origin` and points at `HEAD`,
   no GitHub release exists for the tag yet, and the version is newer than the published one. Then the release
   is created as a draft, both assets are uploaded, and only then is it published and marked latest, so users
   never see a half-uploaded release. The script then checks that the `latest.json` URL serves the new version.

   `--force` allows a version that isn't newer, or a tag that isn't `HEAD`.
9. **Open the PR** for the release branch as usual.
10. **Verify.** On a machine running the previous version, run **PlinyCode: Check for Updates**. Complete the public repository information checks below as part of every release.

## Public repository information on every release

Review the GitHub repository information whenever publishing a version, including a pre-release. An official
release refreshes the stable version and highlights; a pre-release must remain clearly labeled as a test build
and must not replace the latest stable release in the public overview.

Before committing and tagging the release:

- Review `README.md`: update the release highlights, feature overview, installation and configuration details,
  requirements, and links against the changes actually shipping. Keep it concise and link to the feature guides.
- Update `apps/vscode/README.marketplace.md` and keep `apps/vscode/README.md` aligned. The packaging script
  includes the marketplace README in the VSIX, so these changes must precede packaging and tagging.
- Use release notes and the source selected for the release as evidence. Describe user-visible behavior; do not advertise
  unmerged work or turn model routing or configurable approvals into broader guarantees.
- Run `bun run check:docs` and review the diff. Check the rendered GitHub README after the PR is merged.

After successful publication:

- Confirm the GitHub **About** description, homepage and topics still represent the product; update them when
  needed. Keep the description independent of patch numbers and point the homepage to
  `https://github.com/lgiaccar/PlinyCode/releases/latest`.
- Inspect the current settings with
  `gh repo view lgiaccar/PlinyCode --json description,homepageUrl,repositoryTopics,defaultBranchRef`.
  Use `gh repo edit` for description, homepage and topic changes; preserve unrelated topics.
- Ensure the README changes reach the repository's default branch through the release PR, following the user's
  merge authorization and repository checks. A published tag alone does not update the repository landing page.
- Verify the public repository page, its release links and the latest stable manifest. Report any outstanding
  documentation PR or repository-settings permission failure; do not declare the information refresh complete
  while it exists only on a local or unmerged branch.

For a pre-release, update the packaged information for that build and review the public stable overview for
accuracy, while keeping test-only features identified as such. Do not announce the pre-release as the latest
stable release. A version tick that is not published does not require changing GitHub repository metadata.

## Testing a release before users get it

GitHub's `/releases/latest` never serves a **pre-release**, so a pre-release reaches only the editors that turned
on **Install pre-releases** (`plinycode.updates.prerelease`; see
[Official releases and pre-releases](#official-releases-and-pre-releases)).

### Pre-release version convention

Pre-releases are numbered `<next release>-test.<N>` and tagged `release_<version>`:

| Build | Version | Tag |
| --- | --- | --- |
| first pre-release of 0.1.3 | `0.1.3-test.1` | `release_0.1.3-test.1` |
| each later one | `0.1.3-test.2`, `0.1.3-test.3`, … | `release_0.1.3-test.3` |
| the release | `0.1.3` | `release_0.1.3` |
| first pre-release of the next one | `0.1.4-test.1` | `release_0.1.4-test.1` |

- **Always `test`.** The updater compares the text after `-` alphabetically, so a different word can sort below
  a build testers already have: `0.1.3-dev.9` and `0.1.3-rc.1` are both *older* than `0.1.3-test.2`, and an
  editor on `test.2` would never update to them.
- **Tick `N` by one for every pre-release**, and never reuse a number, even after deleting a pre-release: an
  editor that installed it keeps that version. The number is compared numerically, so `test.10` follows `test.9`.
- **The release itself sorts above all its pre-releases**, so testers move to `0.1.3` automatically once it ships,
  and `0.1.4-test.1` sorts above `0.1.3`.

1. On a throwaway branch, set a pre-release version such as `0.1.3-test.2`, commit, then tag and push only the
   tag: `git tag release_0.1.3-test.2 && git push origin release_0.1.3-test.2`. Pre-release versions sort below
   the real `0.1.3`, so testers move to the real release automatically once it ships.
2. `bun run release:package`, write the notes, then `bun run release:publish -- --prerelease`. This marks the
   GitHub release as a pre-release, leaves it unmarked as latest, and checks that
   `/releases/latest` still serves the current release.
3. Editors with **Install pre-releases** on install it at their next check, or straight away on
   **PlinyCode: Check for Updates**. To test without touching your own install, use a separate profile:
   `code --user-data-dir <tmp>/user-data --extensions-dir <tmp>/extensions`. Install the older build there, put
   `"plinycode.updates.prerelease": true` in `<tmp>/user-data/User/settings.json`, and start it. About 30 s later,
   `code --user-data-dir … --extensions-dir … --list-extensions --show-versions` shows the new version.
4. A throwaway pre-release can be deleted afterwards, with its tag:
   `gh release delete release_0.1.3-test.2 --repo lgiaccar/PlinyCode --cleanup-tag`, then
   `git tag -d release_0.1.3-test.2`.

## Installing a pull request's build

Every PR that changes the extension (the paths `ext-vscode-test-e2e` watches, including `sdk/packages/**`) gets an
installable build without publishing a pre-release. The `e2e (ubuntu)` job packages the extension with the same
`vsce package` production build as `release:package` (only the README differs) and attaches it to the workflow run as
`PlinyCode-<version>-pr<number>.vsix`, kept for 14 days. `<version>` is whatever `apps/vscode/package.json` says on
the branch, so a PR that didn't tick the version carries the same number as the last pre-release.

1. Open the PR's **Checks** tab, pick the `ext-vscode-test-e2e` run and scroll to its **Artifacts** (the `e2e (ubuntu)`
   job's summary links straight to the file). You need to be signed in to GitHub to download it.
2. GitHub delivers the artifact as a `.zip`; unzip it to get the `.vsix`.
3. Install it: **Extensions → ⋯ → Install from VSIX…**, then reload the window.
4. Turn off `plinycode.updates.enabled` while you test it. Otherwise the updater replaces the PR build with any newer
   published release or pre-release (it only ever installs a higher version than the running one).

The artifact is uploaded even when an e2e test failed, so check the PR's checks before relying on it. Pushes to
`stage` and `master` attach no build; those are published through the release steps above.

## Publishing CLI downloads

The CLI version is `apps/cli/package.json`'s version. Its archives are
`PlinyCode-CLI-<version>-windows-x64.zip` and
`PlinyCode-CLI-<version>-linux-x64.tar.gz`, with a shared `SHA256SUMS` and `INSTALL.md`.
The archives also contain per-file checksums, licenses, examples and installation
instructions. CLI releases do not upload `latest.json` or change the editor's latest
release. CLI 0.1.2+ updates through `plinycode update`; older versions need one manual
download. Packages include `cli-package.json`, a stable launcher and per-file checksums.
Do not change update layout version 1 without planning a compatible launcher migration.

1. Start from current `stage` in a clean release worktree. Update the CLI package
   version and run `bun install` if it changes. Add user-facing notes at
   `apps/cli/releases/<version>.md`. Update `docs/cli-install.md` and the root README
   download links for the version being published; review the public repository
   information checklist above. The initial CLI version is `0.1.0`.
2. Open the PR and let `cli-test` finish. It builds on Windows and Ubuntu 22.04,
   checks source and bundles, creates native ZIP/tar.gz archives, then downloads,
   verifies and extracts them in fresh jobs with no source checkout or Node/Bun setup.
   Portable acceptance covers pipeline output, approvals, MCP, cancellation and
   paths with spaces/Unicode. Updater acceptance also runs an unpublished 0.0.0 baseline
   whose loopback feed is fixed at build time: update selection, failed/interrupted
   downloads, archive/checksum/startup rejection, simultaneous updates, stale-lock
   recovery, user-file preservation and offline rollback. Never publish the fixture
   bundle; release package verification rejects its URL and version. `Verify release assets` verifies both archive hashes
   and prepares the combined checksum manifest and installation guide without publishing.
3. After all checks pass and publication is authorized, tag the exact tested commit:

   ```sh
   git tag cli-v0.1.0
   git push origin cli-v0.1.0
   ```

   Substitute the new version for future releases. Never move or reuse a published tag.
4. `cli-release` verifies that the tag matches the CLI version and checked-out SHA,
   then runs the reusable `cli-test` workflow again. Publication requires every
   source, bundled and downloaded-package check to pass. It verifies both archive
   hashes, creates a draft with all four assets, and publishes only after uploads
   finish. A failed upload leaves a draft; inspect it before retrying. Existing
   releases are never overwritten automatically. A version with a prerelease suffix
   is published as a GitHub prerelease.
5. Verify anonymous archive downloads against `SHA256SUMS`, follow the attached
   installation guide, and verify the repository's latest release is still the
   editor release. Link the CLI release from the PR. Merge the documentation changes
   only with merge authorization; until then, the default-branch README refresh is pending.

Local preparation (native host required): `bun -F @plinycode/cli package`,
`bun apps/cli/scripts/verify-package.ts`, then `bun -F @plinycode/cli archive`.
Archives and sidecar hashes are written to `apps/cli/dist/release/`. The publication
workflow does not use local developer artifacts.

## Pulling a bad release

The updater never downgrades, so the fix is always a new, higher version (for example 0.1.4 to replace a broken
0.1.3).

To stop the bad release reaching more people while you fix it, edit the release on GitHub and tick **Set as a
pre-release**. `/releases/latest` then falls back to the previous release. Editors with pre-releases on would
still see it, so also delete the release's `latest.json` asset; the updater skips releases without one. The same
step pulls a bad pre-release.

Users who already updated can install the previous `.vsix` by hand. Publishing the fix makes it the latest
release again.

## Desktop releases

Desktop versions live in `apps/desktop/package.json`; do not bump the extension or CLI.
Publish only after `desktop-test` passes on the exact release commit: Windows installer
acceptance, browser fixtures, and Ubuntu 22.04/24.04 DEB/AppImage acceptance.
For an upgrade test on a clean Windows account, run
`apps/desktop/tests/installer.ps1 -Installer <new.exe> -PreviousInstaller <old.exe>`.
It saves a real conversation using a local gateway fixture before replacing the app,
then verifies the upgraded engine can continue it. It refuses to replace a user's existing install.
Alternatively dispatch `desktop-test` with `previous-installer-run` set to a successful
earlier run that still has its Windows installer artifact. This runs the Windows tests
and the same upgrade check on a clean CI runner; normal PR checks do not depend on old artifacts.

### Publishing is automatic

To release Desktop, merge a PR to `stage` that bumps `apps/desktop/package.json` and adds
`apps/desktop/releases/<version>.md`. When `desktop-test` passes on that push, the
`desktop-release` workflow (`.github/workflows/desktop-release.yml`) publishes it from the
installers that run built and tested; nothing is rebuilt. It:

1. Accepts only a green `desktop-test` run for a push to `stage` (a manual run also accepts one
   started by hand on `stage`), and checks out that run's commit.
2. Does nothing when `desktop-v<version>` is already released, so later pushes without a version
   bump are no-ops, and fails when the release notes file is missing.
3. Downloads `PlinyCode-Desktop-Windows-x64` and `PlinyCode-Desktop-ubuntu-22.04-x64`, and checks
   each EXE, DEB and AppImage against the size and SHA-512 in `latest.yml` / `latest-linux.yml`
   from the same run. Metadata and binaries from different builds are never paired.
4. Writes `SHA256SUMS` over those files, attaches `docs/desktop-install.md` as `INSTALL.md`,
   and creates a draft release tagged `desktop-v<version>` at the tested commit with
   `--latest=false`.
5. Publishes the draft only if every asset uploaded, still with `--latest=false`, then checks that
   the tag points at the tested commit and that the editor's latest release did not change.

The logic is in `apps/desktop/scripts/release-assets.ts` (tested by `apps/desktop/tests/release.test.ts`).
To publish from a specific earlier run, for example after fixing a failed publication, dispatch
`desktop-release` with `run-id` set to that green `desktop-test` run. When GitHub never starts
`desktop-test` for the push (the run stays queued with no jobs), dispatch `desktop-test` on `stage`
and then `desktop-release` with that run's ID: a manual `desktop-release` also accepts a green
`desktop-test` run started by hand on `stage`. A failed publication leaves at
most an unpublished draft; delete it before retrying. Afterwards, follow the public repository
information review above, including download links and About metadata.

Desktop 0.1.2+ discovers stable `desktop-v*` releases independently of the editor latest
release. It checks automatically, downloads only on request, verifies SHA-512, and
installs only on explicit action while idle. Do not publish Desktop update metadata
on the extension release. Users on 0.1.0/0.1.1 need one manual installation.

Windows CI additionally builds an unpublished `0.0.0` baseline with a compile-time
loopback feed for the real updater test. It rejects a corrupt download, downloads
the real candidate, invokes NSIS from the application and checks the saved
conversation after replacement. That baseline and its metadata must never be published.

## Troubleshooting

- **"Could not check GitHub for updates: …":** the request failed; the message gives the reason (proxy,
  certificate, timeout, HTTP error). Check that `github.com` is reachable from the editor.
- **"No official PlinyCode release is published on GitHub yet":** `/releases/latest` has nothing to serve,
  because every release is a pre-release (or has no `latest.json`). Publish an official release, or choose
  **Include Pre-releases**.
- **"Up to date", but you expected an update:** the message names the newest version on GitHub. If it is older
  than yours, the build you're running was never published as a release.
- **An update never arrives:** open **Output → PlinyCode** and look for `[AutoUpdate]` lines.
- **The "Reload" prompt comes back after reloading:** the install didn't take effect. Install the `.vsix` by
  hand, and report it.
- **`release:publish` says the tag isn't on origin, or isn't `HEAD`:** push the tag, or check out the tagged
  commit and package again.
