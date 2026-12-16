"""Offline tests using synthetic notice rows; no external requests."""

from datetime import date
import importlib.util
from pathlib import Path
import unittest
from unittest.mock import patch
from tempfile import TemporaryDirectory
import json

spec = importlib.util.spec_from_file_location('public_search', Path(__file__).with_name('search-public-notices.py'))
search = importlib.util.module_from_spec(spec)
spec.loader.exec_module(search)


class PublicSearchTests(unittest.TestCase):
    def test_transient_network_failure_retried(self):
        with patch.object(search.request, 'urlopen', side_effect=[TimeoutError('timeout'), 'response']) as open_url, \
             patch.object(search.time, 'sleep') as sleep:
            self.assertEqual(search.open_public('https://example.org'), 'response')
        self.assertEqual(open_url.call_count, 2)
        sleep.assert_called_once_with(2)

    def test_http_denial_not_retried(self):
        denied = search.error.HTTPError('https://example.org', 403, 'Forbidden', {}, None)
        with patch.object(search.request, 'urlopen', side_effect=denied) as open_url, \
             patch.object(search.time, 'sleep') as sleep:
            with self.assertRaises(search.error.HTTPError):
                search.open_public('https://example.org')
        self.assertEqual(open_url.call_count, 1)
        sleep.assert_not_called()

    def test_partial_refresh_preserves_and_marks_older_results(self):
        with TemporaryDirectory() as directory:
            output = Path(directory) / 'index.json'
            old = {'id':'555', 'title':'수원 집배원 채용', 'company':'수원우체국', 'published':'2026-12-01',
                   'deadline':'2099-12-24', 'url':'https://www.gojobs.go.kr/apmView.do?empmnsn=555'}
            output.write_text(json.dumps({'checkedAt':'2026-12-16T00:00+09:00', 'jobs':[old]}), encoding='utf-8')
            def search_page(keyword, page):
                if keyword == '배송기사': raise OSError('temporary failure')
                return [(['서울 집배원 채용', '서울우체국', '2026-12-16', '2099-12-24'], '/apmView.do?empmnsn=123')]
            with patch.object(search, 'OUTPUT', output), patch.object(search, 'KEYWORDS', ('집배원','배송기사')), \
                 patch.object(search, 'check_public_search'), patch.object(search, 'enrich_locations'), patch.object(search, 'search_page', side_effect=search_page), \
                 patch.object(search.time, 'sleep'):
                search.main()
            result = json.loads(output.read_text(encoding='utf-8'))
            self.assertFalse(result['complete'])
            self.assertEqual(result['lastCompleteAt'], '2026-12-16T00:00+09:00')
            self.assertTrue(next(job for job in result['jobs'] if job['id'] == '555')['stale'])
            self.assertFalse(next(job for job in result['jobs'] if job['id'] == '123')['stale'])

    def test_location_uses_labelled_detail_field(self):
        parser = search.NoticeLocation()
        parser.feed('<table><tr><th>근무지역</th><td>경기도 이천시</td></tr>'
                    '<tr><th>기관명</th><td>다른 기관</td></tr></table>')
        self.assertEqual(parser.location, '경기도 이천시')
    def test_parse_public_list(self):
        parser = search.NoticeTable()
        parser.feed("""<table id="apmTbl"><tr><td>1</td>
        <td><a href="javascript:fn_apmView('020', '12345')">수원우체국 집배원 채용</a></td>
        <td>수원우체국</td><td>2026-12-15</td><td>2026-12-24</td><td>10</td>
        </tr></table>""")
        self.assertTrue(parser.found_table)
        jobs = search.collect_notices(parser.rows, date(2026, 12, 17))
        self.assertEqual(len(jobs), 1)
        self.assertEqual(jobs[0]['url'], 'https://www.gojobs.go.kr/apmView.do?empmnsn=12345')
        self.assertEqual(jobs[0]['location'], '수원 지역')

    def test_exclude_expired_and_operations(self):
        rows = [
            (['집배원 채용', '기관', '2026-12-01', '2026-12-10'], '/apmView.do?empmnsn=1'),
            (['배송기사 운영 담당 채용', '기관', '2026-12-15', '2026-12-25'], '/apmView.do?empmnsn=2'),
            (['집배원 합격자 발표', '기관', '2026-12-15', '2026-12-25'], '/apmView.do?empmnsn=3'),
        ]
        self.assertEqual(search.collect_notices(rows, date(2026, 12, 17)), [])

    def test_deduplicate_newest(self):
        rows = [(['수원우체국 집배원 채용', '수원우체국', day, '2026-12-25'], '/apmView.do?empmnsn=' + ident)
                for day, ident in [('2026-12-15', '1'), ('2026-12-16', '2')]]
        jobs = search.deduplicate(search.collect_notices(rows, date(2026, 12, 17)))
        self.assertEqual([job['id'] for job in jobs], ['2'])


if __name__ == '__main__':
    unittest.main()
