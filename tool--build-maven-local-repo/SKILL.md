---
name: tool--build-maven-local-repo
description: >-
  Rebuild a local Maven module (and its internal sibling modules via
  `mvn -B package -am` when part of a multi-module repo) and deploy all
  involved jars and required private parent POMs into the current project's
  committed `local-repo/` via `mvn deploy:deploy-file`. Supports optional
  per-project `config.json` and optional `git pull` before building. Use when
  the user asks to rebuild, refresh, sync, or update a local Maven module or
  dependency into `local-repo/`.
---

# Build Maven Local Repo

Rebuild a local Maven module (together with its required sibling modules if it
belongs to a multi-module aggregator repo) and deploy every involved artifact
into the current project's committed `local-repo/` using
`mvn deploy:deploy-file`.

For **first-time import** of an external module or standalone `.jar` (wiring
`.gitignore`, `<repositories>`, and `<dependency>`), prefer
`spring--import-external-maven-lib`.

Because each developer keeps external Maven source repos at different paths,
per-project settings can be stored in
`.agents/skills/build-maven-local-repo/config.json` (gitignored; see
`config.example.json` in this skill folder).

## Config Schema

```json
{
  "modulePath": "/path/to/multi-module-repo/my.module",
  "gitBranch": "dev",
  "internalGroupIds": ["com.example"],
  "localRepoDir": "local-repo",
  "verifyJar": "target/app.jar"
}
```

| Field | Required | Default | Description |
|-------|----------|---------|-------------|
| `modulePath` | Yes | — | Absolute path to the target Maven module directory (must contain `pom.xml`). |
| `gitBranch` | No | *(skip pull)* | If set, `git checkout <branch> && git pull origin <branch>` in the source repo before building. |
| `internalGroupIds` | No | target module's `groupId` | Group IDs treated as internal/private when discovering sibling modules to deploy. |
| `localRepoDir` | No | `"local-repo"` | Path to the local Maven repository relative to the consuming project root. |
| `verifyJar` | No | auto-detect `target/*.jar` | Built artifact in the consuming project to inspect with `jar tf`. |

## Workflow

Run all commands from the root of the consuming Maven project (must contain
`pom.xml`).

### 1. Resolve Target Module & Config

1. Check `.agents/skills/build-maven-local-repo/config.json` in the consuming
   project (or use values provided directly by the user in chat).
2. If `modulePath` is missing, empty, or does not point to a directory
   containing `pom.xml`:
   - Ask the user for the exact local path to the source Maven module
     directory (and optionally `gitBranch`).
   - Offer to save it to `.agents/skills/build-maven-local-repo/config.json`
     and add that path to `.gitignore`.
3. Derive:
   - `MODULE_DIR` = `modulePath`
   - `MODULE_NAME` = basename of `MODULE_DIR`
   - `PARENT_DIR` = parent directory of `MODULE_DIR`
   - Check if `$PARENT_DIR/pom.xml` exists and declares `<modules>` containing
     `$MODULE_NAME`. If so, treat it as a multi-module repo (`ROOT_POM=$PARENT_DIR/pom.xml`,
     `REPO_ROOT=$PARENT_DIR`). Otherwise, treat `MODULE_DIR` as a standalone
     Maven project (`ROOT_POM=$MODULE_DIR/pom.xml`, `REPO_ROOT=$MODULE_DIR`).
   - `LOCAL_REPO_DIR` = `localRepoDir` (default `local-repo`).

### 2. Optional: Pull Latest Branch in Source Repo

Only run this step if `gitBranch` is configured (or explicitly requested by the
user):

```bash
git -C "$REPO_ROOT" status -s
git -C "$REPO_ROOT" checkout "$GIT_BRANCH"
git -C "$REPO_ROOT" pull origin "$GIT_BRANCH"
```

If there are uncommitted changes that block checkout/pull, or if `git pull`
fails (merge conflicts, auth error, missing branch), stop and ask the user
before continuing.

### 3. Discover Involved Artifacts Dynamically

Do **not** hardcode versions or assume a fixed sibling list:

1. Read `$MODULE_DIR/pom.xml` to get its `groupId`, `artifactId`, `version`,
   and `<parent>`.
2. Determine `internalGroupIds` (from config, or default to the target module's
   `groupId`).
3. Inspect all internal dependencies (and transitively for each sibling
   module) matching `internalGroupIds`. You can inspect POMs directly or run:
   ```bash
   mvn -f "$MODULE_DIR/pom.xml" dependency:tree -Dincludes="<groupId1>,<groupId2>"
   ```
4. Check `<exclusions>` under the target module's `<dependency>` entry in the
   consuming project's `pom.xml`. **Skip any excluded sibling artifacts.**
5. For each non-excluded sibling module, read its `pom.xml` to get its
   `artifactId`, `version`, and `<parent>`. If the target module or any
   deployed sibling declares a non-Central `<parent>` POM (e.g. the aggregator
   `$PARENT_DIR/pom.xml`), include that parent POM with `-Dpackaging=pom`.
6. **Version-overwrite check:** If an artifact version being deployed already
   exists under `$LOCAL_REPO_DIR`, warn the user that Maven caches release
   versions in `~/.m2/repository` (and CI caches `~/.m2/repository`). Recommend
   bumping `<version>` when sharing updates via Git/CI, or offer to clear the
   stale entry from `~/.m2/repository` if overwriting locally.

### 4. Build Module (and Siblings)

- **Multi-module repo:**
  ```bash
  mvn -B -f "$PARENT_DIR/pom.xml" -pl "$MODULE_NAME" -am package -DskipTests
  ```
- **Standalone module:**
  ```bash
  mvn -B -f "$MODULE_DIR/pom.xml" package -DskipTests
  ```

Confirm every artifact to be deployed produced a plain library jar under
`<module>/target/<artifactId>-<version>.jar` (not a Spring Boot repackaged fat
jar with `BOOT-INF/classes/`).

### 5. Deploy All Involved Artifacts to `$LOCAL_REPO_DIR`

From the root of the consuming project:

```bash
REPO_URL="file://$(pwd)/$LOCAL_REPO_DIR"
```

1. **Private parent POM(s)** (if required by the target module or any deployed
   sibling):
   ```bash
   mvn -B deploy:deploy-file \
     -Durl="$REPO_URL" \
     -Dfile="$PARENT_DIR/pom.xml" \
     -DpomFile="$PARENT_DIR/pom.xml" \
     -Dpackaging=pom
   ```
2. **Each non-excluded sibling jar:**
   ```bash
   mvn -B deploy:deploy-file \
     -Durl="$REPO_URL" \
     -Dfile="<sibling-dir>/target/<artifactId>-<version>.jar" \
     -DpomFile="<sibling-dir>/pom.xml"
   ```
3. **Target module jar:**
   ```bash
   mvn -B deploy:deploy-file \
     -Durl="$REPO_URL" \
     -Dfile="$MODULE_DIR/target/<artifactId>-<version>.jar" \
     -DpomFile="$MODULE_DIR/pom.xml"
   ```

If the target module's `<version>` changed compared to the consuming project's
`pom.xml`, update the `<version>` in the consuming project's `pom.xml` to match.

### 6. Verify Packaging and Git Tracking

1. Rebuild the consuming project:
   ```bash
   mvn -B package -DskipTests
   ```
2. Confirm all deployed jars are included in the packaged jar (`verifyJar`, or
   the main output jar under `target/`):
   ```bash
   jar tf "$VERIFY_JAR" | grep -E "<artifactId1>|<artifactId2>|..."
   ```
3. Confirm the jars under `$LOCAL_REPO_DIR` are tracked (not ignored by
   `.gitignore`):
   ```bash
   git status -uall -s "$LOCAL_REPO_DIR/"
   ```
4. Summarize:
   - Source module path (and git branch pulled, if any)
   - Every artifact deployed (`groupId:artifactId:version`)
   - Any skipped excluded siblings
   - Packaging and git-tracking verification results
