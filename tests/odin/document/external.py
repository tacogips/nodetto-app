"""External document CLI regression tests: pass checked and speed binaries."""
import json
import os
from pathlib import Path
import subprocess
import sys
import uuid

ROOT = Path(__file__).resolve().parents[3]
RAVEN = ROOT / '.raven'
HEADER = b'{"kind":"document","schemaVersion":1,"id":"d","extra":{"asset":"images/a.png"}}'
PAGE = b'{"kind":"page","id":"p","name":"Page","pageKind":"freeform"}'
PAGE2 = b'{"kind":"page","id":"p2","name":"Other","pageKind":"freeform"}'
EDGE = b'{"kind":"element","id":"e","page":"p","type":"edge.generic","semantic":{"from":"a","to":"b"}}'
A = b'{"kind":"element","id":"\\u0061","page":"p","type":"shape.geo","semantic":{"geo":"rect"},"visual":{"y":2,"unknown":{"nested":[1,2]},"x":1,"width":3,"height":4}}'
B = b'{"kind":"element","id":"b","page":"p","type":"shape.geo","semantic":{"geo":"rect"},"visual":{"x":5,"y":6,"width":7,"height":8}}'
OPAQUE = b'{"kind":"element","id":"opaque","page":"p2","type":"future"}'
UNKNOWN = b'{"kind":"future.record","asset":"assets/external.svg","payload":{"x":1}}'
DATA = b'\r\n'.join([HEADER, PAGE]) + b'\n' + b'\r\n'.join([PAGE2, EDGE, A, B, OPAQUE, UNKNOWN])


def run(binary, *args, success=True):
    result = subprocess.run([str(binary), *map(str, args)], capture_output=True, timeout=15)
    assert (result.returncode == 0) == success, (args, result.returncode, result.stdout, result.stderr)
    if success:
        assert not result.stderr, (args, result.stderr)
    else:
        assert result.stderr and not result.stdout, (args, result.stdout, result.stderr)
    return result.stdout


def metadata(path):
    st = path.stat()
    return st.st_ino, st.st_mtime_ns, st.st_ctime_ns, path.read_bytes()


def exclusive_publication_race(binary, directory):
    source = directory / 'race-source.jsonl'
    output = directory / 'race-output.jsonl'
    source.write_bytes(DATA)
    commands = [
        [str(binary), 'move', str(source), 'p', 'a', '11', '12', str(output)],
        [str(binary), 'move', str(source), 'p', 'b', '13', '14', str(output)],
    ]
    processes = [subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
                 for command in commands]
    results = []
    try:
        for process in processes:
            stdout, stderr = process.communicate(timeout=15)
            results.append((process.returncode, stdout, stderr))
    finally:
        for process in processes:
            if process.poll() is None:
                process.kill()
                process.communicate()
    winners = [index for index, result in enumerate(results) if result[0] == 0]
    assert len(winners) == 1, results
    winner = winners[0]
    assert results[winner][1:] == (b'{"changed":true}\n', b''), results
    loser = results[1 - winner]
    assert loser[0] != 0 and loser[1] == b'' and loser[2], results
    expected = [
        DATA.replace(b'"y":2,"unknown"', b'"y":12,"unknown"').replace(b'"x":1,"width"', b'"x":11,"width"'),
        DATA.replace(b'"x":5,"y":6', b'"x":13,"y":14'),
    ]
    assert source.read_bytes() == DATA
    assert output.read_bytes() == expected[winner]


def exercise(binary, directory):
    directory.mkdir()
    exclusive_publication_race(binary, directory)
    # Preserve the original spelling of the unchanged coordinate and treat
    # future record payloads as opaque, even when their field types differ.
    axis_source = directory / 'axis-source.jsonl'
    axis_data = DATA.replace(b'"y":2,"unknown"', b'"y":2.000e0,"unknown"').replace(
        OPAQUE, b'{"kind":"element","id":"opaque","page":"p2","type":"future","visual":"unrecognized","semantic":[1,2]}')
    axis_source.write_bytes(axis_data)
    assert run(binary, 'move', axis_source, 'p', 'a', '9', '2') == b'{"changed":true}\n'
    assert axis_source.read_bytes() == axis_data.replace(b'"x":1,"width"', b'"x":9,"width"')
    run(binary, 'validate', axis_source)
    assert run(binary, 'move', axis_source, 'p', 'a', '9', '7') == b'{"changed":true}\n'
    assert axis_source.read_bytes() == axis_data.replace(b'"x":1,"width"', b'"x":9,"width"').replace(b'"y":2.000e0,"unknown"', b'"y":7,"unknown"')
    # Exercise decoded UTF-8 identities through an actual save and reload.
    unicode_source = directory / 'unicode-source.jsonl'
    unicode_output = directory / 'unicode-output.jsonl'
    unicode_data = (DATA.replace(b'"id":"p"', '"id":"頁"'.encode())
                    .replace(b'"page":"p"', '"page":"頁"'.encode())
                    .replace(b'"id":"\\u0061"', '"id":"節点"'.encode())
                    .replace(b'"from":"a"', '"from":"節点"'.encode()))
    unicode_source.write_bytes(unicode_data)
    assert run(binary, 'move', unicode_source, '頁', '節点', '11', '12', unicode_output) == b'{"changed":true}\n'
    expected_unicode = unicode_data.replace(b'"y":2,"unknown"', b'"y":12,"unknown"').replace(b'"x":1,"width"', b'"x":11,"width"')
    assert unicode_source.read_bytes() == unicode_data
    assert unicode_output.read_bytes() == expected_unicode
    unicode_inspection = json.loads(run(binary, 'inspect', unicode_output))
    assert unicode_inspection['nodes'][0]['id'] == '節点'
    assert unicode_inspection['nodes'][0]['page_id'] == '頁'
    assert unicode_inspection['connectors'][0]['from_id'] == '節点'
    source = directory / 'source.jsonl'
    output = directory / 'output.jsonl'
    source.write_bytes(DATA)
    before = metadata(source)
    assert run(binary, 'validate', source) == b'{"valid":true}\n'
    inspection = run(binary, 'inspect', source)
    assert inspection == run(binary, 'inspect', source)
    parsed = json.loads(inspection)
    assert parsed['document_id'] == 'd'
    assert [(p['id'], p['name']) for p in parsed['pages']] == [('p', 'Page'), ('p2', 'Other')]
    assert [(n['id'], n['page_id'], n['origin'], n['size']) for n in parsed['nodes']] == [('a', 'p', [1, 2], [3, 4]), ('b', 'p', [5, 6], [7, 8])]
    assert [(e['id'], e['from_id'], e['to_id']) for e in parsed['connectors']] == [('e', 'a', 'b')]
    assert parsed['opaque_count'] == 2 and metadata(source) == before
    assert run(binary, 'move', source, 'p', 'a', '1', '2', output) == b'{"changed":false}\n'
    assert metadata(source) == before and not output.exists()
    assert run(binary, 'move', source, 'p', 'a', '1.25', '3.5', output) == b'{"changed":true}\n'
    changed = DATA.replace(b'"y":2,"unknown"', b'"y":3.5,"unknown"').replace(b'"x":1,"width"', b'"x":1.25,"width"')
    assert source.read_bytes() == DATA and output.read_bytes() == changed
    assert run(binary, 'validate', output) == b'{"valid":true}\n'
    assert json.loads(run(binary, 'inspect', output))['nodes'][0]['origin'] == [1.25, 3.5]
    saved = metadata(output)
    assert run(binary, 'move', output, 'p', 'a', '1.25', '3.5') == b'{"changed":false}\n'
    assert metadata(output) == saved
    assert run(binary, 'move', output, 'p', 'a', '4', '5') == b'{"changed":true}\n'
    assert output.read_bytes() == changed.replace(b'"y":3.5,"unknown"', b'"y":5,"unknown"').replace(b'"x":1.25,"width"', b'"x":4,"width"')
    run(binary, 'validate', output)
    assert json.loads(run(binary, 'inspect', output))['nodes'][0]['origin'] == [4, 5]
    for args in [('move', source, 'p2', 'a', '1', '2'), ('move', source, 'p', 'missing', '1', '2'), ('move', source, 'p2', 'opaque', '1', '2'), ('move', source, 'p', 'a', 'nan', '2'), ('move', source, 'p', 'a', '1e999', '2'), ('move', source, 'p', 'a', '1000000001', '2'), ('move', source, 'p', 'a', '4', '5', output), ('unknown',), ('inspect',), ('move', source)]:
        snapshot = metadata(source), metadata(output)
        run(binary, *args, success=False)
        assert (metadata(source), metadata(output)) == snapshot
    for index, invalid in enumerate([DATA + b'\n' + A, DATA + b'\n' + A.replace(b'"id":"\\u0061"', b'"id":"a"'), DATA.replace(b'"id":"d"', b'"id":"d","id":"d"'), DATA.replace(b'"to":"b"', b'"to":"missing"'), DATA.replace(b'"x":1,"width"', b'"x":1e999,"width"'), DATA.replace(b'"width":3', b'"width":-3')]):
        path = directory / f'invalid-{index}'
        path.write_bytes(invalid)
        old = metadata(path)
        run(binary, 'validate', path, success=False)
        destination = directory / f'invalid-output-{index}'
        run(binary, 'move', path, 'p', 'a', '9', '10', destination, success=False)
        assert metadata(path) == old and not destination.exists()
    # Rejected inputs must never produce a destination or alter their bytes.
    malformed_inputs = [
        DATA.replace(b'"name":"Page"', b'"name":"\xff"'),
        DATA + b'\n{"kind":"future","payload":"' + b'x' * (256 * 1024) + b'"}',
        DATA + b'\n{"kind":"future","payload":',
    ]
    for index, data in enumerate(malformed_inputs):
        path = directory / f'malformed-{index}'
        destination = directory / f'malformed-output-{index}'
        path.write_bytes(data)
        before_invalid = metadata(path)
        run(binary, 'validate', path, success=False)
        run(binary, 'move', path, 'p', 'a', '9', '10', destination, success=False)
        assert metadata(path) == before_invalid
        assert not destination.exists()
    for length, valid in [(256, True), (257, False)]:
        path = directory / f'id-{length}'
        data = DATA.replace(b'"id":"d"', b'"id":"' + b'x' * length + b'"', 1)
        path.write_bytes(data)
        run(binary, 'validate', path, success=valid)
        assert path.read_bytes() == data
    for coordinate, valid in [('1000000000', True), ('1000000001', False), ('-1000000000', True), ('-1000000001', False)]:
        path = directory / ('coord-' + coordinate)
        path.write_bytes(DATA)
        result = run(binary, 'move', path, 'p', 'a', coordinate, '2', success=valid)
        if valid:
            assert result == b'{"changed":true}\n'
            assert path.read_bytes() == DATA.replace(b'"x":1,"width"', b'"x":' + coordinate.encode() + b',"width"')
        else:
            assert path.read_bytes() == DATA
    # An existing destination must survive an attempted publication byte for byte.
    occupied = directory / 'occupied.jsonl'
    sentinel = b'existing destination\x00\r\n'
    occupied.write_bytes(sentinel)
    source_before = metadata(source)
    occupied_before = metadata(occupied)
    run(binary, 'move', source, 'p', 'a', '9', '10', occupied, success=False)
    assert metadata(source) == source_before
    assert metadata(occupied) == occupied_before

    # A destination whose parent does not exist cannot be published. The
    # source must remain byte-for-byte unchanged after this failure.
    missing_output = directory / 'missing-parent' / 'output.jsonl'
    run(binary, 'move', source, 'p', 'a', '9', '10', missing_output, success=False)
    assert metadata(source) == source_before
    assert not missing_output.exists()

    # A parent path alias still refers to the same source and cannot be used
    # to overwrite that source as a distinct destination.
    alias = directory / 'parent-alias'
    alias.symlink_to(directory, target_is_directory=True)
    run(binary, 'move', source, 'p', 'a', '9', '10', alias / source.name, success=False)
    assert metadata(source) == source_before

    link = directory / 'symlink'
    link.symlink_to(source.name)
    run(binary, 'validate', link, success=False)
    hard = directory / 'hardlink'
    os.link(source, hard)
    old = source.read_bytes()
    run(binary, 'move', source, 'p', 'a', '4', '5', success=False)
    assert source.read_bytes() == hard.read_bytes() == old


def main():
    if len(sys.argv) != 3:
        raise SystemExit('usage: external.py CHECKED_BINARY SPEED_BINARY')
    binaries = [Path(p).resolve(strict=True) for p in sys.argv[1:]]
    run_dir = RAVEN.resolve(strict=True) / ('document-external-' + uuid.uuid4().hex)
    run_dir.mkdir()
    for name, binary in zip(('checked', 'speed'), binaries):
        exercise(binary, run_dir / name)
        print(f'{name}: passed; files: {run_dir / name}', flush=True)


if __name__ == '__main__':
    main()
