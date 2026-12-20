#!/usr/bin/env python3
"""Run pristine / wrong-ID / pristine controls against the page replay binary."""
import copy
import json
import os
from pathlib import Path
import subprocess
import sys


def main():
    if len(sys.argv) != 4:
        raise SystemExit('usage: wrong_id.py REPLAY INTERCHANGE LOG_DIRECTORY')
    executable = str(Path(sys.argv[1]).resolve())
    source = json.loads(Path(sys.argv[2]).read_text())
    journey = next(trace for trace in source['traces'] if trace['name'] == 'journey')
    steps = journey['steps']
    row = next(i for i in range(1, len(steps))
               if steps[i]['action']['op'] == 'release'
               and steps[i]['expected']['result'] == 'ok'
               and steps[i]['expected']['doc'] != steps[i - 1]['expected']['doc'])
    mutant = copy.deepcopy(source)
    doc = next(trace for trace in mutant['traces'] if trace['name'] == 'journey')['steps'][row]['expected']['doc']
    doc['wrong_id'] = doc.pop('a')
    name = journey['name']
    directory = Path(os.environ['RAVEN_RUN_DIR'])
    log_dir = Path(sys.argv[3]).resolve()
    log_dir.mkdir(mode=0o700)
    for label, data in (('pristine-before', source), ('wrong-id', mutant), ('pristine-after', source)):
        path = directory / f'page-{label}.json'
        path.write_text(json.dumps(data))
        result = subprocess.run([executable, str(path)], text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        log = log_dir / f'page-{label}.log'
        log.write_text(result.stdout + f'\nexit status: {result.returncode}\n')
        print(f'{label}: exit {result.returncode}; log {log}', flush=True)
        if label == 'wrong-id':
            if result.returncode == 0 or f'{name} step {row}: mismatch scene.nodes.wrong_id:' not in result.stdout:
                raise RuntimeError('wrong ID did not produce the expected step and field mismatch')
        elif result.returncode != 0 or 'Replayed ' not in result.stdout:
            raise RuntimeError(f'{label} replay failed')


if __name__ == '__main__':
    main()
