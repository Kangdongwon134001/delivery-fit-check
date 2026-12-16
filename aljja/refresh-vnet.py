"""Refresh the public VNET delivery index using the same parser as the app."""
import argparse
import json
import subprocess
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

parser = argparse.ArgumentParser()
parser.add_argument('--parser', required=True)
parser.add_argument('--output', required=True)
args = parser.parse_args()
kst = timezone(timedelta(hours=9))
now = datetime.now(kst)
request = urllib.request.Request('https://vnet.go.kr/empn/jobsearchxml.do?jobtype=2',
                                 headers={'User-Agent': 'Mozilla/5.0', 'Accept': 'application/xml'})
with urllib.request.urlopen(request, timeout=35) as response:
    data = response.read(2_500_001)
if len(data) > 2_500_000:
    raise ValueError('VNET response exceeds the size limit')
module = Path(args.parser).resolve().as_uri()
code = f"import {{parseVnetJobs}} from {json.dumps(module)}; let s=''; for await (const c of process.stdin) s+=c; process.stdout.write(JSON.stringify(parseVnetJobs(s, {json.dumps(now.date().isoformat())})));"
result = subprocess.run(['node', '--input-type=module', '-e', code], input=data,
                        stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=True)
jobs = json.loads(result.stdout)
jobs.sort(key=lambda job: (job['updated'], job['id']), reverse=True)
document = {'source': '제대군인지원센터', 'sourceUrl': 'https://sinam.mpva.go.kr/mpva/contents.do?key=23',
            'checkedAt': now.isoformat(timespec='minutes'), 'jobs': jobs}
output = Path(args.output)
temporary = output.with_suffix('.tmp')
temporary.write_text(json.dumps(document, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
temporary.replace(output)
print(f'VNET: {len(jobs)} active delivery listings at {document["checkedAt"]}')
