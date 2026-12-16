"""Search the public recruitment page and save link metadata only. No notice bodies."""

from datetime import datetime, timedelta, timezone
from html.parser import HTMLParser
import json
from pathlib import Path
import re
import socket
import sys
import time
from functools import lru_cache
from urllib import error, parse, request, robotparser

BASE = 'https://www.gojobs.go.kr'
LIST = BASE + '/apmList.do'
AGENT = 'AljjaNoticeSearch/1.0 (+https://kangdongwon134001.github.io/delivery-fit-check/aljja/)'
KST = timezone(timedelta(hours=9))
KEYWORDS = ('집배원', '소포배달원', '택배기사', '배송기사', '배달원', '납품기사')
ROLE = re.compile(r'집배원|소포\s*배달원|택배\s*기사|배송\s*기사|배달\s*기사|납품\s*기사|배송원|배달원|택배원|납품운전원')
EXCLUDE = re.compile(r'합격|면접|서류전형|취소|모니터링|운영|관리자|관리직|사무원|발표')
OUTPUT = Path(__file__).with_name('public-notices.json')


class NoticeTable(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.in_table = False
        self.found_table = False
        self.in_row = False
        self.in_cell = False
        self.rows = []
        self.cells = []
        self.link = ''

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == 'table' and attrs.get('id') == 'apmTbl':
            self.in_table = True
            self.found_table = True
        if not self.in_table:
            return
        if tag == 'tr':
            self.in_row, self.cells, self.link = True, [], ''
        elif tag == 'td' and self.in_row:
            self.in_cell = True
            self.cells.append('')
        elif tag == 'a' and self.in_cell:
            href = attrs.get('href', '')
            match = re.fullmatch(r"javascript:fn_apmView\('020',\s*'(\d+)'\)", href)
            if match:
                self.link = '/apmView.do?empmnsn=' + match.group(1)

    def handle_data(self, data):
        if self.in_cell and self.cells:
            self.cells[-1] += data

    def handle_endtag(self, tag):
        if not self.in_table:
            return
        if tag == 'td':
            self.in_cell = False
        elif tag == 'tr' and self.in_row:
            if self.link and len(self.cells) == 6:
                self.rows.append(([' '.join(c.split()) for c in self.cells[1:5]], self.link))
            self.in_row = False
        elif tag == 'table':
            self.in_table = False


class NoticeLocation(HTMLParser):
    """Read only the labelled work location from a public detail page."""
    def __init__(self):
        super().__init__()
        self.row, self.cell, self.location = None, None, ''

    def handle_starttag(self, tag, attrs):
        if tag == 'tr':
            self.row, self.cell = [], None
        elif tag in ('th', 'td') and self.row is not None:
            self.cell = []

    def handle_data(self, data):
        if self.cell is not None:
            self.cell.append(data)

    def handle_endtag(self, tag):
        if tag in ('th', 'td') and self.cell is not None and self.row is not None:
            self.row.append(' '.join(''.join(self.cell).split()))
            self.cell = None
        elif tag == 'tr' and self.row is not None:
            if len(self.row) >= 2 and self.row[0] == '근무지역':
                value = self.row[1]
                if re.fullmatch(r'[가-힣0-9 .·,()/~-]{2,80}', value):
                    self.location = value
            self.row, self.cell = None, None


def enrich_locations(notices, previous, now):
    """Refresh a bounded number of detail fields; retain verified values on failure."""
    deadline = time.monotonic() + 90
    for item in notices.values():
        old = previous.get(item['id'], {})
        if old.get('locationSource') == 'notice':
            item.update({key: old[key] for key in ('location', 'locationSource', 'locationCheckedAt') if key in old})
            try:
                checked = datetime.fromisoformat(old['locationCheckedAt'])
                if now - checked < timedelta(hours=24):
                    continue
            except (KeyError, ValueError, TypeError):
                pass
        if time.monotonic() >= deadline:
            continue
        try:
            check_public_search(item['url'])
            req = request.Request(item['url'], headers={'User-Agent': AGENT, 'Accept': 'text/html'})
            with open_public(req, timeout=8, attempts=1) as response:
                parser = NoticeLocation()
                parser.feed(response.read(2_000_000).decode('utf-8', errors='replace'))
            if parser.location:
                item.update(location=parser.location, locationSource='notice',
                            locationCheckedAt=now.isoformat(timespec='minutes'))
        except (OSError, ValueError, RuntimeError):
            pass
        time.sleep(2)


def date_value(value):
    for fmt in ('%Y-%m-%d', '%Y.%m.%d'):
        try:
            return datetime.strptime(value, fmt).date().isoformat()
        except ValueError:
            pass
    return ''


def open_public(req, timeout=12, attempts=3):
    """Retry transient network failures without changing the requested source."""
    for attempt in range(attempts):
        try:
            return request.urlopen(req, timeout=timeout)
        except (TimeoutError, ConnectionError, error.URLError) as exc:
            # HTTP errors describe a response from the source, so do not retry them.
            if isinstance(exc, error.HTTPError) or attempt + 1 == attempts:
                raise
            time.sleep(2 ** (attempt + 1))


@lru_cache(maxsize=2)
def public_robots(hour):
    robots = robotparser.RobotFileParser()
    with open_public(request.Request(BASE + '/robots.txt', headers={'User-Agent': AGENT}), timeout=15) as response:
        robots.parse(response.read(256_000).decode('utf-8', errors='replace').splitlines())
    return robots


def check_public_search(url=LIST):
    robots = public_robots(int(time.monotonic() // 3600))
    if not robots.can_fetch(AGENT, url):
        raise RuntimeError('Public notice search is disallowed by robots.txt')
    return True


def search_page(keyword, page, attempts=2):
    form = {'menuNo': '401', 'selMenuNo': '400', 'searchJobsecode': '020',
            'searchKeyword': keyword, 'pageIndex': str(page)}
    url = LIST + '?' + parse.urlencode(form)
    check_public_search(url)
    req = request.Request(url, headers={'User-Agent': AGENT, 'Accept': 'text/html'})
    for attempt in range(attempts):
        try:
            with open_public(req, timeout=12, attempts=1) as response:
                if response.status != 200:
                    raise RuntimeError('Unexpected response from public notice search')
                html = response.read(2_000_000).decode('utf-8', errors='replace')
            break
        except OSError:
            if attempt + 1 == attempts:
                raise
            time.sleep(4)
    parser = NoticeTable()
    parser.feed(html)
    if not parser.found_table:
        raise RuntimeError('Public notice search did not return a table')
    return parser.rows


def collect_notices(rows, today):
    notices = []
    for (title, company, published, deadline), link in rows:
        published, deadline = date_value(published), date_value(deadline)
        if not published or not deadline or deadline < today.isoformat():
            continue
        if not ROLE.search(title) or EXCLUDE.search(title) or not re.search(r'채용|모집', title):
            continue
        city = re.search(r'([가-힣]{2,8})우체국', title)
        notices.append({
            'id': link.rsplit('=', 1)[1], 'title': title[:200], 'company': company[:100],
            'location': (city.group(1) + ' 지역') if city else '지역 원문 확인',
            'locationSource': 'title',
            'published': published, 'deadline': deadline, 'url': BASE + link
        })
    return notices


def deduplicate(notices):
    unique = {}
    for item in sorted(notices, key=lambda x: (x['published'], int(x['id'])), reverse=True):
        role = ROLE.search(item['title']).group(0).replace(' ', '')
        unique.setdefault((item['company'], role, item['deadline']), item)
    return list(unique.values())


def search_live(keyword):
    check_public_search()
    today = datetime.now(KST).date()
    return deduplicate(collect_notices(search_page(keyword, 1, attempts=1), today))


def main():
    socket.setdefaulttimeout(15)
    now = datetime.now(KST)
    today = now.date()
    check_public_search()
    previous = json.loads(OUTPUT.read_text(encoding='utf-8')) if OUTPUT.exists() else {}
    notices = {}
    failed = []
    for keyword in KEYWORDS:
        # Low-volume searches of the site's public search form, with a bounded page count.
        for page in (1, 2):
            try:
                rows = search_page(keyword, page)
            except (OSError, ValueError, RuntimeError) as exc:
                failed.append(keyword)
                print(f'Public search delayed for {keyword}: {exc}', file=sys.stderr)
                break
            for item in collect_notices(rows, today):
                item['seenAt'] = now.isoformat(timespec='minutes')
                item['stale'] = False
                notices[item['id']] = item
            time.sleep(2)
            if len(rows) < 10:
                break

    if failed and not notices:
        raise RuntimeError('No matching notices found; keeping the previous index')
    enrich_locations(notices, {item['id']: item for item in previous.get('jobs', [])}, now)
    previous_complete = ''
    if failed and OUTPUT.exists():
        previous_complete = previous.get('lastCompleteAt') or (previous.get('checkedAt', '') if previous.get('complete', True) else '')
        for item in previous.get('jobs', []):
            if (item.get('id') not in notices and item.get('deadline', '') >= today.isoformat()
                    and ROLE.search(item.get('title', '')) and not EXCLUDE.search(item.get('title', ''))):
                notices[item['id']] = {**item, 'stale': True,
                    'seenAt': item.get('seenAt') or previous.get('checkedAt', '')}
    # A change notice supersedes an earlier notice for the same organization and deadline.
    payload = {
        'checkedAt': now.isoformat(timespec='minutes'),
        'source': '인사혁신처 나라일터 채용정보',
        'complete': not failed,
        'lastCompleteAt': previous_complete if failed else now.isoformat(timespec='minutes'),
        'jobs': deduplicate(notices.values())
    }
    temporary = OUTPUT.with_suffix('.tmp')
    temporary.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    temporary.replace(OUTPUT)
    print(f'Indexed {len(payload["jobs"])} public notice links at {payload["checkedAt"]}')


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, RuntimeError, error.URLError) as exc:
        print(f'Notice search failed. Previous index retained. {exc}', file=sys.stderr)
        sys.exit(1)
