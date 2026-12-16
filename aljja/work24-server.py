"""Serve Aljja locally with an approved Work24 key held only on the server."""

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
from xml.etree import ElementTree
import os
import re
import time
import threading
import json


ROOT = Path(__file__).resolve().parent
KEY = os.environ.get("WORK24_AUTH_KEY", "").strip()
PORT = int(os.environ.get("PORT", "8765"))
UPSTREAM = "https://www.work24.go.kr/cm/openApi/call/wk/"
STATIC = {
    "index.html": "text/html; charset=utf-8",
    "styles.css": "text/css; charset=utf-8",
    "app.js": "text/javascript; charset=utf-8",
    "jobs.js": "text/javascript; charset=utf-8",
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


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


OPENER = build_opener(NoRedirect())


def call_work24(detail=False, keyword="", job_id=""):
    params = {"authKey": KEY, "callTp": "D" if detail else "L", "returnType": "XML"}
    if detail:
        params.update(wantedAuthNo=job_id, infoSvc="VALIDATION")
        endpoint = "callOpenApiSvcInfo210D01.do"
    else:
        params.update(startPage="1", display="30", keyword=keyword)
        endpoint = "callOpenApiSvcInfo210L01.do"
    cache_key = (detail, keyword, job_id)
    now = time.monotonic()
    with LOCK:
        cached = CACHE.get(cache_key)
        if cached and now - cached[0] < 60:
            return cached[1]
    request = Request(UPSTREAM + endpoint + "?" + urlencode(params), headers={"Accept": "application/xml"})
    with OPENER.open(request, timeout=15) as response:
        data = response.read(2_000_001)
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


def list_jobs(root):
    jobs = []
    for item in root.findall("wanted"):
        job_id = field(item, "wantedAuthNo")
        if not re.fullmatch(r"[A-Z0-9]{5,30}", job_id, re.I):
            continue
        salary = " ".join(filter(None, [field(item, "salTpNm"), field(item, "sal")]))
        jobs.append({"id": job_id, "title": field(item, "title"), "company": field(item, "company"),
                     "location": field(item, "region"), "salary": salary, "url": original_url(job_id)})
    return jobs


def detail_job(root):
    info = root.find("wantedInfo")
    if info is None:
        raise ValueError("Missing details")
    lines = [field(info, key) for key in ("salTpNm", "workdayWorkhrCont", "jobCont")]
    return {"description": "\n".join(filter(None, lines))[:7800]}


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
        if no_store:
            self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def send_json(self, status, data):
        self.send_bytes(status, json.dumps(data, ensure_ascii=False).encode("utf-8"),
                        "application/json; charset=utf-8", True)

    def do_GET(self):
        allowed_hosts = {f"127.0.0.1:{PORT}", f"localhost:{PORT}"}
        if self.headers.get("Host", "") not in allowed_hosts:
            return self.send_json(403, {"error": "허용되지 않은 호스트예요."})
        parsed = urlsplit(self.path)
        if parsed.path == "/runtime-config.js":
            value = "true" if KEY else "false"
            return self.send_bytes(200, f"window.ALJJA_WORK24_ENABLED = {value};".encode(),
                                   "text/javascript; charset=utf-8", True)
        if parsed.path.startswith("/api/work24/"):
            if self.headers.get("Sec-Fetch-Site", "same-origin") not in {"same-origin", "none"}:
                return self.send_json(403, {"error": "외부 요청은 허용하지 않아요."})
            if not KEY:
                return self.send_json(503, {"error": "승인된 인증키가 필요해요."})
            query = parse_qs(parsed.query)
            try:
                if parsed.path == "/api/work24/jobs":
                    keyword = query.get("keyword", ["배송"])[0].strip()
                    if not 1 <= len(keyword) <= 40:
                        return self.send_json(400, {"error": "검색어를 확인해 주세요."})
                    return self.send_json(200, {"jobs": list_jobs(call_work24(keyword=keyword))})
                if parsed.path == "/api/work24/job":
                    job_id = query.get("id", [""])[0]
                    if not re.fullmatch(r"[A-Z0-9]{5,30}", job_id, re.I):
                        return self.send_json(400, {"error": "공고 번호를 확인해 주세요."})
                    return self.send_json(200, detail_job(call_work24(detail=True, job_id=job_id)))
                return self.send_json(404, {"error": "찾을 수 없어요."})
            except (HTTPError, URLError, TimeoutError, ValueError, ElementTree.ParseError):
                return self.send_json(502, {"error": "고용24 조회에 실패했어요. 키와 승인 상태를 확인하세요."})
        name = "index.html" if parsed.path == "/" else parsed.path.removeprefix("/")
        if name not in STATIC:
            return self.send_json(404, {"error": "찾을 수 없어요."})
        return self.send_bytes(200, (ROOT / name).read_bytes(), STATIC[name])


if __name__ == "__main__":
    print(f"알짜 실행 http://127.0.0.1:{PORT}/")
    print("고용24 연동 " + ("설정됨" if KEY else "미설정 · WORK24_AUTH_KEY 환경변수 필요"))
    ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
