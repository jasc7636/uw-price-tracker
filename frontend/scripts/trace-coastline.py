"""Draws src/assets/coastline.svg, the land of the map, from a picture of the in-game map:

    pip install opencv-python-headless
    python scripts/trace-coastline.py ../media/kings-choice-unchartered-waters-map-HA4NJSNS.webp

Only the line between land and sea is taken. The picture itself is the game's
art: it is neither used in the app nor kept in the repository. City positions
(src/lib/cityFacts.ts) are pixels of the same picture.
"""

import sys
from pathlib import Path

import cv2
import numpy as np

OUT = Path(__file__).parent.parent / "src" / "assets" / "coastline.svg"
# MAP_SIZE in src/lib/mapViewport.ts.
SIZE = (1798, 1450)
# Land goes on this far outside the map, so that no coast is drawn where the picture ends.
MARGIN = 20
# The outline is found on a picture this many times larger, which makes it smoother.
SCALE = 4
# How far, in pixels of the picture, the drawing may be off.
TOLERANCE = 0.5
# Islands smaller than this, in square pixels, are left out.
MIN_AREA = 15
# The picture has a border of a few pixels on its left.
BORDER = 6
# Water inside of land. All other gaps are mountains, or things drawn over the land.
LAKES = [(1195, 385)]

# What covers the coast in the picture: ships, towns and their names. First the sea
# under the ships, then the land under towns and names, both drawn by hand.
SEA = {
    "ship south of London": [(547, 252), (580, 252), (580, 280), (547, 280)],
    "ship west of Nantes": [(530, 300), (590, 300), (597, 327), (577, 337), (572, 345), (530, 352)],
    "ship at Copenhagen": [(900, 126), (935, 115), (935, 165), (884, 176), (892, 150)],
    "ship south of Marseille": [(700, 440), (745, 448), (745, 500), (700, 500)],
    "ship at Basrah": [(1312, 696), (1390, 650), (1390, 712), (1372, 719), (1350, 721), (1326, 718)],
    "ship south of Aden": [(1357, 904), (1400, 880), (1400, 950), (1357, 950)],
    "ship at Cayenne": [(184, 955), (235, 930), (240, 985), (208, 989), (192, 980)],
    "ship at Rio de Janeiro": [(258, 1238), (300, 1230), (300, 1292), (243, 1292), (246, 1283), (252, 1262)],
    "ship at Luanda": [(540, 1200), (615, 1200), (618, 1232), (619, 1256), (540, 1256)],
    "ship at Pinjarra": [(1370, 1360), (1465, 1360), (1465, 1383), (1440, 1386), (1420, 1385), (1400, 1391), (1375, 1396)],
    "Malacca's tree": [(1345, 1150), (1366, 1150), (1366, 1162), (1354, 1174), (1345, 1174)],
}
LAND = {
    "London": [(530, 205), (565, 185), (600, 195), (605, 216), (600, 231), (575, 241), (548, 248), (528, 256), (545, 215)],
    "Boston": [(210, 96), (232, 98), (250, 108), (282, 119), (240, 118), (212, 108)],
    "Nassau": [(90, 185), (130, 178), (152, 184), (157, 196), (150, 204), (135, 212), (100, 212)],
    "Copenhagen": [(830, 110), (850, 95), (914, 99), (905, 114), (899, 128), (891, 150), (880, 170), (866, 184), (855, 193), (840, 193), (840, 150)],
    "Stockholm": [(965, 0), (1020, 0), (1020, 75), (1005, 83), (990, 86), (968, 80), (955, 70), (964, 58), (966, 30)],
    "Amsterdam": [(685, 204), (695, 198), (704, 192), (730, 215), (720, 235), (680, 230)],
    "Hamburg": [(780, 188), (788, 196), (800, 205), (808, 206), (815, 235), (770, 235), (770, 205)],
    "Nantes": [(598, 327), (613, 312), (640, 300), (660, 335), (625, 372), (590, 355), (574, 346), (578, 337)],
    "Jamaica": [(95, 340), (140, 325), (148, 342), (165, 350), (160, 370), (150, 384), (145, 398), (120, 398), (110, 391), (96, 387)],
    "Santo Domingo": [(190, 478), (275, 478), (276, 500), (262, 509), (240, 510), (222, 507), (205, 501), (197, 490)],
    "Lisbon": [(420, 445), (440, 452), (458, 452), (482, 460), (480, 490), (430, 487), (413, 475), (415, 462)],
    "the mountains south of Lisbon": [(478, 505), (502, 505), (500, 536), (484, 535)],
    "Venice": [(850, 410), (865, 400), (915, 410), (900, 436), (880, 429)],
    "the mountains east of Athens": [(1040, 512), (1054, 512), (1054, 536), (1045, 534)],
    "Hangzhou": [(1505, 323), (1520, 300), (1580, 305), (1590, 335), (1565, 350), (1551, 340), (1532, 337), (1515, 331)],
    "Edo": [(1622, 478), (1665, 488), (1665, 514), (1622, 525), (1615, 505)],
    "Manila": [(1525, 575), (1590, 585), (1590, 610), (1530, 607), (1513, 599), (1517, 588)],
    "Basrah": [(1290, 688), (1306, 691), (1310, 701), (1320, 714), (1332, 722), (1355, 722), (1380, 733), (1384, 762), (1290, 770)],
    "Aden": [(1305, 868), (1325, 835), (1345, 835), (1366, 860), (1358, 882), (1320, 889), (1307, 884)],
    "Ceylon": [(1465, 823), (1469, 832), (1468, 845), (1478, 857), (1486, 866), (1484, 885), (1478, 900), (1470, 902), (1455, 895), (1440, 883), (1427, 870), (1428, 855), (1440, 842), (1455, 837), (1461, 828)],
    "Panama City": [(126, 747), (190, 745), (190, 778), (132, 775), (138, 762)],
    "Cayenne": [(150, 951), (166, 955), (179, 968), (189, 984), (205, 993), (235, 997), (230, 1020), (150, 1040)],
    "Rio de Janeiro": [(235, 1236), (257, 1237), (252, 1258), (246, 1277), (240, 1288), (225, 1285)],
    "Buenos Aires": [(45, 1400), (112, 1402), (107, 1413), (103, 1428), (104, 1450), (60, 1450)],
    "Luanda": [(639, 1150), (675, 1155), (675, 1180), (646, 1181), (640, 1168)],
    "Luanda's houses": [(626, 1200), (650, 1205), (650, 1242), (621, 1242), (621, 1225)],
    "Malacca": [(1341, 1199), (1354, 1210), (1375, 1213), (1390, 1222), (1398, 1243), (1412, 1224), (1410, 1180), (1372, 1158), (1362, 1168), (1352, 1182)],
    "Pinjarra": [(1363, 1396), (1380, 1398), (1400, 1392), (1420, 1386), (1455, 1387), (1472, 1387), (1472, 1450), (1358, 1450), (1352, 1420)],
    "Brunei": [(1500, 1034), (1522, 1034), (1522, 1064), (1490, 1064), (1478, 1056), (1488, 1043)],
    "Brunei's name": [(1488, 1068), (1500, 1077), (1528, 1082), (1528, 1068)],
    "Darwin": [(1567, 1281), (1592, 1281), (1592, 1310), (1570, 1352), (1533, 1352), (1545, 1342), (1553, 1330), (1557, 1308), (1559, 1294)],
}


def is_land(picture):
    """The sea is green and the land is yellow, whatever is drawn on them."""
    lab = cv2.cvtColor(cv2.GaussianBlur(picture, (0, 0), 1.2), cv2.COLOR_BGR2LAB).astype(int)
    land = ((lab[..., 1] - 118) + (lab[..., 2] - 136) > 15).astype(np.uint8)
    land[:, :BORDER] = land[:, BORDER : BORDER + 1]
    return land


def polygon(points):
    return [np.array(points, np.int32)]


def repair(land):
    for points in SEA.values():
        cv2.fillPoly(land, polygon(points), 0)
    for points in LAND.values():
        cv2.fillPoly(land, polygon(points), 1)
    contours, hierarchy = cv2.findContours(land, cv2.RETR_CCOMP, cv2.CHAIN_APPROX_NONE)
    for contour, (_, _, _, parent) in zip(contours, hierarchy[0]):
        a_gap = parent >= 0
        a_lake = a_gap and any(cv2.pointPolygonTest(contour, lake, False) >= 0 for lake in LAKES)
        if a_gap and not a_lake:
            cv2.drawContours(land, [contour], -1, 1, cv2.FILLED)
        an_island = parent < 0
        if an_island and cv2.contourArea(contour) < MIN_AREA:
            cv2.drawContours(land, [contour], -1, 0, cv2.FILLED)
    return land


def outlines(land):
    padded = cv2.copyMakeBorder(land * 255, MARGIN, MARGIN, MARGIN, MARGIN, cv2.BORDER_REPLICATE)
    large = cv2.resize(padded, None, fx=SCALE, fy=SCALE, interpolation=cv2.INTER_LINEAR)
    large = cv2.GaussianBlur(large, (0, 0), SCALE)
    contours, _ = cv2.findContours((large > 127).astype(np.uint8), cv2.RETR_CCOMP, cv2.CHAIN_APPROX_NONE)
    for contour in contours:
        yield cv2.approxPolyDP(contour, TOLERANCE * SCALE, True)[:, 0] / SCALE - MARGIN


def to_path(points):
    """Relative steps in tenths of a pixel: shorter than absolute ones, without adding up errors."""
    tenths = np.rint(points * 10).astype(int)
    number = lambda tenth: f"{tenth / 10:g}"
    x, y = tenths[0]
    steps = "".join(f" {number(dx)} {number(dy)}" for dx, dy in np.diff(tenths, axis=0))
    return f"M{number(x)} {number(y)}l{steps.strip()}z"


def main():
    picture = cv2.imread(sys.argv[1])
    if picture is None or picture.shape[1::-1] != SIZE:
        sys.exit(f"{sys.argv[1]} is not a picture of {SIZE[0]} × {SIZE[1]} pixels")
    paths = [to_path(points) for points in outlines(repair(is_land(picture)))]
    svg = f"""<!-- Outlines traced from the in-game map by scripts/trace-coastline.py. -->
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {SIZE[0]} {SIZE[1]}">
<path id="land" vector-effect="non-scaling-stroke" fill-rule="evenodd" d="{chr(10).join(paths)}"/>
</svg>
"""
    OUT.write_text(svg, encoding="utf-8", newline="\n")
    print(f"{len(paths)} coastlines, {round(len(svg) / 1024)} KB")


if __name__ == "__main__":
    main()
