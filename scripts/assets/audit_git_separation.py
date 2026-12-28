"""Check that unpublished commits contain only Git-policy files and no LFS pointers."""
import argparse
import json
import subprocess
from pathlib import Path
from scripts.assets.policy import category, reject_secret_path


def audit_index(repo):
    """Validate exactly what the next commit would contain, including staged bytes."""
    def git(*args):
        return subprocess.check_output(['git', *args], cwd=repo)
    entries = git('ls-files', '--stage', '-z').split(b'\0')
    checked = 0
    for entry in filter(None, entries):
        meta, name = entry.split(b'\t', 1)
        mode, oid, stage = meta.split()
        path = name.decode()
        reject_secret_path(path)
        if stage != b'0' or mode not in {b'100644', b'100755'}:
            raise ValueError('Unsupported index entry: '+path)
        content = git('cat-file', 'blob', oid.decode())
        if category(path, len(content)) != 'git-metadata':
            raise ValueError('Local asset must not be committed: '+path)
        if content.startswith(b'version https://git-lfs.github.com/spec/v1\n'):
            raise ValueError('LFS pointer must not be committed: '+path)
        checked += 1
    return {'indexFilesChecked': checked, 'localAssetsAndLfsPointersExcluded': True}


def audit(repo, base, head='HEAD'):
    def git(*args):
        return subprocess.check_output(['git', *args], cwd=repo)
    base = git('rev-parse', '--verify', '--end-of-options', base+'^{commit}').decode().strip()
    head = git('rev-parse', '--verify', '--end-of-options', head+'^{commit}').decode().strip()
    subprocess.run(['git', 'merge-base', '--is-ancestor', base, head], cwd=repo, check=True)
    commits = git('rev-list', '--reverse', base+'..'+head).decode().splitlines()
    seen = set()
    files = 0
    for commit in commits:
        for entry in git('ls-tree', '-rz', '--full-tree', commit).split(b'\0'):
            if not entry:
                continue
            meta, name = entry.split(b'\t', 1)
            mode, kind, oid = meta.split()
            path = name.decode()
            reject_secret_path(path)
            if kind != b'blob' or mode not in {b'100644', b'100755'}:
                raise ValueError('Unsupported tracked entry: '+path)
            if (oid, path) in seen:
                continue
            seen.add((oid, path))
            size = int(git('cat-file', '-s', oid.decode()))
            if category(path, size) != 'git-metadata':
                raise ValueError('Local asset remains tracked: '+path)
            content = git('cat-file', 'blob', oid.decode())
            if content.startswith(b'version https://git-lfs.github.com/spec/v1\n'):
                raise ValueError('LFS pointer remains in new commit: '+path)
            files += 1
    if not commits:
        raise ValueError('No unpublished commits to audit')
    return {'base': base, 'head': head, 'commits': commits, 'uniquePathBlobsChecked': files,
            'newCommitTreesHaveNoLocalAssetsOrLfsPointers': True,
            'publishedHistoryRewritten': False}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--repo', type=Path, default=Path.cwd())
    target = parser.add_mutually_exclusive_group(required=True)
    target.add_argument('--base')
    target.add_argument('--index', action='store_true', help='Check staged content before committing')
    parser.add_argument('--head', default='HEAD')
    args = parser.parse_args()
    print(json.dumps(audit_index(args.repo) if args.index else audit(args.repo, args.base, args.head), indent=2))
