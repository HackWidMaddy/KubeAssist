"""AsciiDoc source expansion, cleanup, and section-aware chunking."""

from __future__ import annotations

import hashlib
import math
import re
from pathlib import Path
from typing import Any, Iterator

MAX_CHUNK_TOKENS = 1800
OVERLAP_TOKENS = 120
INCLUDE_RE = re.compile(r"^\s*include::([^\[]+)\[(.*?)\]\s*$")
ATTR_RE = re.compile(r"^\s*:([\w.-]+):\s*(.*?)\s*$")


def _condition(expression: str, attrs: dict[str, str], negate: bool = False) -> bool:
    expression = expression.strip()
    if expression.startswith("ifeval::"):
        expression = expression[len("ifeval::"):].strip().strip("[]")
        expression = re.sub(r"\{([^}]+)\}", lambda m: attrs.get(m.group(1), ""), expression)
        match = re.fullmatch(r"\s*(.*?)\s*(==|!=|>=|<=|>|<)\s*(.*?)\s*", expression)
        if not match:
            return False
        left, op, right = (part.strip().strip("\"'") for part in match.groups())
        if op == "==":
            result = left == right
        elif op == "!=":
            result = left != right
        else:
            try:
                result = {">": float(left) > float(right), "<": float(left) < float(right), ">=": float(left) >= float(right), "<=": float(left) <= float(right)}[op]
            except ValueError:
                result = False
        return not result if negate else result

    # AsciiDoc: commas mean all attributes; plus signs mean any attribute.
    alternatives = [part.strip() for part in expression.split("+")]
    present = lambda name: name in attrs and attrs[name].lower() not in {"false", "0", "no"}
    result = any(all(present(name) for name in alt.split(",") if name) for alt in alternatives)
    return not result if negate else result


def _resolve_include(target: str, source: Path, root: Path, attrs: dict[str, str]) -> Path | None:
    target = re.sub(r"\{([^}]+)\}", lambda m: attrs.get(m.group(1), m.group(0)), target)
    if "{" in target or "}" in target:
        return None
    target = target.replace("\\", "/")
    candidates = [(parent / target).resolve() for parent in source.parents if parent == root or root in parent.parents]
    candidates.append((root / target).resolve())
    for candidate in candidates:
        try:
            candidate.relative_to(root.resolve())
        except ValueError:
            continue
        if candidate.is_file():
            return candidate
    return None


def _select_include_lines(lines: list[str], options: str) -> list[str]:
    tag_match = re.search(r"(?:tags?|tag)::?=([^,\]]+)", options)
    if tag_match:
        wanted = {tag.strip().lstrip("+") for tag in tag_match.group(1).split(";") if tag.strip() and not tag.strip().startswith("-")}
        if wanted:
            selected: list[str] = []
            stack: list[bool] = []
            for line in lines:
                marker = re.match(r"\s*//\s*(tag|end)::([^\[]+)\[\]\s*$", line)
                if marker:
                    kind, name = marker.groups()
                    if kind == "tag":
                        stack.append(name in wanted or (bool(stack) and stack[-1]))
                    elif stack:
                        stack.pop()
                    continue
                if not stack or all(stack):
                    selected.append(line)
            lines = selected
    line_match = re.search(r"lines=([^,\]]+)", options)
    if line_match:
        selected_indices: set[int] = set()
        for span in line_match.group(1).split(";"):
            span = span.strip()
            if not span:
                continue
            if ".." in span:
                first, last = span.split("..", 1)
                start = int(first) if first else 1
                end = int(last) if last else len(lines)
                selected_indices.update(range(start, end + 1))
            else:
                selected_indices.add(int(span))
        lines = [line for n, line in enumerate(lines, 1) if n in selected_indices]
    return lines


def expand_includes(
    text: str,
    source: Path,
    root: Path,
    attrs: dict[str, str] | None = None,
    stack: tuple[Path, ...] = (),
    depth: int = 0,
) -> str:
    """Expand local includes and retain explicit markers for unresolved ones."""
    attrs = attrs if attrs is not None else {}
    if depth > 32 or source.resolve() in stack:
        return f"[Include cycle or nesting limit at {source.name}]"
    active: list[bool] = [True]
    output: list[str] = []
    next_stack = stack + (source.resolve(),)
    for line in text.splitlines():
        # ifeval has one closing bracket; unlike ifdef it does not use `[]`.
        ifeval = re.match(r"^\s*ifeval::\[(.*?)\]\s*$", line)
        directive = re.match(r"^\s*(ifdef|ifndef)::(.*?)\[\]\s*$", line)
        if ifeval:
            active.append(active[-1] and _condition(f"ifeval::{ifeval.group(1)}", attrs))
            continue
        if directive:
            kind, condition = directive.groups()
            active.append(active[-1] and _condition(condition, attrs, negate=(kind == "ifndef")))
            continue
        if re.match(r"^\s*endif::.*\[.*\]\s*$", line):
            if len(active) > 1:
                active.pop()
            continue
        if not active[-1]:
            continue

        include = INCLUDE_RE.match(line)
        if include:
            target, options = include.groups()
            include_path = _resolve_include(target.strip(), source, root, attrs)
            if include_path is None:
                if "optional" not in options:
                    output.append(f"[Referenced AsciiDoc include unavailable: {target.strip()}]")
                continue
            included_raw = include_path.read_text(encoding="utf-8", errors="replace")
            included_raw = "\n".join(_select_include_lines(included_raw.splitlines(), options))
            included = expand_includes(included_raw, include_path, root, attrs, next_stack, depth + 1)
            level = re.search(r"leveloffset=([+-]?\d+)", options)
            if level:
                offset = int(level.group(1))
                included = re.sub(
                    r"(?m)^(={1,6})(\s+)",
                    lambda m: "=" * max(1, min(6, len(m.group(1)) + offset)) + m.group(2),
                    included,
                )
            output.append(included)
            continue

        attribute = ATTR_RE.match(line)
        if attribute:
            name, value = attribute.groups()
            if value == "!":
                attrs.pop(name, None)
            else:
                attrs[name] = value
        output.append(line)
    return "\n".join(output)


def clean_adoc(text: str) -> str:
    """Keep technical text intact; convert headings and literal blocks to Markdown."""
    output: list[str] = []
    in_block = False
    code_block = False
    pending_source = False
    for line in text.splitlines():
        stripped = line.strip()
        if stripped in {"----", "...."}:
            if not in_block:
                code_block = stripped == "...." or pending_source
                output.append("```" if code_block else "---")
                in_block = True
                pending_source = False
            else:
                output.append("```" if code_block else "---")
                in_block = False
                code_block = False
            continue
        if in_block:
            output.append(line)
            continue
        if re.match(r"^\s*\[source(?:,|\])", line):
            pending_source = True
            continue
        if ATTR_RE.match(line) or re.match(r"^\s*//\s*(?:tag|end)::", line):
            continue
        if re.match(r"^\s*(?:include|ifdef|ifndef|ifeval|endif)::", line):
            output.append(line.strip())
            continue
        if re.match(r"^\s*//", line):
            continue
        if re.match(r"^\s*\[.*\]\s*$", line):
            continue
        heading = re.match(r"^(={1,6})\s+(.+)$", line)
        if heading:
            output.append("#" * len(heading.group(1)) + " " + heading.group(2).strip())
            continue
        line = re.sub(r"link:([^\[]+)\[([^\]]*)\]", r"\2 (\1)", line)
        line = re.sub(r"xref:([^\[]+)\[([^\]]*)\]", r"\2 (\1)", line)
        line = re.sub(r"image::?[^\[]+\[([^\]]*)\]", r"\1", line)
        # Strip emphasis markers only when they are actual delimiters; preserve
        # underscores, backticks, and punctuation inside technical identifiers.
        for pattern in (
            r"(?<!\w)\*\*(.+?)\*\*(?!\w)",
            r"(?<!\w)__(.+?)__(?!\w)",
            r"(?<!\w)\*(\S(?:.*?\S)?)\*(?!\w)",
            r"(?<!\w)_([^\s_](?:.*?[^\s_])?)_(?!\w)",
        ):
            line = re.sub(pattern, r"\1", line)
        output.append(line)
    return re.sub(r"\n{3,}", "\n\n", "\n".join(output)).strip()


def estimate_tokens(text: str) -> int:
    """Conservative token estimate that splits identifiers and punctuation."""
    parts = re.findall(r"[A-Za-z]+|[0-9]+|[^\w\s]", text)
    return sum(max(1, math.ceil(len(part) / 3.5)) if part.isalnum() else 1 for part in parts)


def split_chunks(text: str, max_tokens: int = MAX_CHUNK_TOKENS) -> Iterator[tuple[str, str]]:
    """Chunk by section and estimated tokens, keeping code blocks intact where possible."""
    headings: list[tuple[int, str]] = []
    blocks: list[tuple[str, str]] = []
    current: list[str] = []
    code = False
    for line in text.splitlines():
        heading = re.match(r"^(#{1,6})\s+(.+)$", line)
        if heading and not code:
            if current:
                blocks.append(("\n".join(current).strip(), " / ".join(title for _, title in headings)))
                current = []
            level, title = len(heading.group(1)), heading.group(2).strip()
            headings = [(n, t) for n, t in headings if n < level]
            headings.append((level, title))
            continue
        if line.strip() == "```":
            code = not code
        if not line.strip() and current and not code:
            blocks.append(("\n".join(current).strip(), " / ".join(title for _, title in headings)))
            current = []
        elif line or code:
            current.append(line)
    if current:
        blocks.append(("\n".join(current).strip(), " / ".join(title for _, title in headings)))

    chunk_text = ""
    chunk_heading = ""
    for block, heading_path in blocks:
        if not block:
            continue
        contextual = f"Section: {heading_path}\n\n{block}" if heading_path else block
        candidate = f"{chunk_text}\n\n{contextual}" if chunk_text else contextual
        if estimate_tokens(candidate) <= max_tokens:
            chunk_text = candidate
            chunk_heading = heading_path or chunk_heading
            continue
        if chunk_text:
            yield chunk_text, chunk_heading
            tail = " ".join(chunk_text.split()[-OVERLAP_TOKENS:])
            chunk_text = f"{tail}\n\n{contextual}" if tail else contextual
            chunk_heading = heading_path
        else:
            chunk_text, chunk_heading = contextual, heading_path
        if estimate_tokens(chunk_text) > max_tokens:
            lines = chunk_text.splitlines()
            current = ""
            for part in lines:
                candidate = f"{current}\n{part}" if current else part
                if current and estimate_tokens(candidate) > max_tokens:
                    yield current, chunk_heading
                    current = part
                else:
                    current = candidate
            chunk_text = current
    if chunk_text:
        yield chunk_text, chunk_heading


def iter_documents(docs_dir: Path, source_base: str, version: str = "4.18") -> Iterator[dict[str, Any]]:
    excluded = {
        ".github", ".s2i", ".vale", "_attributes", "_converters", "_gemfiles",
        "_templates", "_topic_maps", "contributing", "contributing_to_docs",
        "mod_docs_guide", "modules", "scripts", "snippets", "images",
    }
    for path in sorted(docs_dir.rglob("*.adoc")):
        relative = path.relative_to(docs_dir).as_posix()
        parts = {part.lower() for part in Path(relative).parts}
        if parts & excluded or path.name.lower() in {"readme.adoc", "contributing.adoc"}:
            continue
        try:
            raw = path.read_text(encoding="utf-8", errors="replace")
            # Match the target repository build: enterprise-specific content
            # is active when evaluating conditional blocks.
            expanded = expand_includes(raw, path, docs_dir, attrs={"openshift-enterprise": ""})
            text = clean_adoc(expanded)
        except OSError as exc:
            print(f"Skipping {relative}: {exc}")
            continue
        title_match = re.search(r"(?m)^=\s+(.+)$", raw)
        title = title_match.group(1).strip() if title_match else path.stem.replace("_", " ")
        document_hash = hashlib.sha256(text.encode("utf-8")).hexdigest()
        component = Path(relative).parts[0] if Path(relative).parts else "general"
        lowered = f"{relative} {title}".lower()
        if any(part.startswith("rosa_") or part == "rosa" for part in parts):
            product = "rosa"
        elif any("microshift" in part for part in parts):
            product = "microshift"
        elif any("dedicated" in part or part.startswith("osd") for part in parts):
            product = "openshift-dedicated"
        else:
            product = "openshift"
        if any(token in lowered for token in ("troubleshoot", "debug", "known-issue", "known_issue")):
            document_type = "troubleshooting"
        elif "cli" in lowered or "command" in lowered:
            document_type = "cli_reference"
        elif "api" in lowered or "reference" in lowered:
            document_type = "api_reference"
        else:
            document_type = "product_documentation"
        chunks = split_chunks(text)
        for number, (chunk, heading) in enumerate(chunks):
            if estimate_tokens(chunk) < 20:
                continue
            commands = re.findall(r"(?m)^\s*((?:oc|kubectl|openshift-install)\s+[^\n]+)", chunk)
            yield {
                "text": f"Document: {title}\nPath: {relative}\nSection: {heading}\n\n{chunk}",
                "title": title,
                "path": relative,
                "url": f"{source_base}/{relative}",
                "chunk": number,
                "heading": heading,
                "parent_document": relative,
                "version": version,
                "product": product,
                "component": component,
                "document_type": document_type,
                "commands": commands[:20],
                "content_hash": hashlib.sha256(chunk.encode("utf-8")).hexdigest(),
                "document_hash": document_hash,
                "pipeline_version": 3,
            }
