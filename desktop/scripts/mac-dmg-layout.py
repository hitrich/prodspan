"""Rebuild Finder metadata only when changing the installer layout.

Run with Python 3 and ds_store 1.3.4 in a temporary virtual environment.
Regular builds copy the template directly and need no Finder automation.
"""

from pathlib import Path

from ds_store import DSStore


with DSStore.open(str(Path(__file__).with_suffix(".template")), "w+") as layout:
    root = layout["."]
    root["vSrn"] = ("long", 1)
    root["vstl"] = ("type", b"icnv")
    root["bwsp"] = {
        "WindowBounds": "{{180, 180}, {480, 258}}",
        "ShowToolbar": False,
        "ShowPathbar": False,
        "ShowSidebar": False,
        "ShowStatusBar": False,
        "ShowTabView": False,
        "ContainerShowSidebar": False,
        "PreviewPaneVisibility": False,
    }
    # Let Finder choose its own background and label colors in light and dark modes.
    root["icvp"] = {
        "viewOptionsVersion": 1,
        "backgroundType": 0,
        "arrangeBy": "none",
        "gridOffsetX": 0.0,
        "gridOffsetY": 0.0,
        "gridSpacing": 96.0,
        "scrollPositionX": 0.0,
        "scrollPositionY": 0.0,
        "textSize": 14.0,
        "iconSize": 122.0,
        "labelOnBottom": True,
        "showIconPreview": True,
        "showItemInfo": False,
    }
    layout["ProdSpan.app"]["Iloc"] = (125, 108)
    layout["Applications"]["Iloc"] = (355, 108)
