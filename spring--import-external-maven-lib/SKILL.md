---
name: spring--import-external-maven-lib
description: >-
  Import an external or private Maven library (a local Maven module or a
  standalone .jar) into the current Spring Boot project via a committed
  project-local Maven repository (local-repo/) so local builds and GitHub
  Actions work without a remote registry or <scope>system</scope>. Prompts for
  the external library path if not given, discovers and lists every required
  private dependency and private parent POM, builds and deploys them into
  local-repo/ with mvn deploy:deploy-file, updates .gitignore and pom.xml in the
  current working directory, and verifies packaging. Use when the user asks to
  import a local Maven module or .jar into a Spring project, add a private jar
  to local-repo, or bundle an external Maven library for CI/GitHub Actions.
---

# Import External Maven Library via `local-repo/`

Bundle an external/private Maven module (or standalone `.jar`) into the current
Spring Boot project as a committed project-local Maven repository (`local-repo/`).
This avoids `<scope>system</scope>` pitfalls (dropped transitive dependencies,
excluded from fat/Lambda jars) and avoids requiring `~/.m2` `mvn install` on
teammates' machines or GitHub Actions runners.

## When To Use

Invoke this skill when the user asks to:

- "import [path/to/module] into this Spring project" / "import a local Maven module".
- "turn [module] into a jar and import it".
- "add a private/external `.jar` to this Maven project".
- "set up a `local-repo/` Maven repository for a committed `.jar`".
- "update an imported `.jar` in `local-repo/`".

## Workflow

Follow these steps in order. Do not skip Step 2 (listing all required artifacts).

### Step 1: Identify the External Maven Library

If the user has not already provided the path to the external Maven library
(either a Maven module directory containing `pom.xml`, or a standalone `.jar`
file), ask them for it before proceeding.

Confirm the target project is the current working directory (must contain
`pom.xml`).

### Step 2: Inspect and List All Required Dependencies

Before building or editing anything, inspect the external library and list
every artifact that must be imported into `local-repo/`:

1. **If the source is a Maven module (has `pom.xml`):**
   - Read its `pom.xml` to get its `groupId`, `artifactId`, `version`, and
     `<parent>`.
   - Find all transitive private/internal dependencies by running:
     ```bash
     mvn -f <module-dir>/pom.xml dependency:tree -Dincludes=<privateGroupId>
     ```
     (Check for any other non-Central `groupId` in `pom.xml` as well.)
   - For every discovered internal module, read its `pom.xml` and check its
     `<parent>`. Any `<parent>` POM that is **not** on Maven Central (e.g. a
     repo root aggregator POM) must also be included with `-Dpackaging=pom`.
   - Note whether the target module is part of a multi-module parent repo so
     it can be built with `mvn -B -f <root-pom> -pl <module> -am package -DskipTests`.
2. **If the source is a standalone `.jar` (no `pom.xml`):**
   - Determine or ask for `groupId`, `artifactId`, and `version` to use with
     `-DgeneratePom=true`.

Present a clear list to the user showing:
- Every artifact to be deployed into `local-repo/` (`.jar` modules + any
  private parent `.pom` files).
- The `<dependency>` entry (or entries) to be added to the current project's
  `pom.xml`.

### Step 3: Build the Source `.jar` Files (Maven Module Source)

If importing from a Maven module (rather than a pre-built standalone `.jar`):

- If it belongs to a multi-module repo, build it together with its internal
  dependencies:
  ```bash
  mvn -B -f <root-pom.xml> -pl <module-dir-name> -am package -DskipTests
  ```
- Otherwise, build the module directly:
  ```bash
  mvn -B -f <module-dir>/pom.xml package -DskipTests
  ```
- Confirm the output `.jar` is a plain library jar (classes at jar root, **not**
  a Spring Boot repackaged fat jar with `BOOT-INF/classes/`).

### Step 4: Deploy All Listed Artifacts Into `local-repo/`

From the current working directory (the consuming Spring project), deploy every
listed artifact using Maven's built-in `mvn deploy:deploy-file` goal:

```bash
REPO_URL="file://$(pwd)/local-repo"
```

- **For each private parent POM:**
  ```bash
  mvn -B deploy:deploy-file \
    -Durl="$REPO_URL" \
    -Dfile="<path-to-parent-pom.xml>" \
    -DpomFile="<path-to-parent-pom.xml>" \
    -Dpackaging=pom
  ```
- **For each Maven module `.jar` (with its `pom.xml`):**
  ```bash
  mvn -B deploy:deploy-file \
    -Durl="$REPO_URL" \
    -Dfile="<path-to-module>/target/<artifactId>-<version>.jar" \
    -DpomFile="<path-to-module>/pom.xml"
  ```
- **For a standalone `.jar` without a `pom.xml`:**
  ```bash
  mvn -B deploy:deploy-file \
    -Durl="$REPO_URL" \
    -Dfile="<path-to-jar>" \
    -DgroupId="<groupId>" \
    -DartifactId="<artifactId>" \
    -Dversion="<version>" \
    -Dpackaging=jar \
    -DgeneratePom=true
  ```

### Step 5: Wire `.gitignore` and `pom.xml` in the Current Project

1. **`.gitignore`:** If `.gitignore` ignores `*.jar`, add an explicit negation
   immediately after `*.jar` so Git tracks the committed jars:
   ```gitignore
   *.jar
   !local-repo/**/*.jar
   ```
2. **`pom.xml` `<repositories>`:** If not already present, add:
   ```xml
   <repositories>
       <repository>
           <id>project-local-repo</id>
           <url>file://${project.basedir}/local-repo</url>
       </repository>
   </repositories>
   ```
3. **`pom.xml` `<dependencies>`:** Add the `<dependency>` block for the
   imported library (normal compile scope, never `<scope>system</scope>`):
   ```xml
   <dependency>
       <groupId><groupId></groupId>
       <artifactId><artifactId></artifactId>
       <version><version></version>
   </dependency>
   ```

### Step 6: Verify Build, Packaging, and Git Tracking

Run all three checks in the current working directory:

1. **Build and package:**
   ```bash
   mvn -B package -DskipTests
   ```
2. **Confirm the jars are packaged in the build output:**
   - For a thin Lambda assembly (`target/function.jar`) or Spring Boot fat jar
     (`target/*.jar`), verify with `jar tf target/<output>.jar | grep <artifactId>`.
3. **Confirm Git tracks the `.jar` files under `local-repo/`:**
   ```bash
   git status -uall -s local-repo/ | grep "\.jar"
   ```
4. **Optional clean-cache CI check** (recommended if unsure whether a private
   transitive dependency or parent POM was missed):
   ```bash
   mvn -B compile -Dmaven.repo.local=/tmp/m2-verify
   ```

## Updating an Already-Imported Library

- **Never overwrite an existing release version in place** (e.g., overwriting
  `2.0.0`). Maven caches release versions in `~/.m2/repository` as immutable, so
  teammates and cached CI runners will silently keep using the old jar.
- Always bump `<version>` (e.g., `2.0.0` -> `2.0.1`), re-run Step 3 and Step 4,
  update `<version>` in `pom.xml`, and optionally remove the old version folder
  from `local-repo/`.
