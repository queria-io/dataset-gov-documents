"""府省のデータセットが持つ文書のページを 1 つにまとめ、全文検索の索引を作る。"""

import logging
import os
import re
import tempfile
import urllib.request
from pathlib import Path

from dbt.cli.main import dbtRunner

logging.basicConfig(level=logging.INFO, format="%(message)s", force=True)


UPSTREAM = "https://data.queria.io/datasets/queria"


def upstream_names(profiles: str) -> list[str]:
    """profiles.yml が UPSTREAM_CATALOGS の下から読むデータセットの名前。"""
    return re.findall(r"env_var\('UPSTREAM_CATALOGS'[^}]*\}\}/(\w+)/metadata\.db", profiles)


def copy_catalogs(names: list[str], folder: Path) -> None:
    """公開中のカタログを写す。データファイルは名前が変わらないので、写さずに data.queria.io から読む。"""
    for name in names:
        request = urllib.request.Request(
            f"{UPSTREAM}/{name}/metadata.db",
            headers={"User-Agent": os.environ.get("QUERIA_USER_AGENT") or "queria-build"},
        )
        path = folder / name / "metadata.db"
        path.parent.mkdir(parents=True)
        with urllib.request.urlopen(request, timeout=60) as response:
            path.write_bytes(response.read())


def main():
    if os.environ.get("UPSTREAM_CATALOGS"):
        build()
        return
    with tempfile.TemporaryDirectory() as folder:
        # ビルドの途中で元のデータセットが更新されても、始めたときのバージョンを読み続ける
        copy_catalogs(upstream_names(Path("profiles.yml").read_text()), Path(folder))
        os.environ["UPSTREAM_CATALOGS"] = folder
        build()


def build():
    dbt = dbtRunner()
    for args in (["deps"], ["build"], ["docs", "generate"]):
        if not dbt.invoke(args).success:
            raise SystemExit(f"dbt {args[0]} failed")


if __name__ == "__main__":
    main()
