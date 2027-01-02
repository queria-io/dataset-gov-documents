import json
import tempfile
import unittest
from pathlib import Path

import duckdb
from jinja2 import Template


class StatisticNames(unittest.TestCase):
    def test_fixed_manifest(self):
        template = Template((Path(__file__).parents[1] / "macros/statistic_names.sql").read_text())
        with tempfile.TemporaryDirectory() as tmp, duckdb.connect() as db:
            root = Path(tmp) / "test's inputs"
            target = root / "demo" / "datapackage.json"
            target.parent.mkdir(parents=True)
            macro = template.make_module({
                "execute": True,
                "env_var": lambda key, default: str(root) if key == "FDL_INPUT_MANIFESTS" else default,
                "run_query": lambda _: self.fail("Unexpected catalog query"),
            })
            sql = macro.statistic_names("demo")
            self.assertNotIn("https:", sql)
            self.assertNotIn("_tabledoc", sql)
            with self.assertRaises(duckdb.IOException):
                db.sql(sql).fetchall()
            title = "調査（年次）"
            words = ["短い語", "経済動態統計調査", "経済動態統計調査"]
            for languages, schema, table in [
                (None, {"title": {"ja": title}}, {"topics": {"ja": words}}),
                (["ja"], {"title": title}, {"fdl:keywords": words}),
                (["en", "ja"], {"title": "Survey", "fdl:translations": {"ja": {"title": title}}},
                 {"fdl:keywords": ["a survey"], "fdl:translations": {"ja": {"keywords": words}}}),
            ]:
                with self.subTest(languages=languages):
                    manifest = {
                        "fdl:schemas": [{"name": "survey", **schema}],
                        "resources": [{"name": "survey.counts", **table}],
                    }
                    if languages:
                        manifest["languages"] = languages
                    target.write_text(json.dumps(manifest))
                    self.assertCountEqual(db.sql(sql).fetchall(), [
                        ("demo", "survey", "調査", 1), ("demo", "survey", "経済動態統計調査", 2)
                    ])
