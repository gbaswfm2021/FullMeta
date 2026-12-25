"""Expose paired component skills to project-local agent discovery."""
from pathlib import Path
import os
import sys

LOCATIONS = ('.agents', '.claude')


def skill_path(document):
    return document.with_name('.' + document.stem) / 'SKILL.md'


def managed(link):
    """Only the exact relative link made by this convention belongs to us."""
    return (link.parent.name == 'skills' and link.parent.parent.name in LOCATIONS
            and link.is_symlink() and link.readlink() == Path('../..') / ('.' + link.name))


def sync(root, scopes, db):
    wanted = {}
    for doc, target in db.execute("SELECT src,target FROM links WHERE relation='skill' AND status='ready'"):
        source = root / doc
        skill = root / target
        if skill != skill_path(source) or not source.is_relative_to(root) or source.resolve()!=source:
            continue
        if not source.is_file() or skill.resolve()!=skill or not skill.is_file():
            continue
        wanted.setdefault(source.parent, set()).add(source.stem)
    for folder in scopes | wanted.keys():
        names = wanted.get(folder, set())
        for agent in LOCATIONS:
            base = folder / agent / 'skills'
            try:
                if base.resolve()!=base or (not names and not base.is_dir()):
                    continue
                base.mkdir(parents=True, exist_ok=True)
                for link in base.iterdir():
                    if link.name not in names and managed(link):
                        link.unlink()
                for name in sorted(names):
                    link = base / name
                    if os.path.lexists(link):
                        if not managed(link):
                            print('Preserving existing skill:',link,file=sys.stderr)
                        continue
                    link.symlink_to(Path('../..') / ('.'+name), target_is_directory=True)
            except (OSError, RuntimeError) as exc:
                print('Skill discovery unavailable:',base,exc,file=sys.stderr)
