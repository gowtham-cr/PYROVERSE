"""Write the OpenAPI schema to backend/openapi.json.

The frontend generates its TypeScript API types from this file
(`npm run gen:api`). CI fails if the committed file is out of date.
"""

import json
from pathlib import Path

from app.main import create_app

out = Path(__file__).resolve().parents[1] / "openapi.json"
# newline="\n": write LF on every platform so the file is byte-identical to the committed copy.
out.write_text(json.dumps(create_app().openapi(), indent=2, sort_keys=True) + "\n", encoding="utf-8", newline="\n")
print(f"wrote {out}")
