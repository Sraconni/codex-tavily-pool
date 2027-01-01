"""Exa Search and Contents adapters. Only the transport receives credentials.

Reference: https://exa.ai/docs/reference/search and /reference/get-contents.
The subset of MCP inputs matches exa-labs/exa-mcp-server's webSearch and
webFetch tools. No hosted MCP, administrator endpoints or implicit retries.
"""

import math
import re
from urllib.parse import urlsplit


def tool(name, description, required, fields):
    return {
        "name": name,
        "description": description,
        "inputSchema": {
            "type": "object",
            "required": [required],
            "properties": fields,
            "additionalProperties": False,
        },
        "annotations": {
            "readOnlyHint": True,
            "openWorldHint": True,
            "destructiveHint": False,
            "idempotentHint": False,
        },
    }


TOOLS = [
    tool(
        "web_search_exa",
        "Search using Exa and return sources with highlights.",
        "query",
        {
            "query": {"type": "string", "minLength": 1, "maxLength": 10000},
            "numResults": {"type": "integer", "minimum": 1, "maximum": 20, "default": 8},
        },
    ),
    tool(
        "web_fetch_exa",
        "Read page text with Exa. Batch up to 20 HTTP(S) URLs.",
        "urls",
        {
            "urls": {
                "type": "array",
                "items": {"type": "string", "maxLength": 8192},
                "minItems": 1,
                "maxItems": 20,
            },
            "maxCharacters": {"type": "integer", "minimum": 1, "maximum": 100000, "default": 3000},
        },
    ),
]
CHANNELS = {"web_search_exa": "search", "web_fetch_exa": "contents"}
KEY_BUDGET = "API_KEY_BUDGET_EXCEEDED"
TEAM_BUDGETS = {"NO_MORE_CREDITS", "TEAM_BUDGET_EXCEEDED"}


def error_code(data):
    """Use only documented machine-readable tags. Never return error bodies."""
    if not isinstance(data, dict):
        return ""
    error = data.get("error")
    code = (error.get("code") if isinstance(error, dict) else None) or data.get("tag") or data.get("code")
    return code if isinstance(code, str) and code in TEAM_BUDGETS | {KEY_BUDGET} else ""


def body(channel, args):
    if channel == "search":
        query = args["query"].strip()
        if not query:
            raise ValueError("Expected a nonempty query.")
        return {
            "query": query,
            "type": "auto",
            "numResults": args.get("numResults", 8),
            "contents": {"highlights": True},
        }
    if channel != "contents":
        raise ValueError("Unknown channel.")
    urls = args["urls"]
    for url in urls:
        part = urlsplit(url)
        if (
            part.scheme not in ("https", "http")
            or not part.hostname
            or part.username is not None
            or part.password is not None
            or re.search(r"[\x00-\x20\\]", url)
        ):
            raise ValueError("Expected HTTP(S) URLs without credentials.")
        # Accessing .port checks that an explicit port is valid.
        _ = part.port
    return {"urls": urls, "text": {"maxCharacters": args.get("maxCharacters", 3000)}}


def cost_nanos(data):
    cost = data.get("costDollars") if isinstance(data, dict) else None
    total = cost.get("total") if isinstance(cost, dict) else None
    if type(total) in (float, int) and 0 <= total <= 1e6 and math.isfinite(total):
        return round(total * 1_000_000_000)
    return None


def result(channel, data, request):
    """Keep attribution and partial failure information, and bound the context."""
    if not isinstance(data, dict) or not isinstance(data.get("results"), list):
        raise ValueError("Missing results.")
    out = {"results": []}
    limit = request.get("text", {}).get("maxCharacters", 3000)
    remaining = 250000
    count = request.get("numResults", len(request.get("urls", [])))
    for item in data["results"][:count]:
        if not isinstance(item, dict) or not isinstance(item.get("url"), str):
            continue
        entry = {
            k: item[k][:8192]
            for k in ("url", "title", "publishedDate", "author")
            if isinstance(item.get(k), str)
        }
        text = item.get("text")
        if isinstance(text, str):
            entry["text"] = text[: min(remaining, limit)]
            remaining -= len(entry["text"])
            if len(entry["text"]) < len(text):
                entry["truncated"] = True
        highlights = item.get("highlights")
        if isinstance(highlights, list):
            entry["highlights"] = []
            for line in highlights[:12]:
                if isinstance(line, str) and remaining > 0:
                    excerpt = line[: min(remaining, 4000)]
                    entry["highlights"].append(excerpt)
                    remaining -= len(excerpt)
        out["results"].append(entry)
    if channel == "contents":
        failures = []
        statuses = data.get("statuses")
        for item in statuses[:count] if isinstance(statuses, list) else []:
            if not isinstance(item, dict) or item.get("status") != "error":
                continue
            error = item.get("error")
            tag = error.get("tag") if isinstance(error, dict) else None
            failures.append(
                {
                    "url": str(item.get("id") or "")[:8192],
                    "reason": tag
                    if isinstance(tag, str) and re.fullmatch("[A-Z0-9_]{1,64}", tag)
                    else "FETCH_FAILED",
                }
            )
        out["failed_results"] = failures
    cost = cost_nanos(data)
    if cost is not None:
        out["costDollars"] = {"total": cost / 1_000_000_000}
    return out
