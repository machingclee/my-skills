"""AgentCore MCP runtime (port 8000): exposes shared MCP Apps to coding agents."""

from __future__ import annotations

import argparse
from typing import Any

from mcp.server.fastmcp import FastMCP
from mcp.types import CallToolResult, TextContent

from mcp_apps_registry import (
    APP_MIME_TYPE,
    APP_ONLY_TOOLS,
    MCP_APP_RESOURCES,
)

# AgentCore Runtime forwards MCP traffic to 0.0.0.0:8000/mcp, so stay stateless.
mcp = FastMCP("{{MCP_RUNTIME_NAME}}", host="0.0.0.0", port=8000, stateless_http=True)


# ── Auto-register every ui:// single-file HTML bundle from mcp_apps_registry ──
def _register_all_ui_resources() -> None:
    for spec in MCP_APP_RESOURCES.values():
        def _make_reader(s=spec):
            def _read_resource() -> str:
                return s.read_html()
            _read_resource.__name__ = f"read_{s.html_filename.replace('.html', '')}"
            return _read_resource

        mcp.resource(
            spec.uri,
            name=spec.title,
            description=spec.description,
            mime_type=APP_MIME_TYPE,
            meta={"ui": {"prefersBorder": spec.prefers_border}},
        )(_make_reader())


_register_all_ui_resources()


# ── Model-visible tool linked to its ui:// MCP App resource ───────────────────
SAMPLE_URI = "ui://{{APP_NAMESPACE}}/sample-card.html"


@mcp.tool(
    title="{{SAMPLE_APP_TITLE}}",
    meta={
        "ui": {"resourceUri": SAMPLE_URI},
        "ui/resourceUri": SAMPLE_URI,
    },
)
def {{PRIMARY_TOOL_NAME}}(query: str = "") -> CallToolResult:
    """Replace with a call to your shared domain helper (same function used by main.py)."""
    structured: dict[str, Any] = {
        "query": query,
        "items": [
            {
                "id": "ITEM-001",
                "title": "Sample Result",
                "status": "READY",
                "summary": f"Matched query '{query or 'all'}'.",
            }
        ],
    }
    return CallToolResult(
        content=[TextContent(type="text", text=f"Returned {len(structured['items'])} item(s).")],
        structuredContent=structured,
    )


# ── App-only tools (hidden from LLM tool list; callable only by sandboxed UI) ─
@mcp.tool(
    title="App-Only Detail Lookup",
    meta={"ui": {"visibility": ["app"]}},
)
def {{SAMPLE_APP_ONLY_TOOL}}(item_id: str) -> CallToolResult:
    """App-only tool invoked by the sandboxed iframe via app.callServerTool()."""
    handler = APP_ONLY_TOOLS["{{SAMPLE_APP_ONLY_TOOL}}"]
    res = handler({"item_id": item_id})
    return CallToolResult(
        content=[TextContent(type="text", text=b["text"]) for b in res.get("content", [])],
        structuredContent=res.get("structuredContent"),
        isError=bool(res.get("isError", False)),
    )


def main() -> None:
    parser = argparse.ArgumentParser(description="Run AgentCore MCP runtime.")
    parser.add_argument(
        "--transport",
        choices=["streamable-http", "stdio"],
        default="streamable-http",
        help="Defaults to streamable-http for AgentCore Runtime (port 8000/mcp).",
    )
    args = parser.parse_args()
    mcp.run(transport=args.transport)


if __name__ == "__main__":
    main()
