"""Offline tests using synthetic notice rows; no external requests."""

from datetime import date
import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location('public_search', Path(__file__).with_name('search-public-notices.py'))
search = importlib.util.module_from_spec(spec)
spec.loader.exec_module(search)


class PublicSearchTests(unittest.TestCase):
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
