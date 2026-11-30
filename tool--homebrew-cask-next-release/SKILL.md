---
name: tool--homebrew-cask-next-release
description: >-
  Ship the next version of a macOS app already distributed through a Homebrew
  Cask, for any build system (Tauri, Electron, Xcode, plain .app): find and bump
  every version source, tag, push, then confirm the tap cask moved and repair it
  when the sync failed. Use when asked to "release a new version", "cut v1.2.0",
  "publish an update", "ship a patch release", or when a brew user is stuck on an
  older version.
---

# Next Homebrew Cask Release

The repeatable update loop for a project that already has a tap, a tap token and
a release workflow. Sending one tag should be the entire manual job: the workflow
builds, signs and packages the app, publishes the release, and rewrites the cask.

If the tap, the token or `.github/workflows/release.yml` does not exist yet, this
is not a next release. Use `tool--homebrew-cask-first-release` first.

The failure mode to keep in mind: the release publishing and the cask syncing are
two separate writes. A run that publishes the release and then fails on the cask
leaves users on the old version even though the release page looks correct.

## Mandatory Trigger

Invoke this skill when the user asks to:

- release, publish or ship a new version of the app
- bump the version to a specific number (`1.0.1`, `1.1.0`, `2.0.0`)
- fix a Homebrew install that stays on an old version
- recover a release whose cask did not update

## Step 1: Preconditions

Check these first. Each one now fails in seconds instead of after a build.

```bash
# the tap token must work, not merely exist
read -rsp "token: " TOKEN && echo
curl -s -o /dev/null -w '%{http_code}\n' -H "Authorization: Bearer $TOKEN" \
  https://api.github.com/repos/owner/homebrew-tap

# the tap must have at least one commit (an empty repo makes the clone fail)
gh api repos/owner/homebrew-tap/commits?per_page=1 --jq '.[0].sha'

# clean tree, and local main in step with origin
git status --short && git fetch -q origin && git status -sb | head -1
```

Ask which version number to use when the request does not name one. Patch
releases are the default.

## Step 2: Find Every Version Source

The canonical version is the one that lands in the `.app`'s `Info.plist`, because
that is what the artifact reports and what the dmg name usually derives from. Bump
that file first, then mirror it into the others.

| Build system | Canonical version | Mirrors to keep in step |
| --- | --- | --- |
| Tauri | `src-tauri/tauri.conf.json` | `package.json`, `backend/package.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock` |
| Electron | `package.json` | `electron-builder` config, `CHANGELOG` |
| Xcode | project `MARKETING_VERSION` | `agvtool`/`Info.plist`, `CHANGELOG` |
| plain `.app` | `Info.plist` | build script |

Locate every occurrence of the current version, excluding vendored directories:

```bash
old=1.0.0
grep -rn --exclude-dir={node_modules,target,.git,dist,build} -F "$old" . | head -20
```

Decide which hits are real version declarations and which are incidental (images,
sample output, past release notes). Only the declarations get bumped.

## Step 3: Bump And Prove Consistency

Replace the value in each declaration. Do literal string replacement, keyed on the
exact old value, and assert that one replacement happened per file, so a silent
no-op cannot pass as success.

```bash
old=1.0.0   # set from Step 2
new=1.0.1   # ask which number if not given
: "${old:?set old to the current version first}" "${new:?set new to the target version}"

python3 - "$old" "$new" <<'PY'
import pathlib, re, sys

old, new = sys.argv[1], sys.argv[2]
targets = ["src-tauri/tauri.conf.json", "package.json", "backend/package.json"]

for name in targets:
    path = pathlib.Path(name)
    text, count = re.subn(r'("version":\s*)"' + re.escape(old) + r'"',
                          r'\g<1>"' + new + '"', path.read_text(), count=1)
    assert count == 1, f"{name}: version field not found"
    path.write_text(text)

toml = pathlib.Path("src-tauri/Cargo.toml")
text, count = re.subn(r'^version = "' + re.escape(old) + r'"',
                      f'version = "{new}"', toml.read_text(), count=1, flags=re.M)
assert count == 1, "Cargo.toml: version line not found"
toml.write_text(text)
print(f"{old} -> {new}")
PY
```

Adjust the file list for the build system. Two rules hold whatever the list is:

- Never rewrite a JSON file with `json.dumps`; it reflows arrays and turns a
  one-line bump into a whole-file diff. Replace the value in place.
- If a lockfile records the crate's own version, update that entry too, then prove
  the lockfile still validates:

```bash
cd src-tauri && cargo metadata --locked --no-deps --offline >/dev/null && echo consistent && cd ..
```

Confirm nothing stale remains:

```bash
grep -rn --exclude-dir={node_modules,target,.git,dist,build} -F "$old" . | head -10
```

## Step 4: Commit, Tag, Push

The tag must equal the canonical version. The workflow's guard compares them and
fails before any build when they differ, publishing nothing.

```bash
git commit -am "chore(release): $new"
git tag -a "v$new" -m "$new"
git push origin main "v$new"
```

Push `main` and the tag together, so the branch and the tag point at the same
commit.

## Step 5: Watch The Run

```bash
gh run list --limit 1
gh run watch "<run-id>"
```

macOS runners queue, sometimes for 10 to 20 minutes. A run cancelled with
`The job was not acquired by Runner of type hosted even after multiple attempts`
is capacity, not a defect: `gh run rerun "<run-id>"`. The tag stays valid, so no
re-tagging is needed.

A guard or token failure appears within seconds, before any build step runs.

## Step 6: Confirm The Tap Moved

This decides whether users can actually upgrade. The release existing is not
enough.

```bash
gh api repos/owner/homebrew-tap/contents/Casks/my-app.rb \
  --jq '.content' | tr -d '\n' | base64 -d | grep -E '^  (version|sha256)'

gh release view "v$new" --json assets --jq '.assets[].name'
```

The tap must read the new version, and its `sha256` must equal the `.sha256`
asset on the release.

## Step 7: Tell Users What To Run

```bash
brew upgrade --cask my-app
xattr -cr "/Applications/My App.app"
```

`brew upgrade` refreshes the tap itself, so users do not need `brew update` first.
The second command runs after every upgrade, because Homebrew re-quarantines each
download. First-time users run `brew install --cask owner/tap/my-app`.

## Recovery: The Cask Did Not Update

The cask sync is the last workflow step, so a failure there leaves a published
release and a cask on the old version. Users see nothing new from `brew upgrade`.

Re-run first, which is idempotent:

```bash
gh run rerun "<run-id>"
```

When a re-run is not possible, push the cask by hand. Take the checksum from the
release asset, never from a local build:

```bash
sha="$(gh release download "v$new" --pattern '*.sha256' --output - | awk '{print $1}')"

tmp="$(mktemp)"
cp Casks/my-app.rb "$tmp"
VERSION="$new" perl -pi -e 's/^(\s*version\s+)".*"/$1"$ENV{VERSION}"/' "$tmp"
SHA="$sha" perl -pi -e 's/^(\s*sha256\s+)".*"/$1"$ENV{SHA}"/' "$tmp"
ruby -c "$tmp"

existing="$(gh api repos/owner/homebrew-tap/contents/Casks/my-app.rb --jq '.sha')"
base64 < "$tmp" | tr -d '\n' > /tmp/cask.b64
gh api -X PUT repos/owner/homebrew-tap/contents/Casks/my-app.rb \
  -f "message=Update my-app to $new" \
  -F content=@/tmp/cask.b64 \
  -f "sha=$existing" --jq '.commit.html_url'
```

The contents API needs the current blob `sha`, or it rejects the write. The
command prints the commit URL.

## Failure Quick Reference

| Where it fails | Message | Fix |
| --- | --- | --- |
| version guard | `tag … implies … the config says …` | bump the canonical version file, then re-tag |
| token preflight | `rejected with HTTP 401` | regenerate the token, re-set the secret, `gh run rerun "<run-id>"` |
| token preflight | `cannot see … (HTTP 404)` | grant the tap repo to the fine-grained token |
| token preflight | `can read … but cannot push` | set `Contents: Read and write` |
| signing step | `signature does not verify` | confirm the app was built without signing and signed afterwards |
| whole job | `not acquired by Runner` | `gh run rerun "<run-id>"` |
| cask sync | `Bad credentials` | fix the token, then re-run or use the manual push |

## Done Means

- `gh release view "v$new"` lists the archive and its `.sha256`.
- The tap cask names `$new` with the checksum of that asset.
- `git tag --list "v$new"` shows the tag on the version-bump commit.
- No uncommitted change is left in the version files.

Further reading: article `677-publish-and-update-a-macos-app-through-a-homebrew-tap`
in the blog repo, which walks the same procedure with a real Tauri app.
