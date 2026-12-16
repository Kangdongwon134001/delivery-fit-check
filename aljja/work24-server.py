"""Serve Aljja locally with optional API keys held only on the server."""

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
from xml.etree import ElementTree
from datetime import datetime, timezone, timedelta
import os
import re
import time
import threading
import json
import math
import importlib.util
from concurrent.futures import ThreadPoolExecutor, as_completed


ROOT = Path(__file__).resolve().parent
KEY = os.environ.get("WORK24_AUTH_KEY", "").strip()
SARAMIN_KEY = os.environ.get("SARAMIN_API_KEY", "").strip()
OPINET_KEY = os.environ.get("OPINET_API_KEY", "").strip()
PORT = int(os.environ.get("PORT", "8765"))
ALLOWED_ORIGIN = os.environ.get("ALJJA_ALLOWED_ORIGIN", "").strip().rstrip("/")
PUBLIC_HOST = os.environ.get("ALJJA_PUBLIC_HOST", "").strip().lower()
if ALLOWED_ORIGIN:
    origin = urlsplit(ALLOWED_ORIGIN)
    if (origin.scheme != "https" or not origin.hostname or origin.username or origin.password
            or origin.path or origin.query or origin.fragment
            or not re.fullmatch(r"[a-z0-9.-]+(?::\d{1,5})?", PUBLIC_HOST)):
        raise ValueError("Hosted mode requires an HTTPS origin and a valid ALJJA_PUBLIC_HOST")
UPSTREAM = "https://www.work24.go.kr/cm/openApi/call/wk/"
STATIC = {
    "index.html": "text/html; charset=utf-8",
    "styles.css": "text/css; charset=utf-8",
    "market.css": "text/css; charset=utf-8",
    "market.js": "text/javascript; charset=utf-8",
    "app.js": "text/javascript; charset=utf-8",
    "jobs.js": "text/javascript; charset=utf-8",
    "research.js": "text/javascript; charset=utf-8",
    "compare.js": "text/javascript; charset=utf-8",
    "fuel-prices.json": "application/json; charset=utf-8",
    "public-notices.json": "application/json; charset=utf-8",
    "sw.js": "text/javascript; charset=utf-8",
    "manifest.webmanifest": "application/manifest+json",
    "icon.svg": "image/svg+xml",
    "icon-192.png": "image/png",
    "icon-512.png": "image/png",
    "icon-maskable-512.png": "image/png",
    "work24-source.png": "image/png",
}
CACHE = {}
LOCK = threading.Lock()
CALL_TIMES = []
UPSTREAM_SLOTS = threading.BoundedSemaphore(4)
PUBLIC_SLOTS = threading.BoundedSemaphore(2)
PUBLIC_CALLS = []
SARAMIN_BUDGET = {"day": None, "count": 0}
SARAMIN_LOCK = threading.Lock()
SARAMIN_SLOT = threading.BoundedSemaphore(1)
spec = importlib.util.spec_from_file_location("aljja_public_search", ROOT / "search-public-notices.py")
public_search = importlib.util.module_from_spec(spec)
spec.loader.exec_module(public_search)


class RateLimitError(ValueError):
    pass


def search_public_notices(keyword):
    cache_key = ("public-notices", keyword)
    now = time.monotonic()
    with LOCK:
        cached = CACHE.get(cache_key)
        if cached and now - cached[0] < 600:
            return cached[1]
        PUBLIC_CALLS[:] = [stamp for stamp in PUBLIC_CALLS if now - stamp < 60]
        if len(PUBLIC_CALLS) >= 12:
            raise RateLimitError()
        if not PUBLIC_SLOTS.acquire(blocking=False):
            raise RateLimitError()
        PUBLIC_CALLS.append(now)
    try:
        jobs = public_search.search_live(keyword)
        with LOCK:
            if len(CACHE) >= 64:
                CACHE.clear()
            CACHE[cache_key] = (now, jobs)
        return jobs
    finally:
        PUBLIC_SLOTS.release()


def search_latest_public_notices():
    results, complete = {}, True
    with ThreadPoolExecutor(max_workers=2) as pool:
        futures = [pool.submit(search_public_notices, keyword) for keyword in ("집배원", "소포배달원", "배송기사")]
        for future in as_completed(futures):
            try:
                for job in future.result():
                    results[job["id"]] = job
            except (OSError, ValueError, RuntimeError):
                complete = False
    if not complete and not results:
        raise RuntimeError("Public search unavailable")
    return {"jobs": sorted(results.values(), key=lambda item: item["published"], reverse=True),
            "complete": complete, "checkedAt": datetime.now(timezone(timedelta(hours=9))).isoformat(timespec="minutes")}


def upstream_request(request):
    if not UPSTREAM_SLOTS.acquire(blocking=False):
        raise RateLimitError()
    try:
        if ALLOWED_ORIGIN:
            now = time.monotonic()
            with LOCK:
                CALL_TIMES[:] = [stamp for stamp in CALL_TIMES if now - stamp < 86400]
                if len(CALL_TIMES) >= 1000 or sum(now - stamp < 60 for stamp in CALL_TIMES) >= 60:
                    raise RateLimitError()
                CALL_TIMES.append(now)
        with OPENER.open(request, timeout=15) as response:
            return response.read(2_000_001)
    finally:
        UPSTREAM_SLOTS.release()


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


OPENER = build_opener(NoRedirect())

def search_saramin():
    """Fetch only the approved public job-search endpoint, with a bounded daily budget."""
    if not SARAMIN_SLOT.acquire(blocking=False):
        raise RateLimitError()
    try:
        return _search_saramin()
    finally:
        SARAMIN_SLOT.release()

def _search_saramin():
    cache_key = ("saramin",)
    now = time.monotonic()
    with LOCK:
        cached = CACHE.get(cache_key)
        if cached and now - cached[0] < 3600:
            return cached[1]
        day = datetime.now(timezone(timedelta(hours=9))).date()
    with SARAMIN_LOCK:
        if SARAMIN_BUDGET["day"] != day:
            SARAMIN_BUDGET.update(day=day, count=0)
        if SARAMIN_BUDGET["count"] + 6 > 480:
            raise RateLimitError()
        SARAMIN_BUDGET["count"] += 6
    jobs = {}
    role = re.compile(r"택배\s*기사|배송\s*기사|배달\s*기사|납품\s*기사|배송원|배달원|택배원|집배원")
    excluded = re.compile(r"합격|면접|서류전형|취소|모니터링|운영|관리|기획|전략|센터장|사무원|발표|manager|operation|monitor", re.I)
    for keyword in ("택배기사", "배송기사", "배달기사", "납품기사", "배송원", "배달원"):
        url = "https://oapi.saramin.co.kr/job-search?" + urlencode({
            "access-key": SARAMIN_KEY, "keywords": keyword, "start": "0", "count": "50", "sort": "pd"})
        request = Request(url, headers={"Accept": "application/json"})
        with OPENER.open(request, timeout=12) as response:
            raw = response.read(2_000_001)
        if len(raw) > 2_000_000:
            raise ValueError("Invalid response")
        data = json.loads(raw)
        items = data.get("jobs", {}).get("job", [])
        if not isinstance(items, list):
            raise ValueError("Invalid response")
        for item in items:
            job_id = str(item.get("id", ""))
            title = str((item.get("position") or {}).get("title") or "").strip()
            original = urlsplit(str(item.get("url") or ""))
            if (not re.fullmatch(r"\d{1,12}", job_id) or not role.search(title) or excluded.search(title)
                    or str(item.get("active")) != "1" or original.hostname not in {"www.saramin.co.kr", "saramin.co.kr"}
                    or original.path != "/zf_user/jobs/relay/view"
                    or parse_qs(original.query).get("rec_idx", [""])[0] != job_id):
                continue
            expires = int(item.get("expiration-timestamp") or 0)
            close_type = str((item.get("close-type") or {}).get("code") or "")
            if close_type == "1" and expires and expires < datetime.now().timestamp():
                continue
            published = int(item.get("posting-timestamp") or 0)
            link = "https://www.saramin.co.kr/zf_user/jobs/relay/view?" + urlencode({
                "rec_idx": job_id, "utm_source": "job-search-api", "utm_medium": "api",
                "utm_campaign": "saramin-job-search-api"})
            company = item.get("company") or {}
            company_name = (company.get("detail") or {}).get("name") or company.get("name") or ""
            jobs[job_id] = {
                "id": job_id, "title": title[:200], "company": str(company_name)[:100],
                "location": str(((item.get("position") or {}).get("location") or {}).get("name") or "")[:120],
                "salary": str((item.get("salary") or {}).get("name") or "")[:100], "url": link,
                "updated": datetime.fromtimestamp(published, timezone.utc).date().isoformat() if 0 < published < 253402214400 else "",
                "deadline": datetime.fromtimestamp(expires + 9 * 3600, timezone.utc).date().isoformat()
                    if close_type == "1" and 0 < expires < 253402214400 - 9 * 3600 else ""}
    result = sorted(jobs.values(), key=lambda item: item["updated"], reverse=True)
    with LOCK:
        CACHE[cache_key] = (now, result)
    return result


def call_work24(detail=False, keyword="", job_id="", employment="1"):
    params = {"authKey": KEY, "callTp": "D" if detail else "L", "returnType": "XML"}
    if detail:
        params.update(wantedAuthNo=job_id, infoSvc="VALIDATION")
        endpoint = "callOpenApiSvcInfo210D01.do"
    else:
        params.update(startPage="1", display="30", keyword=keyword, empTpGb=employment)
        endpoint = "callOpenApiSvcInfo210L01.do"
    cache_key = (detail, keyword, job_id, employment)
    now = time.monotonic()
    with LOCK:
        cached = CACHE.get(cache_key)
        if cached and now - cached[0] < 60:
            return cached[1]
    request = Request(UPSTREAM + endpoint + "?" + urlencode(params), headers={"Accept": "application/xml"})
    data = upstream_request(request)
    if len(data) > 2_000_000 or b"<!DOCTYPE" in data.upper() or b"<!ENTITY" in data.upper():
        raise ValueError("Invalid XML")
    root = ElementTree.fromstring(data)
    expected = "wantedDtl" if detail else "wantedRoot"
    if root.tag != expected:
        raise ValueError("Unexpected response")
    with LOCK:
        if len(CACHE) >= 64:
            CACHE.clear()
        CACHE[cache_key] = (now, root)
    return root


def field(node, name):
    return (node.findtext(name) or "").strip()


def original_url(job_id):
    return ("https://www.work24.go.kr/wk/a/b/1500/empDetailAuthView.do?"
            + urlencode({"wantedAuthNo": job_id, "infoTypeCd": "VALIDATION",
                         "infoTypeGroup": "tb_workinfoworknet"}))


def modified_at(value):
    digits = re.sub(r"\D", "", value)
    try:
        date = datetime.strptime(digits[:14].ljust(14, "0"), "%Y%m%d%H%M%S")
        return date.replace(tzinfo=timezone(timedelta(hours=9))).isoformat()
    except ValueError:
        return ""


def list_jobs(root):
    jobs = []
    for item in root.findall("wanted"):
        job_id = field(item, "wantedAuthNo")
        if not re.fullmatch(r"[A-Z0-9]{5,30}", job_id, re.I):
            continue
        salary = " ".join(filter(None, [field(item, "salTpNm"), field(item, "sal")]))
        jobs.append({"id": job_id, "title": field(item, "title"), "company": field(item, "company"),
                     "location": field(item, "region"), "salary": salary, "url": original_url(job_id),
                     "updated": modified_at(field(item, "smodifyDtm"))})
    return jobs


def detail_job(root):
    info = root.find("wantedInfo")
    if info is None:
        raise ValueError("Missing details")
    lines = [field(info, key) for key in ("salTpNm", "workdayWorkhrCont", "jobCont")]
    corp = root.find("corpInfo")
    return {"description": "\n".join(filter(None, lines))[:7800],
            "title": field(info, "wantedTitle"), "company": field(corp, "corpNm") if corp is not None else "",
            "location": field(info, "workRegion"),
            "salary": field(info, "salTpNm")}


def fuel_prices(root):
    if root.tag != "RESULT":
        raise ValueError("Unexpected fuel response")
    prices = {}
    for oil in root.findall("OIL"):
        product = field(oil, "PRODCD")
        date = field(oil, "TRADE_DT")
        try:
            price = float(field(oil, "PRICE"))
        except ValueError:
            continue
        if product in {"B027", "D047", "K015"} and re.fullmatch(r"\d{8}", date) and math.isfinite(price) and 0 < price < 10000:
            prices[product] = {"price": price, "date": date}
    if not prices:
        raise ValueError("Missing fuel prices")
    return prices


def call_opinet():
    cache_key = ("opinet",)
    now = time.monotonic()
    with LOCK:
        cached = CACHE.get(cache_key)
        if cached and now - cached[0] < 1800:
            return cached[1]
    url = "https://www.opinet.co.kr/api/avgAllPrice.do?" + urlencode({"out": "xml", "certkey": OPINET_KEY})
    data = upstream_request(Request(url, headers={"Accept": "application/xml"}))
    if len(data) > 2_000_000 or b"<!DOCTYPE" in data.upper() or b"<!ENTITY" in data.upper():
        raise ValueError("Invalid XML")
    prices = fuel_prices(ElementTree.fromstring(data))
    with LOCK:
        CACHE[cache_key] = (now, prices)
    return prices


class Handler(BaseHTTPRequestHandler):
    server_version = "AljjaLocal/1"

    def log_message(self, format, *args):
        pass

    def send_bytes(self, status, body, content_type, no_store=False):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        if ALLOWED_ORIGIN and self.headers.get("Origin") == ALLOWED_ORIGIN:
            self.send_header("Access-Control-Allow-Origin", ALLOWED_ORIGIN)
            self.send_header("Vary", "Origin")
        if no_store:
            self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def send_json(self, status, data):
        self.send_bytes(status, json.dumps(data, ensure_ascii=False).encode("utf-8"),
                        "application/json; charset=utf-8", True)

    def do_OPTIONS(self):
        headers = {part.strip().lower() for part in self.headers.get("Access-Control-Request-Headers", "").split(",") if part.strip()}
        if (not ALLOWED_ORIGIN or self.headers.get("Host", "").lower() != PUBLIC_HOST
                or self.headers.get("Origin") != ALLOWED_ORIGIN
                or self.headers.get("Access-Control-Request-Method") != "GET"
                or not headers.issubset({"cache-control", "pragma"})
                or not urlsplit(self.path).path.startswith("/api/")):
            return self.send_json(403, {"error": "허용되지 않은 요청이에요."})
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", ALLOWED_ORIGIN)
        self.send_header("Access-Control-Allow-Methods", "GET")
        self.send_header("Access-Control-Allow-Headers", "Cache-Control, Pragma")
        self.send_header("Vary", "Origin")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self):
        allowed_hosts = {PUBLIC_HOST} if ALLOWED_ORIGIN else {f"127.0.0.1:{PORT}", f"localhost:{PORT}"}
        if self.headers.get("Host", "").lower() not in allowed_hosts:
            return self.send_json(403, {"error": "허용되지 않은 호스트예요."})
        parsed = urlsplit(self.path)
        if parsed.path == "/healthz":
            return self.send_bytes(200, b"ok", "text/plain; charset=utf-8", True)
        if ALLOWED_ORIGIN:
            if not parsed.path.startswith("/api/") or self.headers.get("Origin") != ALLOWED_ORIGIN:
                return self.send_json(403, {"error": "허용되지 않은 요청이에요."})
        elif parsed.path.startswith("/api/") and self.headers.get("Sec-Fetch-Site", "same-origin") not in {"same-origin", "none"}:
            return self.send_json(403, {"error": "외부 요청은 허용하지 않아요."})
        if parsed.path == "/api/status":
            return self.send_json(200, {"work24": bool(KEY), "saramin": bool(SARAMIN_KEY), "opinet": bool(OPINET_KEY), "publicSearch": True})
        if parsed.path == "/runtime-config.js":
            config = ("window.ALJJA_WORK24_ENABLED = " + ("true" if KEY else "false") + ";\n"
                      + "window.ALJJA_OPINET_ENABLED = " + ("true" if OPINET_KEY else "false") + ";\n"
                      + "window.ALJJA_PUBLIC_SEARCH_ENABLED = true;")
            return self.send_bytes(200, config.encode(),
                                   "text/javascript; charset=utf-8", True)
        if parsed.path == "/api/public-notices":
            query = parse_qs(parsed.query)
            if query.get("mode", [""])[0] == "latest":
                try:
                    return self.send_json(200, search_latest_public_notices())
                except (OSError, ValueError, RuntimeError):
                    return self.send_json(502, {"error": "나라일터 검색에 연결하지 못했어요."})
            keyword = query.get("keyword", [""])[0].strip()
            if not re.fullmatch(r"[가-힣a-zA-Z0-9 ]{2,25}", keyword):
                return self.send_json(400, {"error": "검색어는 2~25자로 입력해 주세요."})
            try:
                return self.send_json(200, {"jobs": search_public_notices(keyword)})
            except RateLimitError:
                return self.send_json(429, {"error": "검색 요청이 많아요. 잠시 후 다시 시도해 주세요."})
            except (OSError, ValueError, RuntimeError):
                return self.send_json(502, {"error": "나라일터 검색에 연결하지 못했어요."})
        if parsed.path == "/api/saramin/jobs":
            if not SARAMIN_KEY:
                return self.send_json(503, {"error": "승인된 사람인 인증키가 필요해요."})
            try:
                return self.send_json(200, {"jobs": search_saramin()})
            except RateLimitError:
                return self.send_json(429, {"error": "사람인 조회 한도에 도달했어요."})
            except (HTTPError, URLError, TimeoutError, ValueError, TypeError, OverflowError):
                return self.send_json(502, {"error": "사람인 조회에 실패했어요. 승인 상태를 확인하세요."})
        if parsed.path == "/api/opinet/prices":
            if not OPINET_KEY:
                return self.send_json(503, {"error": "오피넷 인증키가 필요해요."})
            try:
                return self.send_json(200, {"prices": call_opinet()})
            except RateLimitError:
                return self.send_json(429, {"error": "조회 한도에 도달했어요. 잠시 후 다시 시도해 주세요."})
            except (HTTPError, URLError, TimeoutError, ValueError, ElementTree.ParseError):
                return self.send_json(502, {"error": "오피넷 조회에 실패했어요. 인증키와 이용 상태를 확인하세요."})
        if parsed.path.startswith("/api/work24/"):
            if not KEY:
                return self.send_json(503, {"error": "승인된 인증키가 필요해요."})
            query = parse_qs(parsed.query)
            try:
                if parsed.path == "/api/work24/jobs":
                    keyword = query.get("keyword", ["배송"])[0].strip()
                    employment = query.get("employment", ["1"])[0]
                    if not 1 <= len(keyword) <= 40 or employment not in {"1", "2"}:
                        return self.send_json(400, {"error": "검색어를 확인해 주세요."})
                    return self.send_json(200, {"jobs": list_jobs(call_work24(keyword=keyword, employment=employment))})
                if parsed.path == "/api/work24/job":
                    job_id = query.get("id", [""])[0]
                    if not re.fullmatch(r"[A-Z0-9]{5,30}", job_id, re.I):
                        return self.send_json(400, {"error": "공고 번호를 확인해 주세요."})
                    return self.send_json(200, detail_job(call_work24(detail=True, job_id=job_id)))
                return self.send_json(404, {"error": "찾을 수 없어요."})
            except RateLimitError:
                return self.send_json(429, {"error": "조회 한도에 도달했어요. 잠시 후 다시 시도해 주세요."})
            except (HTTPError, URLError, TimeoutError, ValueError, ElementTree.ParseError):
                return self.send_json(502, {"error": "고용24 조회에 실패했어요. 키와 승인 상태를 확인하세요."})
        name = "index.html" if parsed.path == "/" else parsed.path.removeprefix("/")
        if name not in STATIC:
            return self.send_json(404, {"error": "찾을 수 없어요."})
        return self.send_bytes(200, (ROOT / name).read_bytes(), STATIC[name])


if __name__ == "__main__":
    print(f"알짜 API 서버 포트 {PORT}" if ALLOWED_ORIGIN else f"알짜 실행 http://127.0.0.1:{PORT}/")
    print("고용24 연동 " + ("설정됨" if KEY else "미설정 · WORK24_AUTH_KEY 환경변수 필요"))
    print("오피넷 연동 " + ("설정됨" if OPINET_KEY else "미설정 · OPINET_API_KEY 환경변수 필요"))
    ThreadingHTTPServer(("0.0.0.0" if ALLOWED_ORIGIN else "127.0.0.1", PORT), Handler).serve_forever()
