"""同じ PDF の重複ページがあっても優先順位と連番を維持する。"""

import re
import unittest
from pathlib import Path

import duckdb
from jinja2 import Template


class PagesTest(unittest.TestCase):
    def test_priority_and_dense_ids(self):
        template = Path(__file__).parents[1] / "models/search/mart/pages.sql"
        sql = Template(template.read_text()).render(ref=lambda name: name)
        # 省庁のカタログを使わず、各区分の先頭の表だけにデータを入れる。
        sources = set(re.findall(r"FROM (\w+)\.(\w+)\.pages", sql))
        sql = re.sub(r"FROM (\w+)\.(\w+)\.pages", r"FROM \1_\2", sql)
        with duckdb.connect() as db:
            db.execute("CREATE TABLE documents AS SELECT * FROM (VALUES ('b','z'), ('a','y'), ('a','x')) d(sha256, fetched_url)")
            for agency, schema in sorted(sources):
                table = f"{agency}_{schema}"
                db.execute(f"CREATE TABLE {table} (sha256 VARCHAR, page INT, page_label VARCHAR, text VARCHAR, transcription VARCHAR)")
            db.execute("INSERT INTO mlit_plans VALUES ('b', 1, '', 'plan', NULL), ('a', 2, '', 'plan', NULL)")
            db.execute("INSERT INTO mlit_councils VALUES ('a', 1, '', 'meeting', 'pdf'), ('a', 2, '', 'second', 'ocr')")
            db.execute("INSERT INTO mlit_white_papers VALUES ('a', 1, '', 'first', 'ocr')")
            rows = db.execute(f"SELECT page_id, text, transcription, page_url FROM ({sql}) ORDER BY page_id").fetchall()
        self.assertEqual(rows, [
            (1, "first", "ocr", "x#page=1"),
            (2, "second", "ocr", "x#page=2"),
            (3, "plan", "pdf", "z#page=1"),
        ])
