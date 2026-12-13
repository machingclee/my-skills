"""Shared MCP Apps registry imported by both `main.py` (AG-UI) and `mcp_main.py` (MCP).

Adding a new custom MCP App component:
1. Create `mcp-ui/entries/<component>.html` + `mcp-ui/src/apps/<component>/`.
2. Run `yarn build` in `mcp-ui/` to emit `app/{{AGENT_NAME}}/ui_dist/<component>.html`.
3. Add its `ui://<namespace>/<component>.html` entry to `MCP_APP_RESOURCES` below.
4. Register any app-only interactive tools in `APP_ONLY_TOOLS` below.
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable

APP_MIME_TYPE = "text/html;profile=mcp-app"
APP_SERVER_ID = "{{APP_NAMESPACE}}"
UI_DIST_DIR = Path(__file__).resolve().parent / "ui_dist"


@dataclass(frozen=True)
class McpAppResourceSpec:
    uri: str
    html_filename: str
    title: str
    description: str
    prefers_border: bool = False

    @property
    def html_path(self) -> Path:
        return UI_DIST_DIR / self.html_filename

    def read_html(self) -> str:
        if not self.html_path.exists():
            raise FileNotFoundError(
                f"MCP App bundle not found at {self.html_path}. "
                "Run `yarn build` inside `mcp-ui/` first."
            )
        return self.html_path.read_text(encoding="utf-8")


# ── Register every single-file MCP App component here ─────────────────────────
MCP_APP_RESOURCES: dict[str, McpAppResourceSpec] = {
    "ui://{{APP_NAMESPACE}}/sample-card.html": McpAppResourceSpec(
        uri="ui://{{APP_NAMESPACE}}/sample-card.html",
        html_filename="sample_card.html",
        title="{{SAMPLE_APP_TITLE}}",
        description="Single-file React MCP App shared between AgentCore MCP and AG-UI runtimes.",
    ),
    # Add more components here — each maps to `ui_dist/<name>.html` built by `mcp-ui`:
    # "ui://{{APP_NAMESPACE}}/another-widget.html": McpAppResourceSpec(
    #     uri="ui://{{APP_NAMESPACE}}/another-widget.html",
    #     html_filename="another_widget.html",
    #     title="Another Widget",
    #     description="Second custom MCP App component.",
    # ),
}


# ── Allowlisted app-only tools callable from sandboxed iframes ────────────────
AppOnlyToolHandler = Callable[[dict[str, Any]], dict[str, Any]]


def _sample_app_only_tool(arguments: dict[str, Any]) -> dict[str, Any]:
    item_id = str(arguments.get("item_id", ""))
    return {
        "content": [{"type": "text", "text": f"Loaded detail for {item_id}"}],
        "structuredContent": {"item_id": item_id, "detail": "Replace with domain lookup"},
        "isError": False,
    }


APP_ONLY_TOOLS: dict[str, AppOnlyToolHandler] = {
    "{{SAMPLE_APP_ONLY_TOOL}}": _sample_app_only_tool,
}
