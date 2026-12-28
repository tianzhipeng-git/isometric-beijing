"""Boundary-band selection for the affected-boundary crop export (pure Python)."""
import pytest

from scripts.art import export_boundary_crops


def test_keeps_the_four_sides_and_the_west_junction():
    expanded = [5112, 4088, 528, 528]
    assert export_boundary_crops.overlapping_share([5112, 4096, 16, 512], expanded) == 1.0
    assert export_boundary_crops.overlapping_share([5120, 4600, 512, 16], expanded) == 1.0
    assert export_boundary_crops.overlapping_share([5104, 4080, 32, 32], expanded) > 0.5


def test_drops_the_neighbouring_column_edge():
    expanded = [5112, 4088, 528, 528]
    assert export_boundary_crops.overlapping_share([5632, 4088, 512, 16], expanded) == 0.0
    assert export_boundary_crops.overlapping_share([4608, 4088, 512, 16], expanded) == 0.0


def test_empty_geometry_is_rejected():
    with pytest.raises(ZeroDivisionError):
        export_boundary_crops.overlapping_share([0, 0, 0, 0], [0, 0, 16, 16])
