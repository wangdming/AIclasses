"""Crop the part of a student page before its first new printed question.

The homography and scale come from the verified blank-paper alignment. This
keeps the crop in template coordinates even when the uploaded photo has a
different margin, size or orientation.
"""

import json
import sys
from pathlib import Path

import cv2
import numpy as np


def crop(source, destination, matrix, scale, template_size, boundary_y,
         blank_template=None, panels=None):
    photo = cv2.imread(str(source), cv2.IMREAD_COLOR)
    if photo is None:
        raise ValueError('student photo unreadable')
    width, height = template_size
    if not (100 <= width <= 6000 and 100 <= height <= 8000 and
            0.1 <= scale <= 1 and 30 <= boundary_y <= height * .65):
        raise ValueError('cross-page crop geometry invalid')
    matrix = np.asarray(matrix, dtype=np.float64)
    if matrix.shape != (3, 3) or not np.isfinite(matrix).all() or abs(np.linalg.det(matrix)) < 1e-8:
        raise ValueError('cross-page homography invalid')
    if scale != 1:
        photo = cv2.resize(photo, (round(photo.shape[1] * scale),
                                   round(photo.shape[0] * scale)),
                           interpolation=cv2.INTER_AREA)
    aligned = cv2.warpPerspective(photo, np.linalg.inv(matrix), (width, height),
                                  flags=cv2.INTER_LINEAR,
                                  borderValue=(255, 255, 255))
    if panels is not None:
        transforms = np.asarray(panels,dtype=np.float64)
        if transforms.shape!=(2,3,3) or not np.isfinite(transforms).all():
            raise ValueError('invalid panel matrices')
        for side,m in enumerate(transforms):
            region = cv2.warpPerspective(photo,np.linalg.inv(m),(width,height),
                                         borderValue=(255,255,255))
            sl = slice(side*width//2,(side+1)*width//2)
            aligned[:,sl]=region[:,sl]
    snippet = aligned[:int(boundary_y), :]
    if not cv2.imwrite(str(destination), snippet, [cv2.IMWRITE_JPEG_QUALITY, 94]):
        raise ValueError('cross-page crop write failed')
    result = {'width': int(width), 'height': int(boundary_y)}
    if blank_template is not None:
        blank = cv2.imread(str(blank_template), cv2.IMREAD_COLOR)
        if blank is None or blank.shape[:2] != (height, width):
            raise ValueError('blank template image geometry changed')
        photo_gray = cv2.cvtColor(snippet, cv2.COLOR_BGR2GRAY)
        blank_gray = cv2.cvtColor(blank[:int(boundary_y), :], cv2.COLOR_BGR2GRAY)
        photo_ink = cv2.adaptiveThreshold(photo_gray, 255,
                                          cv2.ADAPTIVE_THRESH_GAUSSIAN_C,
                                          cv2.THRESH_BINARY_INV, 31, 15)
        blank_ink = cv2.adaptiveThreshold(blank_gray, 255,
                                          cv2.ADAPTIVE_THRESH_GAUSSIAN_C,
                                          cv2.THRESH_BINARY_INV, 31, 15)
        printed = cv2.dilate(blank_ink, np.ones((5, 5), np.uint8))
        extra = cv2.bitwise_and(photo_ink, cv2.bitwise_not(printed))
        extra[photo_gray > 185] = 0
        count, components, stats, _ = cv2.connectedComponentsWithStats(extra)
        keep = np.zeros_like(extra)
        for index in range(1, count):
            if stats[index, cv2.CC_STAT_AREA] >= 5:
                keep[components == index] = 255
        result['extraInkRatio'] = round(float(np.count_nonzero(keep) / keep.size), 6)
    return result


if __name__ == '__main__':
    if len(sys.argv) not in (4, 5):
        raise SystemExit('usage: timed-cross-page-crop.py source output geometry.json [blank-template.jpg]')
    geometry = json.loads(Path(sys.argv[3]).read_text())
    result = crop(Path(sys.argv[1]), Path(sys.argv[2]), geometry['templateToPhoto'],
                  geometry['sourceScale'], geometry['templateSize'], geometry['boundaryY'],
                  Path(sys.argv[4]) if len(sys.argv) == 5 else None,geometry.get('panelMatrices'))
    print(json.dumps(result))
