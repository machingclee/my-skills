---
name: aws--agentcore-mcp-app
description: >-
  Add shared MCP Apps (SEP-1865) to an AWS Bedrock AgentCore project so both the
  AG-UI runtime (main.py) and the MCP runtime (mcp_main.py) serve the exact same
  single-file React UI components, and patch an existing React AG-UI frontend to
  render them inline via AppBridge. Scaffolds a multi-component `mcp-ui/` project
  inside the AgentCore repo with a `scripts/build-all.mjs` build script that
  compiles every `entries/*.html` component at once into `app/<AgentName>/ui_dist/`.
  Use when the user wants to add custom interactive UI components / MCP Apps to an
  AgentCore project, wire `ACTIVITY_SNAPSHOT (mcp-apps)` in `main.py`, expose
  `ui://` resources in `mcp_main.py`, mount `McpAppFrame` in an existing AG-UI
  React frontend, or build multiple MCP App components in one build command.
---

# AWS AgentCore MCP App — Shared Multi-Component UI for AG-UI & MCP Runtimes

Upgrades an existing (or newly created) AWS Bedrock AgentCore project so one
`mcp-ui/` React project compiles multiple self-contained single-file HTML MCP
Apps into `app/<AgentName>/ui_dist/`, served identically by:

1. **AG-UI Runtime (`main.py`, port 8080)** — emits `ACTIVITY_SNAPSHOT`
   (`activityType: "mcp-apps"`) via `StrandsAgentConfig.tool_behaviors` and
   exposes allowlisted `GET /mcp-app/resource` + `POST /mcp-app/tool-call`
   routes consumed by your existing React AG-UI frontend through `AppBridge`.
2. **MCP Runtime (`mcp_main.py`, port 8000/mcp)** — serves the exact same
   `ui://` HTML resources and tools (both model-visible and `visibility: ["app"]`
   app-only tools) to coding agents over stateless Streamable HTTP or `stdio`.

## Target Architecture

```text
<agentcore-root>/
├── agentcore/
│   └── agentcore.json                  # Two runtimes (AGUI + MCP) sharing one codeLocation
├── mcp-ui/                             # Multi-component React + Vite single-file UI project
│   ├── package.json                    # yarn build -> builds ALL entries/*.html at once
│   ├── tsconfig.json
│   ├── vite.config.ts
│   ├── scripts/
│   │   └── build-all.mjs               # Loops entries/*.html -> ../app/<AgentName>/ui_dist/<name>.html
│   ├── entries/
│   │   ├── sample_card.html            # Component 1 HTML entry
│   │   └── <more_components>.html      # Add more HTML entries; built automatically
│   └── src/
│       ├── shared/
│       │   └── useMcpAppHost.ts        # Shared useApp + useHostStyleVariables + useHostFonts hook
│       └── apps/
│           └── sample_card/
│               ├── main.tsx
│               └── SampleCardApp.tsx
└── app/<AgentName>/
    ├── ui_dist/                        # Compiled single-file HTML bundles (packaged in CodeZip)
    │   └── sample_card.html
    ├── mcp_apps_registry.py            # Shared URI allowlist + app-only tool dispatch table
    ├── main.py                         # AG-UI runtime: ToolBehavior + /mcp-app/* routes
    └── mcp_main.py                     # MCP runtime: FastMCP stateless_http=True + ui:// resources

<existing-frontend>/
└── src/
    ├── .../McpAppFrame.tsx             # AppBridge + PostMessageTransport + live theme sync
    ├── .../agentStream.ts              # Intercepts ACTIVITY_SNAPSHOT (activityType === "mcp-apps")
    └── .../ChatMessageList.tsx         # Renders <McpAppFrame /> inline on assistant messages
```

Keeping `mcp-ui/` at `<agentcore-root>/mcp-ui/` (sibling of `app/<AgentName>/`)
ensures `node_modules/` is never zipped into the AgentCore CodeZip artifact,
while its build output lands directly inside `app/<AgentName>/ui_dist/`.

## Workflow

### Step 1: Inspect the Target Project & Confirm Inputs

Inspect the workspace before writing files:
- Locate `<agentcore-root>/agentcore/agentcore.json` and `app/<AgentName>/main.py`
  (plus existing `mcp_main.py` if present).
- Locate the existing React AG-UI frontend's SSE consumer (often `agentStream.ts`)
  and chat message renderer, and check whether it uses `yarn` or `npm` and
  whether it sends Cognito `Authorization: Bearer` headers.
- Confirm with the user (only if not already obvious from the prompt):
  1. Target AgentCore directory and `<AgentName>` (e.g. `HkevDocAgent`).
  2. URI namespace (`ui://<APP_NAMESPACE>/<component>.html`, e.g. `hkev-docs`).
  3. Initial custom component name(s) and the Strands/MCP tool(s) that trigger them.
  4. Existing React frontend path to patch (or whether to skip frontend patching).

### Step 2: Scaffold Multi-Component `mcp-ui/` Project

Copy `templates/mcp-ui/` into `<agentcore-root>/mcp-ui/` and replace placeholders:
- `{{PROJECT_SLUG}}` — lowercase slug for `package.json`
- `{{AGENT_NAME}}` — `app/<AgentName>` folder name
- `{{SAMPLE_APP_TITLE}}` — human-readable title of the initial component
- `{{SAMPLE_APP_ONLY_TOOL}}` — initial app-only tool name (or remove if none)

Rename `entries/sample_card.html` and `src/apps/sample_card/` to match the
user's first component (and add additional `entries/<name>.html` + `src/apps/<name>/`
pairs if the user requested multiple components upfront).

Install dependencies and run the multi-component build:

```bash
cd <agentcore-root>/mcp-ui
yarn install
yarn build
```

> **Why `scripts/build-all.mjs`?**
> `vite-plugin-singlefile` only accepts one HTML input per Vite build.
> `scripts/build-all.mjs` runs `tsc --noEmit` once, discovers every
> `entries/*.html` file, invokes Vite's programmatic `build()` per entry into a
> scratch folder, and copies each self-contained HTML flat into
> `../app/<AgentName>/ui_dist/<name>.html`. Pass `--only <name>` via
> `yarn build:one <name>` for single-component iteration.

> **Important (Yarn v1 peer dependencies):**
> `@modelcontextprotocol/ext-apps@2.0.4` imports `@modelcontextprotocol/client`
> and `@modelcontextprotocol/core` as peer dependencies. Keep all four packages
> (`@modelcontextprotocol/ext-apps`, `@modelcontextprotocol/client`,
> `@modelcontextprotocol/core`, `zod`) explicitly listed in `package.json` or
> Rollup will fail to resolve imports under Yarn v1.

### Step 3: Add `mcp_apps_registry.py` and Update `main.py` (AG-UI Runtime)

1. Copy `templates/backend/mcp_apps_registry.py` to
   `app/<AgentName>/mcp_apps_registry.py` and register every built component in
   `MCP_APP_RESOURCES` (and any interactive app-only handlers in `APP_ONLY_TOOLS`).
2. Ensure `app/<AgentName>/pyproject.toml` includes:
   - `ag-ui-strands>=0.1.7`
   - `ag-ui-protocol>=0.1.10`
   - `mcp>=1.23.0,<2`
3. Update `app/<AgentName>/main.py` using `templates/backend/main_mcp_app_snippet.py`:
   - Pass `config = StrandsAgentConfig(tool_behaviors={...})` into `StrandsAgent(...)`,
     mapping each UI-backed Strands tool name to `ToolBehavior(custom_result_handler=make_mcp_app_emitter("ui://..."))`.
   - Call `register_mcp_app_routes(app)` on the FastAPI `app` returned by
     `create_strands_app(...)` to mount `GET /mcp-app/resource` and
     `POST /mcp-app/tool-call`.
   - Ensure `create_strands_app(..., origins=[...])` allows the frontend origin(s)
     and that any existing JWT/Cognito auth middleware protects `/mcp-app/*`
     consistently with `/invocations`.

### Step 4: Create or Update `mcp_main.py` (MCP Runtime) & `agentcore.json`

1. If `app/<AgentName>/mcp_main.py` does not exist, copy
   `templates/backend/mcp_main.py` and replace placeholders. If it already exists,
   merge:
   - `FastMCP("<McpRuntimeName>", host="0.0.0.0", port=8000, stateless_http=True)`
   - `_register_all_ui_resources()` reading from `MCP_APP_RESOURCES` with
     `mime_type="text/html;profile=mcp-app"`
   - Model-visible `@mcp.tool(..., meta={"ui": {"resourceUri": URI}, "ui/resourceUri": URI})`
     returning `CallToolResult(content=[TextContent(...)], structuredContent=...)`
     (calling the exact same domain helper used by `main.py`!)
   - App-only `@mcp.tool(..., meta={"ui": {"visibility": ["app"]}})` delegating to
     `APP_ONLY_TOOLS`
2. In `agentcore/agentcore.json`, ensure `runtimes` contains a second `MCP`
   entry pointing at the same `codeLocation`:

```json
{
  "name": "<AgentName>Mcp",
  "build": "CodeZip",
  "entrypoint": "mcp_main.py",
  "codeLocation": "app/<AgentName>/",
  "runtimeVersion": "PYTHON_3_12",
  "networkMode": "PUBLIC",
  "protocol": "MCP",
  "envVars": [{ "name": "OTEL_SDK_DISABLED", "value": "true" }]
}
```

### Step 5: Patch the Existing React AG-UI Frontend

1. Install the MCP Apps bridge packages in the existing frontend:

```bash
yarn add @modelcontextprotocol/ext-apps@^2.0.4 @modelcontextprotocol/client@^2.0.0 @modelcontextprotocol/core@^2.0.0 zod@^4.2.0
```

2. Copy `templates/frontend/McpAppFrame.tsx` into the frontend's chat component
   folder and set `{{FRONTEND_HOST_NAME}}`.
   - If the frontend authenticates against AgentCore with Cognito/JWT, pass
     `getAuthHeaders={async () => ({ Authorization: \`Bearer \${token}\` })}` so
     both `GET /mcp-app/resource` and `POST /mcp-app/tool-call` carry the token.
3. Patch the existing SSE stream parser (e.g. `agentStream.ts`) using
   `templates/frontend/agentStream_patch.ts`:
   - Add `{ kind: 'mcp_app'; activity: McpAppActivityPayload }` to the stream
     event union.
   - Call `tryExtractMcpAppEvent(event)` inside the `data: ` SSE loop and emit
     `{ kind: 'mcp_app', activity }` whenever it returns non-null.
4. Patch the existing chat message component:
   - Store emitted `McpAppActivityPayload[]` on each assistant message.
   - Render `<McpAppFrame activity={a} agentBaseUrl={...} theme={...} getAuthHeaders={...} onSendMessage={...} onUpdateModelContext={...} />` inline inside the assistant message bubble.
   - If using `onUpdateModelContext`, attach the pinned context string to the
     AG-UI `context` array on the next `/invocations` POST.

### Step 6: Adding More Custom MCP App Components Later

To add a 2nd, 3rd, or Nth custom UI component to the same AgentCore project:
1. Create `mcp-ui/entries/<new_name>.html` pointing to `/src/apps/<new_name>/main.tsx`.
2. Create `mcp-ui/src/apps/<new_name>/main.tsx` and `<NewName>App.tsx` using
   `useMcpAppHost<YourResultType>('<NewName>App')`.
3. Run `yarn build` inside `mcp-ui/` — `scripts/build-all.mjs` compiles **all**
   components in `entries/` into `app/<AgentName>/ui_dist/<new_name>.html`.
4. Add one `McpAppResourceSpec` entry in `mcp_apps_registry.py`, wire its tool in
   `main.py`'s `tool_behaviors`, and annotate the matching tool in `mcp_main.py`
   with `meta={"ui": {"resourceUri": URI}, "ui/resourceUri": URI}`.

No changes are needed in `McpAppFrame.tsx` or `agentStream.ts` — the frontend
dynamically loads any allowlisted `ui://` URI emitted by `ACTIVITY_SNAPSHOT`.

### Step 7: Verification Checklist

1. **Multi-component UI build:** `cd <agentcore-root>/mcp-ui && yarn build`
   emits every `ui_dist/<name>.html` with 0 TypeScript or Vite errors.
2. **AG-UI runtime (`main.py`):** Run `uv run python main.py` (port 8080) and verify:
   - `GET http://localhost:8080/mcp-app/resource?uri=ui://<ns>/<slug>.html`
     returns `200` with `Content-Type: text/html;profile=mcp-app`.
   - `POST http://localhost:8080/mcp-app/tool-call` executes allowlisted app-only
     tools and returns `403` for unknown tool names.
   - Triggering the Strands tool emits `ACTIVITY_SNAPSHOT` (`activityType: "mcp-apps"`).
3. **MCP runtime (`mcp_main.py`):**
   - Run `uv run python mcp_main.py` (port 8000/mcp, stateless Streamable HTTP),
     or test directly in a coding agent with `uv run python mcp_main.py --transport stdio`.
   - Confirm `tools/list` advertises `_meta.ui.resourceUri`, `resources/read`
     returns the HTML bundle, and app-only tools have `visibility: ["app"]`.
4. **React AG-UI Frontend:** Start the frontend, run a prompt that invokes the
   tool, confirm the sandboxed iframe renders inline, toggle light/dark mode to
   verify live `setHostContext()` sync, and test clicking an app-only tool button.

## Key Implementation Pitfalls (Already Handled in Templates)

- **`@modelcontextprotocol/ext-apps@2.0.4` hook split:** Host theming uses
  `useHostStyleVariables(app, hostContext)` + `useHostFonts(app, hostContext)`
  (not `useHostStyles`).
- **Opaque-origin sandboxing:** Always use `sandbox="allow-scripts allow-forms"`
  WITHOUT `allow-same-origin` on `srcDoc` iframes so third-party/generated UI
  cannot access parent DOM, cookies, or auth tokens, while
  `PostMessageTransport(win, win)` still validates `event.source === iframe.contentWindow`.
- **Stateless MCP on AgentCore:** AgentCore Runtime forwards MCP traffic to
  `0.0.0.0:8000/mcp` across horizontally scaled workers, so `FastMCP` must set
  `stateless_http=True`.
- **Dual `meta` keys for coding-agent compatibility:** Set both
  `"ui": {"resourceUri": URI}` and `"ui/resourceUri": URI` on `@mcp.tool(meta=...)`.
