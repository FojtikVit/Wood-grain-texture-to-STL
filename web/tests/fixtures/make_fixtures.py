"""Regenerate the parity fixtures for web/tests/parity.test.js.

The JavaScript port in web/src/core must reproduce the Python package. This
script runs the Python pipeline on a synthetic image and stores its inputs
and outputs; the Node test feeds the same input through the JS code.

    uv run python web/tests/fixtures/make_fixtures.py
"""

import json
from pathlib import Path

import numpy as np

from woodtex.extract import ExtractParams, extract_mask
from woodtex.relief import ReliefParams, compute_relief

HERE = Path(__file__).parent
H, W = 96, 150

CASES = {
    "default": ({}, {"mesh_size": 64}),
    "min_radius": ({"min_radius": 3.0}, {"slope": 0.25, "mesh_size": 64}),
    "local": ({"method": "local", "min_radius": 2.0}, {"invert": True, "mesh_size": 50}),
    "sauvola": ({"method": "sauvola", "clean_radius": 2}, {"width_mm": 150.0, "amplitude_mm": 0.6, "mesh_size": 64}),
    "quantile": (
        {"method": "quantile", "fill": 0.4, "clahe": False, "blur": 2.0, "flatten_sigma": 12.0},
        {"mesh_size": None},
    ),
}


def synthetic_wood() -> np.ndarray:
    """Brightness gradient + wavy grain + noise, like the image used in the Python tests."""
    rng = np.random.default_rng(0)
    y, x = np.mgrid[:H, :W]
    grain = 0.5 + 0.2 * np.sin(x / 5.0 + 2 * np.sin(y / 30.0))
    gradient = 0.3 * x / W
    return np.clip(grain + gradient + 0.02 * rng.standard_normal((H, W)), 0, 1).astype(np.float32)


def main() -> None:
    gray = synthetic_wood()
    gray.astype("<f4").tofile(HERE / "gray.f32")
    meta = {"width": W, "height": H, "cases": {}}
    for name, (extract, relief) in CASES.items():
        result = extract_mask(gray, ExtractParams(**extract))
        z = compute_relief(result.mask, ReliefParams(**relief)).z_mm
        np.packbits(result.mask).tofile(HERE / f"{name}.mask")
        z.astype("<f4").tofile(HERE / f"{name}.z.f32")
        meta["cases"][name] = {
            "extract": extract,
            "relief": relief,
            "method": result.threshold_method,
            "fill": round(result.fill_fraction, 6),
            "z_shape": list(z.shape),
        }
    (HERE / "parity.json").write_text(json.dumps(meta, indent=2) + "\n")


if __name__ == "__main__":
    main()
