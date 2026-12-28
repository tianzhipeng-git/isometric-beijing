"""Xingtu Cloud (Geovis Earth) v2 tile acquisition, caching, and reprojection toolkit."""
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_CACHE_ROOT = REPO_ROOT / "data" / "imagery" / "geovis-2025"
DEFAULT_CITY_DIR = REPO_ROOT / "data" / "city"

GEOVIS_URL_TEMPLATE = (
    "https://api.open.geovisearth.com/pj/base/v1/2025/{z}/{x}/{y}"
    "?format=webp&tmsIds=w&token={token}"
)

MERCATOR_MAX = 20037508.342789244
TILE_SIZE = 256
PROJECT_CRS = "EPSG:32650"
WEB_MERCATOR_CRS = "EPSG:3857"
WGS84_CRS = "EPSG:4326"

# Frozen EPSG:32650 grid origin from data/city/city-scale.json
GRID_ORIGIN_X = 446485.609853025
GRID_ORIGIN_Y = 4420987.65754997

DEFAULT_DAILY_LIMIT = 6000
DEFAULT_QPS = 20.0
MAX_QPS = 50.0
