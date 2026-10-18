import os
from typing import Optional, Dict, List
import numpy as np, pandas as pd, joblib
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel
from train_model import FEATURES, LABELS, MODEL_DIR, main as train

MP, SP = os.path.join(MODEL_DIR, "dmwps_rf_model.pkl"), os.path.join(MODEL_DIR, "scaler.pkl")
if not os.path.exists(MP):
    train()  # first run: build dataset + model automatically
models, scaler = joblib.load(MP), joblib.load(SP)

# The scaler was fitted on a DataFrame with named columns, so it must be given a DataFrame with the
# SAME names in the SAME order. Fail loudly at start-up if the saved scaler and FEATURES ever disagree.
SCALER_COLS = list(getattr(scaler, "feature_names_in_", FEATURES))
if SCALER_COLS != FEATURES:
    raise RuntimeError(f"Scaler was fitted on {SCALER_COLS} but the service expects {FEATURES}. Re-run: python train_model.py")

app = FastAPI(title="DMWPS ML Service")

class PredictReq(BaseModel):
    features: Dict[str, float]
    conditions: Dict[str, float] = {}
class Item(BaseModel):
    id: str
    features: Dict[str, float]
    conditions: Optional[Dict[str, float]] = None  # per-complaint rain/traffic (its own map cell); falls back to the batch-level conditions
class BatchReq(BaseModel):
    complaints: List[Item]
    conditions: Dict[str, float] = {}

def level(p): return "Critical" if p >= 75 else "High" if p >= 60 else "Medium" if p >= 40 else "Low"

def adjust(f, c):
    f = dict(f)
    f["weather_severity"] = f.get("weather_severity", 0) + c.get("rainfall", 0) * 1.5
    f["traffic_score"] = f.get("traffic_score", 0) + c.get("traffic", 0) * 1.5
    return f

def to_row(feats):
    """One complaint -> 8 numbers in FEATURES order, clipped to the 0-100 range the model was trained on."""
    missing = [k for k in FEATURES if k not in feats]
    if missing:
        raise HTTPException(status_code=422, detail=f"Missing features: {missing}")
    row = [float(feats[k]) for k in FEATURES]
    if not np.all(np.isfinite(row)):
        raise HTTPException(status_code=422, detail="Feature values must be finite numbers")
    return [min(100.0, max(0.0, v)) for v in row]

def score_many(feature_dicts):
    """Score any number of complaints with ONE scaler call and ONE call per model (fast for big queues)."""
    if not feature_dicts:
        return []
    x = pd.DataFrame([to_row(f) for f in feature_dicts], columns=FEATURES)  # named columns, training order
    xs = scaler.transform(x)
    risk = np.clip(models["risk"].predict(xs), 0, 100)
    pri = np.clip(models["priority"].predict(xs), 0, 100)
    imp, vals, out = models["priority"].feature_importances_, x.to_numpy(), []
    for i in range(len(x)):
        contrib = imp * vals[i] / 100
        total = contrib.sum() or 1.0
        top = np.argsort(contrib)[::-1][:3]
        expl = [{"feature": FEATURES[j], "label": LABELS[FEATURES[j]], "impact": round(float(contrib[j] / total * 100), 1)} for j in top]
        out.append({"risk_score": round(float(risk[i]), 1), "priority_score": round(float(pri[i]), 1),
                    "priority_level": level(float(pri[i])), "explanation": expl,
                    "features": dict(zip(FEATURES, vals[i].round(1).tolist()))})
    return out

@app.get("/health")
def health(): return {"status": "ok", "features": FEATURES}

@app.post("/predict")
def predict(req: PredictReq):
    return score_many([adjust(req.features, req.conditions)])[0]

@app.post("/recalculate-batch")
def recalc(req: BatchReq):
    scored = score_many([adjust(c.features, c.conditions if c.conditions is not None else req.conditions) for c in req.complaints])
    results = [{"id": c.id, **s} for c, s in zip(req.complaints, scored)]
    order = sorted(range(len(results)), key=lambda i: -results[i]["priority_score"])
    return {"results": results, "order": order}
