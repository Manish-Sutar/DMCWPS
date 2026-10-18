"""Run from ml-service/:  python -m unittest discover -s tests -v
Checks that scoring uses the scaler's exact feature names/order, emits NO sklearn feature-name warning, validates input, and batches correctly."""
import os, sys, unittest, warnings
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
with warnings.catch_warnings():
    warnings.simplefilter("ignore", category=UserWarning)   # ignore only a possible pickle-version notice while loading
    import app as A
F = dict(infrastructure_condition=60, traffic_score=95, population_density=85, weather_severity=65, event_score=36, location_importance=92, emergency_route=0, complaint_severity=85)

class Scoring(unittest.TestCase):
    def test_no_feature_name_warning_and_valid_output(self):
        with warnings.catch_warnings():
            warnings.simplefilter("error")
            out = A.score_many([A.adjust(F, {})])[0]
        self.assertTrue(0 <= out["risk_score"] <= 100 and 0 <= out["priority_score"] <= 100)
        self.assertIn(out["priority_level"], ("Critical", "High", "Medium", "Low"))
        self.assertEqual(list(out["features"]), A.FEATURES)
    def test_levels(self):
        self.assertEqual([A.level(x) for x in (75, 60, 40, 39.9)], ["Critical", "High", "Medium", "Low"])
    def test_batch_equals_single(self):
        one = [A.score_many([A.adjust(F, {})])[0]["priority_score"]] * 3
        many = [r["priority_score"] for r in A.score_many([A.adjust(F, {})] * 3)]
        self.assertEqual(one, many)
    def test_missing_feature_rejected(self):
        with self.assertRaises(Exception):
            A.score_many([{"traffic_score": 1}])
    def test_values_are_clipped_to_training_range(self):
        hi = A.score_many([A.adjust({**F, "weather_severity": 500}, {})])[0]
        self.assertLessEqual(hi["features"]["weather_severity"], 100)
if __name__ == "__main__":
    unittest.main()

class PerComplaintConditions(unittest.TestCase):
    """Each complaint may carry ITS OWN rain/traffic (its map cell); batch-level conditions are only the default."""
    def test_item_conditions_override_batch(self):
        wet, dry = {"rainfall": 40, "traffic": 35}, {}
        req = A.BatchReq(complaints=[A.Item(id="a", features=F, conditions=wet), A.Item(id="b", features=F, conditions=dry), A.Item(id="c", features=F)], conditions=wet)
        out = A.recalc(req)
        res = {r["id"]: r for r in out["results"]}
        self.assertGreaterEqual(res["a"]["priority_score"], res["b"]["priority_score"])
        self.assertEqual(res["a"]["priority_score"], res["c"]["priority_score"])   # "c" has no conditions of its own -> uses the batch default (wet)
