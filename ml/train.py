"""
Run this once to train and save the ML models.
  python -m ml.train
"""
from ml.pipelines.flood_predictor import FloodPredictor, generate_synthetic_data
import pandas as pd, os

print("🌊 StreamFlow AI — Model Training")
print("Generating 50-year synthetic dataset...")
df = generate_synthetic_data(n_years=50)
print(f"Dataset: {len(df):,} rows | Flood events: {df['flood_event'].sum():,}")

model_dir = os.getenv("MODEL_DIR", "ml/models")
predictor = FloodPredictor(model_dir=model_dir)
predictor.fit(df)
predictor.save()
print(f"\n✅ Models saved to {model_dir}")
