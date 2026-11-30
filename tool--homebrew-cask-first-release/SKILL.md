---
name: tool--homebrew-cask-first-release
description: >-
  Publish a macOS app as a Homebrew Cask for the first time, for any build system
  (Tauri, Electron, Xcode, plain .app), without a paid Apple Developer account:
  ad hoc sign the bundle, package it, create a personal tap, create a tap token,
  and add a tag-driven GitHub Actions workflow that publishes the release and
  rewrites the cask. Use when asked to "make the app brew installable", "set up a
  Homebrew tap", "publish the first release", or "ship a dmg users install with
  brew".
---

# First Homebrew Cask Release

Takes any macOS app that has never been distributed and makes one command work
for users: `brew install --cask <owner>/<tap>/<token>`. No paid Apple Developer
account is required; the app is ad hoc signed instead of notarized.

Two facts drive the whole procedure.

**Homebrew never asks GitHub for the latest release.** A cask is a Ruby file in a
git repository (the tap) that names one edition: `version`, `sha256`, and a `url`
that interpolates the version. Whatever that file says is what users get.

**Two writes deliver a release.** One writes the release asset into the app repo;
the other rewrites the cask in the tap. Publishing the asset alone changes nothing
for users.

## Mandatory Trigger

Invoke this skill when the user asks for any of:

- "make the app installable with brew" / "set up Homebrew distribution"
- "create a tap" / "publish the first release" / "ship a dmg via brew"
- porting this distribution setup to a different macOS project
- diagnosing why `brew install --cask` fails on a non-notarized app

## Step 0: Discover The Project

Read these out of the repository before writing anything. Guessing here is what
produces a broken cask later.

| Question | Where to look |
| --- | --- |
| App name and bundle id | `tauri.conf.json`, `electron-builder.yml`, `Info.plist`, `app.json` |
| Build system | `Cargo.toml` + `tauri.conf.json` (Tauri), `electron-builder` (Electron), `*.xcodeproj` (Xcode) |
| Architecture | `uname -m` locally; a cross-compiled helper decides the floor |
| Embedded helpers | `bundle.externalBin`, `extraResources`, `Frameworks/`, helper binaries |
| Version file | whichever file ends up in `Info.plist` (Tauri: `tauri.conf.json`) |
| Release build command | `package.json` scripts, `Makefile`, `README` |

Build and sign commands per build system:

```bash
# Tauri: build the app only, never the dmg yet
npx tauri build --bundles app --no-sign

# Electron: electron-builder emits the .app under dist/mac-arm64
npx electron-builder --mac --dir

# Xcode
CODE_SIGN_IDENTITY="" CODE_SIGNING_REQUIRED=NO xcodebuild -scheme MyApp -configuration Release
```

## Step 1: Fill In The Values

Everything later substitutes into this table. Write it down and reuse it.

| Value | Meaning | Example |
| --- | --- | --- |
| App repo | source of the app | `owner/app` |
| Tap repo | must be `homebrew-<suffix>` | `owner/homebrew-tap` |
| Tap name | `<owner>/<suffix>`, prefix stripped | `owner/tap` |
| Cask token | cask filename without `.rb` | `my-app` |
| App bundle | name of the `.app` | `My App.app` |
| Asset stem | dmg name with dots, not spaces | `My.App` |
| Arch | `aarch64` if arm64 only, else both | `aarch64` |
| Version file | the one the workflow checks | `tauri.conf.json` |

The `homebrew-` prefix is mandatory: Homebrew clones
`https://github.com/<owner>/homebrew-<suffix>`, so a repo named `homebrew-tap` is
addressed as `owner/tap`.

## Step 2: Make The Bundle Signable

macOS applies two independent checks, and they fail differently.

- The Kernel checks the Signature before it starts a Binary. An arm64 Binary with
  no valid Signature does not start at all.
- Gatekeeper checks the Quarantine Attribute at first launch. A quarantined app
  without a Notarization Ticket is blocked with a dialog.

An ad hoc signature satisfies the first check. Only Notarization satisfies the
second, and that needs the paid account. So signing is a requirement, not a
formality: a linker-signed bundle fails `codesign --verify` and a downloaded copy
is reported as damaged.

Never let the build tool sign. Do not pass an empty signing-identity variable
either, because Tauri signs whatever it finds in `APPLE_SIGNING_IDENTITY` and an
empty value is still a set value, so the build tries to sign with an empty
identity and fails. Use the explicit no-sign switch.

Sign inside out: every nested executable first, then the bundle that contains it.

```bash
app="path/to/My App.app"

# each embedded helper is its own Mach-O executable and the bundle covers it
codesign --force --sign - "$app/Contents/MacOS/my-helper"
codesign --force --deep --sign - "$app"

# the Signature is the deliverable; stop when it does not verify
codesign --verify --deep --strict --verbose=2 "$app"
```

## Step 3: Package The Signed Bundle

Order matters. A one-shot build-and-package command embeds the bundle before any
later signing step can run, so the archive ships an unverifiable bundle. Sign
first, then create the archive.

```bash
staging="$(mktemp -d)"
cp -R "$app" "$staging/"
ln -s /Applications "$staging/Applications"
hdiutil create -volname "My App" -srcfolder "$staging" -ov -format UDZO "My.App_1.0.0_aarch64.dmg"

# a failed conversion leaves a ~512 byte stub with the right name
size="$(stat -f%z "My.App_1.0.0_aarch64.dmg")"
[ "$size" -ge 1048576 ] || { echo "truncated stub"; exit 1; }
hdiutil verify "My.App_1.0.0_aarch64.dmg"
shasum -a 256 "My.App_1.0.0_aarch64.dmg"
```

A `.zip` created with `ditto -c -k --sequesterRsrc --keepParent "$app" out.zip` is
acceptable when dmg creation is unavailable, for example inside a restricted CI
sandbox. The cask shape is the same.

Write the asset name with dots from the start. GitHub rewrites spaces to dots on
upload, and the cask URL must match the uploaded name exactly.

Recent macOS deprecates `hdiutil create`; the fallback is
`diskutil image create from --format UDZO --volumeName "My App" "$staging" out.dmg`.

## Step 4: Write The Cask

`Casks/<token>.rb` in the app repo is the source of truth. The workflow copies it
into the tap and rewrites the two value lines.

```ruby
cask "my-app" do
  version "1.0.0"
  sha256 "<sha256 of the archive>"

  url "https://github.com/owner/app/releases/download/v#{version}/My.App_#{version}_aarch64.dmg"
  name "My App"
  desc "What the app does"
  homepage "https://github.com/owner/app"

  depends_on arch: :arm64

  app "My App.app"

  caveats <<~EOS
    This build is ad hoc signed and not notarized. Clear the quarantine
    attribute before the first launch:

      xattr -cr "/Applications/My App.app"
  EOS
end
```

`depends_on arch: :arm64` stops an Intel machine from installing an arm64-only
build; drop it when both arches ship, and then the `url` needs `on_arm`/`on_intel`
blocks. The `url` interpolates `#{version}`, so only `version` and `sha256` change
between releases.

## Step 5: Create And Seed The Tap

The workflow clones the tap, so the tap must exist with at least one commit
before the first release: cloning an empty repository fails.

```bash
gh repo create owner/homebrew-tap --public --description "Homebrew tap"
base64 < Casks/my-app.rb | tr -d '\n' > /tmp/cask.b64
gh api -X PUT repos/owner/homebrew-tap/contents/Casks/my-app.rb \
  -f message="Add my-app 1.0.0" \
  -F content=@/tmp/cask.b64
```

The contents API creates the default branch on the first write, which is the only
way to seed a repository that has no commits.

## Step 6: Create The Tap Token

`GITHUB_TOKEN` is scoped to the repository that runs the workflow, so it cannot
write into the tap. A personal access token supplies the reach.

| Token type | Scope to grant | Reach |
| --- | --- | --- |
| Fine-grained | `Contents: Read and write` on the tap repo | One repository |
| Classic | `repo` | Every repository of the account |

A fine-grained token is the smaller credential. Store either one as a repository
secret named `HOMEBREW_TAP_TOKEN` in the app repo.

Test the token before storing it, because a secret is write-only and a wrong value
is invisible afterwards.

```bash
read -rsp "token: " TOKEN && echo
curl -s -o /dev/null -w '%{http_code}\n' -H "Authorization: Bearer $TOKEN" \
  https://api.github.com/repos/owner/homebrew-tap
gh secret set HOMEBREW_TAP_TOKEN --repo owner/app
```

`200` is good. `401` means the token is invalid, expired or revoked. `404` means
it was never granted that repository.

## Step 7: Add The Release Workflow

`.github/workflows/release.yml`, triggered by `push: tags: v*`. Eight steps, and
why each exists:

1. Assert the runner architecture matches the product. A cross-compiled helper
   embedded by an x64 runner produces a mixed bundle.
2. Resolve the version from the tag and compare it to the version file. A
   mismatch publishes an asset whose name and contents disagree.
3. Check the token by using it against the API, including the `push`
   permission. A secret that exists is not a secret that works.
4. Build the app with signing disabled.
5. Ad hoc sign the helpers, then the bundle, then verify.
6. Package the archive, check the size, verify it, compute the checksum.
7. Publish with `gh release create`, or `gh release upload --clobber` when the
   release already exists, so a re-run is idempotent.
8. Clone the tap with the token, copy the cask, rewrite `version` and `sha256`,
   run `ruby -c` and two `grep` assertions, commit and push.

The rewrite reads values from the environment. A `$1` inside a double-quoted
`perl` expression is expanded by the shell, so keep the pattern single-quoted and
read `$ENV{VERSION}`.

```bash
VERSION="$version" perl -pi -e 's/^(\s*version\s+)".*"/$1"$ENV{VERSION}"/' "$cask"
SHA="$sha" perl -pi -e 's/^(\s*sha256\s+)".*"/$1"$ENV{SHA}"/' "$cask"
ruby -c "$cask"
```

If the workflow is embedded in a Markdown document, wrap the listing in four
backticks: a summary step that prints a fenced block puts a bare `echo '```bash'`
line in the file, which would close a three-backtick fence early.

## Step 8: Cut The First Release

```bash
git commit -am "chore(release): 1.0.0"
git tag -a v1.0.0 -m "1.0.0"
git push origin main v1.0.0
gh run list --limit 1 && gh run watch "<run-id>"
```

The release publishes before the cask syncs, so a failure at the last step leaves
a live release and a stale cask. Users see nothing new until the cask moves.

## Verification

| Check | Command | Expected |
| --- | --- | --- |
| Release assets | `gh release view v1.0.0 --json assets` | archive and `.sha256` |
| Signature | `codesign --verify --deep --strict "My App.app"` | satisfies its Designated Requirement |
| Asset integrity | `shasum -a 256 <archive>` | equals the cask value |
| Tap cask | `gh api .../contents/Casks/my-app.rb` | same version and checksum |
| Install | `brew install --cask owner/tap/my-app` | app appears in `/Applications` |

## Pitfalls That Cost Time

| Symptom | Cause | Fix |
| --- | --- | --- |
| `Bad credentials` after a full build | token checked late, or dead on arrival | validate with the API before building |
| `not acquired by Runner of type hosted` | macOS runner capacity | `gh run rerun "<run-id>"` |
| `It seems there is already an App at …` | an app at that path was not installed by brew | `brew install --cask --force` once |
| `code has no resources but signature indicates they must be present` | archive built before signing | sign, then package |
| window opens and paints nothing on an older macOS | a nested helper's `minos` is above that macOS | `vtool -show-build` the helper, pin the toolchain |
| `--no-quarantine` rejected as an invalid option | Homebrew removed it in `6.0.14` | `xattr -cr` after install |

## Quarantine

Homebrew applies the Quarantine Attribute to each download, so every new version
is blocked once. Users clear it with `xattr -cr "/Applications/My App.app"`, or
launch once and allow it under System Settings, Privacy and Security, Open Anyway.
Do not document `--no-quarantine`: Homebrew hid it in `4.6.19` and removed it in
`6.0.14`.

## Next Releases

After the first release, the loop becomes a version bump and a tag. Use
`tool--homebrew-cask-next-release` for that.

Further reading: article `677-publish-and-update-a-macos-app-through-a-homebrew-tap`
in the blog repo, which walks the same procedure with a real Tauri app.
