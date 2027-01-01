import json
from pathlib import Path
import unittest

import yaml


class Dependencies(unittest.TestCase):
    def test_all_attached_inputs_are_pinned(self):
        root = Path(__file__).resolve().parents[1]
        package = json.loads((root / "datapackage.json").read_bytes())
        profile = yaml.safe_load((root / "profiles.yml").read_text())[package["name"]]
        inputs = {}
        for source in profile["outputs"]["default"]["attach"]:
            name = source["alias"]
            if name != package["name"]:
                self.assertTrue(source["read_only"])
                self.assertIn("UPSTREAM_CATALOGS", source["path"])
                self.assertIn(f"/{name}/metadata.db", source["path"])
                inputs[name] = f"queria/{name}@*"
        self.assertEqual(package["dependencies"], inputs)
