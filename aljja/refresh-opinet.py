"""Refresh the public, dated fuel-price snapshot. The API key stays on the server."""

from datetime import datetime, timezone
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path
import json
import os

root = Path(__file__).resolve().parent
spec = spec_from_file_location("aljja_api", root / "work24-server.py")
server = module_from_spec(spec)
spec.loader.exec_module(server)
if not server.OPINET_KEY:
    raise SystemExit("OPINET_API_KEY 환경변수가 필요합니다.")
try:
    prices = server.call_opinet()
except Exception:
    raise SystemExit("오피넷 조회에 실패했습니다. 키와 이용 상태를 확인해 주세요.") from None

snapshot = {
    "source": "한국석유공사 오피넷 전국 평균가격",
    "retrievedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
    "prices": prices,
}
target = root / "fuel-prices.json"
temporary = target.with_suffix(".tmp")
temporary.write_text(json.dumps(snapshot, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
os.replace(temporary, target)
print("오피넷 공시가 스냅샷을 갱신했습니다.")
