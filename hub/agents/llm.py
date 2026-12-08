"""One place that talks to Claude. Agents use server-side web search so research is current."""
import logging

from .. import config

log = logging.getLogger(__name__)


def has_credentials() -> bool:
    """API key, or an `ant auth login` profile the SDK can pick up."""
    import os
    from pathlib import Path

    if config.ANTHROPIC_API_KEY or os.getenv("ANTHROPIC_AUTH_TOKEN"):
        return True
    return (Path.home() / ".config" / "anthropic").exists()


def research(system: str, prompt: str, max_searches: int = 8) -> str:
    import anthropic

    client = anthropic.Anthropic(api_key=config.ANTHROPIC_API_KEY or None)
    messages = [{"role": "user", "content": prompt}]
    tools = [{"type": "web_search_20260318", "name": "web_search", "max_uses": max_searches}]
    text_parts: list[str] = []
    for _ in range(4):  # follow pause_turn continuations from long searches
        with client.beta.messages.stream(
            model=config.AGENT_MODEL,
            max_tokens=16000,
            system=system,
            messages=messages,
            tools=tools,
            output_config={"effort": config.AGENT_EFFORT},
            betas=["server-side-fallback-2026-07-01"],
            fallbacks="default",
        ) as stream:
            resp = stream.get_final_message()
        if resp.stop_reason == "refusal":
            raise RuntimeError("model declined this research request")
        text_parts = [b.text for b in resp.content if b.type == "text"]
        if resp.stop_reason != "pause_turn":
            break
        messages.append({"role": "assistant", "content": resp.content})
    return "\n".join(text_parts).strip()


def split_sections(markdown: str) -> list[tuple[str, str]]:
    """Split '## Title' sections into (title, body) notes."""
    out: list[tuple[str, str]] = []
    title, body = None, []
    for line in markdown.splitlines():
        if line.startswith("## "):
            if title:
                out.append((title, "\n".join(body).strip()))
            title, body = line[3:].strip(), []
        elif title:
            body.append(line)
    if title:
        out.append((title, "\n".join(body).strip()))
    if not out and markdown.strip():
        out.append(("Research note", markdown.strip()))
    return out
