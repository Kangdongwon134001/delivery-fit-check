"""Build the two browser bundles from their editable source files."""
from pathlib import Path

root = Path(__file__).resolve().parent
for output, sources in {
    "jobs.js": ("jobs-core.js", "market.js"),
    "styles.css": ("styles-core.css", "market.css"),
}.items():
    parts = [(root / source).read_text(encoding="utf-8").rstrip() for source in sources]
    (root / output).write_text("\n\n".join(parts) + "\n", encoding="utf-8")
    print(output)
