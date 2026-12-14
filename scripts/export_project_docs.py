"""Export the approved root documents for the ChatGPT project."""

from datetime import datetime
import os
from pathlib import Path
import re
import subprocess
import tempfile


ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "PROJECT_DOCS.md"
DOCUMENTS = (
    "CHATGPT_INSTRUCTIONS.md",
    "AGENTS.md",
    "PROJECT_CONTEXT.md",
    "PROJECT_STATUS.md",
    "DECISIONS.md",
    "ROADMAP.md",
    "INFRASTRUCTURE_ACCEPTANCE.md",
    "RELEASE_READINESS.md",
    "ARCHITECTURE.md",
    "PRODUCT_SPEC.md",
    "FEATURE_MATRIX.md",
    "UI_GUIDELINES.md",
    "SEO_AUDIT.md",
    "REGIONAL_SEO.md",
    "ANALYTICS.md",
    "COMMERCIAL_STRATEGY.md",
    "STAGE_4_ACCEPTANCE.md",
    "CHANGELOG.md",
)

# Reject common accidental disclosures without logging or rewriting the content.
SENSITIVE = re.compile(
    r"-----BEGIN [A-Z ]*PRIVATE KEY-----|\b\d{5,20}:[\w-]{25,}"
    r"|\b(?:github_pat_|ghp_|sk-)[\w-]{20,}"
    r"|(?im:^\s*(?:password|token|api_key|secret)\s*[:=]\s*\S+)"
    r"|[\w.+-]+@[\w.-]+\.[a-zA-Z]{2,}|\+7(?:[ ()-]*\d){10}\b"
)


def git(*args):
    return subprocess.check_output(
        ["git", *args], cwd=ROOT, encoding="utf-8"
    ).strip()


def export():
    if len(set(DOCUMENTS)) != len(DOCUMENTS) or OUTPUT.name in DOCUMENTS:
        raise ValueError("Invalid document list")
    sections = []
    toc = []
    for name in DOCUMENTS:
        path = ROOT / name
        if path.is_symlink() or not path.is_file():
            raise ValueError(f"Missing or invalid document: {name}")
        data = path.read_bytes()
        if SENSITIVE.search(data.decode("utf-8")):
            raise ValueError(f"Possible sensitive data in {name}")
        anchor = name.removesuffix(".md").lower()
        toc.append(f"- [{name}](#{anchor})")
        sections.append(f"\n\n---\n\n# {name}\n\n".encode() + data)

    head = git("rev-parse", "HEAD")
    branch = git("branch", "--show-current") or "detached HEAD"
    dirty = git("status", "--porcelain=v1", "--untracked-files=normal")
    header = "\n".join([
        "# Глубина. — проектная документация",
        "",
        f"- Сформировано {datetime.now().astimezone().isoformat(timespec='seconds')}",
        f"- Ветка: {branch}",
        f"- HEAD: {head}",
        f"- Рабочее дерево: {'есть изменения' if dirty else 'чистое'}",
        "",
        "## Оглавление",
        "",
        *toc,
    ])
    stream = tempfile.NamedTemporaryFile(
        dir=ROOT, prefix=".PROJECT_DOCS.", suffix=".tmp", delete=False
    )
    temp = Path(stream.name)
    try:
        with stream:
            stream.write(header.encode("utf-8"))
            stream.writelines(sections)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temp, OUTPUT)
    finally:
        temp.unlink(missing_ok=True)


if __name__ == "__main__":
    try:
        export()
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        raise SystemExit(f"Export failed: {error}")
    print(f"{OUTPUT} ({len(DOCUMENTS)} documents, {OUTPUT.stat().st_size} bytes)")
