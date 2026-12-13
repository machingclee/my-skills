"""Snippet to merge into existing `app/{{AGENT_NAME}}/main.py` (AgentCore AG-UI runtime).

Adds:
1. `make_mcp_app_emitter(resource_uri)` factory for `StrandsAgentConfig(tool_behaviors=...)`.
2. `GET /mcp-app/resource?uri=ui://...` serving allowlisted single-file HTML bundles.
3. `POST /mcp-app/tool-call` executing allowlisted app-only tools requested via `AppBridge`.
"""

from __future__ import annotations

import json
import uuid
from typing import Any, AsyncIterator

from ag_ui.core import ActivitySnapshotEvent
from ag_ui_strands import StrandsAgent, StrandsAgentConfig, ToolBehavior, create_strands_app
from fastapi import HTTPException, Query
from fastapi.responses import PlainTextResponse
from pydantic import BaseModel

from mcp_apps_registry import (
    APP_MIME_TYPE,
    APP_ONLY_TOOLS,
    APP_SERVER_ID,
    MCP_APP_RESOURCES,
)


def _normalize_result_dict(raw: Any) -> dict[str, Any]:
    """Normalize Strands tool result payload (dict or JSON string) into a dict."""
    if isinstance(raw, dict):
        return raw
    if isinstance(raw, str):
        try:
            parsed = json.loads(raw)
            if isinstance(parsed, dict):
                return parsed
        except Exception:
            pass
    return {"raw": raw}


def make_mcp_app_emitter(resource_uri: str, summary_prefix: str = "Rendered MCP App"):
    """Return a `custom_result_handler` async generator for `ToolBehavior`."""

    async def _emit(result_ctx) -> AsyncIterator[Any]:
        structured = _normalize_result_dict(result_ctx.result_data)
        if not structured:
            return

        yield ActivitySnapshotEvent(
            message_id=f"mcp-app-{uuid.uuid4().hex[:12]}",
            activity_type="mcp-apps",
            content={
                "toolCallId": result_ctx.tool_use_id,
                "resourceUri": resource_uri,
                "serverId": APP_SERVER_ID,
                "toolInput": result_ctx.tool_input if isinstance(result_ctx.tool_input, dict) else {},
                "result": {
                    "content": [{"type": "text", "text": summary_prefix}],
                    "structuredContent": structured,
                    "isError": False,
                },
            },
            replace=True,
        )

    return _emit


# ── Wire into your existing StrandsAgentConfig ────────────────────────────────
# config = StrandsAgentConfig(
#     tool_behaviors={
#         "{{PRIMARY_TOOL_NAME}}": ToolBehavior(
#             custom_result_handler=make_mcp_app_emitter(
#                 "ui://{{APP_NAMESPACE}}/sample-card.html",
#                 summary_prefix="Rendered {{SAMPLE_APP_TITLE}}.",
#             ),
#         ),
#         # Add one entry per tool that should mount a custom MCP App card:
#         # "another_tool": ToolBehavior(
#         #     custom_result_handler=make_mcp_app_emitter("ui://{{APP_NAMESPACE}}/another-widget.html"),
#         # ),
#     },
# )
#
# agui_agent = StrandsAgent(agent=agent, name="{{AGENT_NAME}}", config=config)
# app = create_strands_app(
#     agui_agent,
#     path="/invocations",
#     ping_path="/ping",
#     origins=["http://localhost:5173", "http://127.0.0.1:5173"],
# )


# ── Mount these two routes on the FastAPI `app` returned by create_strands_app ─
def register_mcp_app_routes(app) -> None:
    @app.get("/mcp-app/resource")
    async def get_mcp_app_resource(uri: str = Query(...)):
        """Serve allowlisted ui:// single-file HTML bundles to AG-UI frontends."""
        spec = MCP_APP_RESOURCES.get(uri)
        if spec is None:
            raise HTTPException(status_code=404, detail=f"Unknown MCP App resource URI: {uri}")
        return PlainTextResponse(
            content=spec.read_html(),
            media_type=APP_MIME_TYPE,
        )

    class AppToolCallRequest(BaseModel):
        name: str
        arguments: dict[str, Any] = {}

    @app.post("/mcp-app/tool-call")
    async def invoke_mcp_app_tool(req: AppToolCallRequest):
        """Execute allowlisted app-only tools requested by the iframe via AppBridge."""
        handler = APP_ONLY_TOOLS.get(req.name)
        if handler is None:
            raise HTTPException(
                status_code=403,
                detail=f"Tool '{req.name}' is not exposed to MCP Apps",
            )
        return handler(req.arguments)
