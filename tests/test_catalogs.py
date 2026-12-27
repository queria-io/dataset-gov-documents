"""公開カタログの参照は現在のファイル名で読み取り専用にする。"""

import unittest
from pathlib import Path

import yaml


class CatalogsTest(unittest.TestCase):
    def test_source_catalogs(self):
        profile = yaml.safe_load((Path(__file__).parents[1] / "profiles.yml").read_text())
        entries = profile["gov_documents"]["outputs"]["default"]["attach"]
        sources = [entry for entry in entries if entry["alias"] != "gov_documents"]
        self.assertTrue(sources)
        for entry in sources:
            with self.subTest(alias=entry["alias"]):
                self.assertTrue(entry["read_only"])
                self.assertEqual(
                    entry["path"],
                    "ducklake:{{ env_var('UPSTREAM_CATALOGS', 'https://data.queria.io/datasets/queria') }}"
                    f"/{entry['alias']}/metadata.db",
                )
