"""Generates the synthetic dataset and trains the risk + priority models."""
import os
import numpy as np, pandas as pd, joblib
from sklearn.ensemble import RandomForestRegressor
from sklearn.preprocessing import StandardScaler
from sklearn.model_selection import train_test_split
from sklearn.metrics import r2_score

BASE = os.path.dirname(os.path.abspath(__file__))
MODEL_DIR = os.path.join(BASE, "model")
DATA_DIR = os.path.join(BASE, "..", "dataset")
# infrastructure_condition: higher = worse damage
FEATURES = ["infrastructure_condition", "traffic_score", "population_density", "weather_severity",
            "event_score", "location_importance", "emergency_route", "complaint_severity"]
LABELS = {"infrastructure_condition": "Poor infrastructure", "traffic_score": "Traffic load",
          "population_density": "Population density", "weather_severity": "Weather severity",
          "event_score": "Nearby event", "location_importance": "Location importance",
          "emergency_route": "Emergency route", "complaint_severity": "Complaint severity"}

def generate(n=2000, seed=42):
    rng = np.random.default_rng(seed)
    d = pd.DataFrame({f: rng.uniform(0, 100, n).round(1) for f in FEATURES})
    d["emergency_route"] = rng.choice([0.0, 100.0], n, p=[0.8, 0.2])
    risk = (0.22*d.infrastructure_condition + 0.16*d.traffic_score + 0.10*d.population_density
            + 0.16*d.weather_severity + 0.05*d.event_score + 0.10*d.location_importance
            + 0.12*d.emergency_route + 0.09*d.complaint_severity) * 1.2 + rng.normal(0, 3, n)
    d["risk_score"] = np.clip(risk, 0, 100).round(1)
    pri = 0.7*d.risk_score + 0.2*d.complaint_severity + 0.1*d.emergency_route + rng.normal(0, 2, n)
    d["priority_score"] = np.clip(pri, 0, 100).round(1)
    return d

def main():
    os.makedirs(MODEL_DIR, exist_ok=True); os.makedirs(DATA_DIR, exist_ok=True)
    d = generate(); d.to_csv(os.path.join(DATA_DIR, "dmwps_dataset.csv"), index=False)
    scaler = StandardScaler().fit(d[FEATURES])
    X = scaler.transform(d[FEATURES]); models = {}
    for target, key in (("risk_score", "risk"), ("priority_score", "priority")):
        Xtr, Xte, ytr, yte = train_test_split(X, d[target], test_size=0.2, random_state=42)
        m = RandomForestRegressor(n_estimators=150, n_jobs=-1, random_state=42).fit(Xtr, ytr)
        print(f"{target}: R2 = {r2_score(yte, m.predict(Xte)):.3f}"); models[key] = m
    joblib.dump(models, os.path.join(MODEL_DIR, "dmwps_rf_model.pkl"))
    joblib.dump(scaler, os.path.join(MODEL_DIR, "scaler.pkl"))
    print("Saved model to", MODEL_DIR)

if __name__ == "__main__":
    main()
