"""Search the public recruitment page and save link metadata only. No notice bodies."""

from datetime import datetime, timedelta, timezone
from html.parser import HTMLParser
import json
from pathlib import Path
import re
import sys
import time
from urllib import error, parse, request, robotparser

BASE = 'https://www.korea.kr'
LIST = BASE + '/archive/recruitInfoList.do'
POLICY = BASE + '/guide/copyRight.do'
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
        self.in_row = False
        self.in_cell = False
        self.rows = []
        self.cells = []
        self.link = ''

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == 'table' and 'table_list' in attrs.get('class', '').split():
            self.in_table = True
        if not self.in_table:
            return
        if tag == 'tr':
            self.in_row, self.cells, self.link = True, [], ''
        elif tag == 'td' and self.in_row:
            self.in_cell = True
            self.cells.append('')
        elif tag == 'a' and self.in_cell:
            href = attrs.get('href', '')
            if re.fullmatch(r'/archive/recruitInfoView\.do\?dataId=\d+', href):
                self.link = href

    def handle_data(self, data):
        if self.in_cell and self.cells:
            self.cells[-1] += data

    def handle_endtag(self, tag):
        if not self.in_table:
            return
        if tag == 'td':
            self.in_cell = False
        elif tag == 'tr' and self.in_row:
            if self.link and len(self.cells) == 4:
                self.rows.append(([' '.join(c.split()) for c in self.cells], self.link))
            self.in_row = False
        elif tag == 'table':
            self.in_table = False


def date_value(value):
    try:
        return datetime.strptime(value, '%Y.%m.%d').date().isoformat()
    except ValueError:
        return ''


def search_page(keyword, page, today):
    form = {
        'pageIndex': str(page), 'metaId': 'job', 'srchWord': keyword,
        'startDate': (today - timedelta(days=45)).isoformat(),
        'endDate': today.isoformat(), 'srchType': '', 'srchDateType': 'regiDate', 'period': ''
    }
    url = LIST + '?' + parse.urlencode(form)
    req = request.Request(url, headers={'User-Agent': AGENT, 'Accept': 'text/html'})
    for attempt in range(2):
        try:
            with request.urlopen(req, timeout=30) as response:
                if response.status != 200:
                    raise RuntimeError('Unexpected response from public notice search')
                html = response.read(2_000_000).decode('utf-8', errors='replace')
            break
        except OSError:
            if attempt:
                raise
            time.sleep(4)
    parser = NoticeTable()
    parser.feed(html)
    if not parser.in_table and '<table' not in html:
        raise RuntimeError('Public notice search did not return a table')
    return parser.rows


def main():
    now = datetime.now(KST)
    today = now.date()
    robots = robotparser.RobotFileParser(BASE + '/robots.txt')
    robots.read()
    if not robots.can_fetch(AGENT, LIST):
        raise RuntimeError('Public notice search is disallowed by robots.txt')
    notices = {}
    for keyword in KEYWORDS:
        # Low-volume searches of the site's public search form, with a bounded page count.
        for page in (1, 2):
            rows = search_page(keyword, page, today)
            for (title, company, published, deadline), link in rows:
                published, deadline = date_value(published), date_value(deadline)
                if not published or not deadline or deadline < today.isoformat():
                    continue
                if not ROLE.search(title) or EXCLUDE.search(title) or not re.search(r'채용|모집', title):
                    continue
                notice_id = link.rsplit('=', 1)[1]
                city = re.search(r'([가-힣]{2,8})우체국', title)
                item = {
                    'id': notice_id, 'title': title[:200], 'company': company[:100],
                    'location': (city.group(1) + ' 지역') if city else '지역 원문 확인',
                    'published': published, 'deadline': deadline, 'url': BASE + link
                }
                notices[notice_id] = item
            time.sleep(1.5)
            if len(rows) < 10:
                break

    if not notices:
        raise RuntimeError('No matching notices found; keeping the previous index')
    # A change notice supersedes an earlier notice for the same organization and deadline.
    unique = {}
    for item in sorted(notices.values(), key=lambda x: (x['published'], int(x['id'])), reverse=True):
        role = ROLE.search(item['title']).group(0).replace(' ', '')
        key = (item['company'], role, item['deadline'])
        unique.setdefault(key, item)
    payload = {
        'checkedAt': now.isoformat(timespec='minutes'),
        'source': '대한민국 정책브리핑 채용정보', 'policy': POLICY,
        'jobs': sorted(unique.values(), key=lambda x: (x['published'], int(x['id'])), reverse=True)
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
