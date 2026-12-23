#!/usr/bin/env python3
"""Align fixed blank exam pages to student photos and tint added ink blue.

Only page numbers and geometric diagnostics leave this process. Input and output
images stay in the worker's private temporary directory.
"""
import json
import math
import hashlib
import os
import resource
import shutil
import tempfile
import time
import re
import subprocess
import sys
from pathlib import Path

import cv2
import numpy as np


MAX_EDGE = 1900


def three_column_templates(image):
    """Split a landscape blank spread only when both printed gutters are visible."""
    height, width = image.shape[:2]
    if not 1.2 < width / height < 1.8:
        return None
    preview_width = 1000
    preview = cv2.resize(image, (preview_width, round(height * preview_width / width)),
                         interpolation=cv2.INTER_AREA)
    gray = cv2.cvtColor(preview, cv2.COLOR_BGR2GRAY)
    counts = np.count_nonzero(gray < 165, axis=0)

    def gutter(fraction):
        middle = round(preview_width * fraction)
        radius = round(preview_width * .035)
        candidates = counts[middle-radius:middle+radius+1]
        median = float(np.median(candidates))
        # A printed page border is a narrow vertical peak. Absolute darkness
        # alone picks dense text just inside the next column on some scans.
        contrast = [int(counts[index] - np.median(counts[
            max(0, index-10):min(preview_width, index+11)]))
                    for index in range(middle-radius, middle+radius+1)]
        best = max(range(len(candidates)), key=lambda index:
                   (contrast[index], int(candidates[index])))
        peak = int(candidates[best])
        if (peak < max(20, preview.shape[0] * .06) or
                contrast[best] < max(10, preview.shape[0] * .04) or
                peak < median * 1.2):
            return None
        return round((middle-radius+best) * width / preview_width)

    first, second = gutter(.345), gutter(.66)
    if first is None or second is None or second-first < width * .25:
        return None
    overlap = max(2, round(width * .001))
    return [image[:, :first+overlap],
            image[:, first-overlap:second+overlap],
            image[:, second-overlap:]]


def scaled(image):
    height, width = image.shape[:2]
    factor = min(1.0, MAX_EDGE / max(height, width))
    if factor == 1:
        return image, factor
    return cv2.resize(image, (round(width * factor), round(height * factor)),
                      interpolation=cv2.INTER_AREA), factor


def features(image, sift):
    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
    return sift.detectAndCompute(gray, None)


def printed_edge_overlap(template_image, student_image, matrix):
    sh, sw = student_image.shape[:2]
    warped = cv2.warpPerspective(template_image, matrix, (sw, sh),
                                 borderValue=(255, 255, 255))
    expected = cv2.Canny(cv2.cvtColor(warped, cv2.COLOR_BGR2GRAY), 70, 150)
    observed = cv2.dilate(cv2.Canny(cv2.cvtColor(student_image, cv2.COLOR_BGR2GRAY),
                                    70, 150), np.ones((5, 5), np.uint8))
    return np.count_nonzero(cv2.bitwise_and(expected, observed)) / max(
        1, np.count_nonzero(expected))


def candidate(template, student, sift, matcher):
    tk, td = template['features']
    sk, sd = student['features']
    if td is None or sd is None or len(tk) < 40 or len(sk) < 40:
        return None
    pairs = matcher.knnMatch(td, sd, k=2)
    good = [first for first, second in pairs if first.distance < 0.72 * second.distance]
    if len(good) < 35:
        return None
    source = np.float32([tk[m.queryIdx].pt for m in good]).reshape(-1, 1, 2)
    target = np.float32([sk[m.trainIdx].pt for m in good]).reshape(-1, 1, 2)
    matrix, mask = cv2.findHomography(source, target, cv2.RANSAC, 4.0)
    if matrix is None or mask is None:
        return None
    inliers = int(mask.sum())
    ratio = inliers / len(good)
    if inliers < 28 or ratio < 0.28:
        return None
    th, tw = template['image'].shape[:2]
    sh, sw = student['image'].shape[:2]
    corners = cv2.perspectiveTransform(
        np.float32([[[0, 0]], [[tw, 0]], [[tw, th]], [[0, th]]]), matrix)[:, 0]
    area = abs(cv2.contourArea(corners.astype(np.float32))) / (sw * sh)
    if not 0.35 < area < 1.25:
        return None
    if (corners[:, 0].min() < -sw * 0.3 or corners[:, 0].max() > sw * 1.3 or
            corners[:, 1].min() < -sh * 0.3 or corners[:, 1].max() > sh * 1.3):
        return None
    x, y = source[mask[:, 0] == 1, 0, 0], source[mask[:, 0] == 1, 0, 1]
    coverage = (x.max() - x.min()) * (y.max() - y.min()) / (tw * th)
    if coverage < 0.12:
        return None
    return {'matrix': matrix, 'inliers': inliers, 'ratio': ratio,
            'coverage': float(coverage), 'score': inliers * ratio * coverage}


def verified_feature_candidate(template, student, matcher):
    """Recover printed pages whose dense, repetitive text defeats the raw SIFT count.

    Mutual feature matches propose a transform; independent whole-page edge overlap
    must then confirm it. A small set of locally plausible points alone is not a
    sufficient page identity or registration signal.
    """
    tk, td = template['features']
    sk, sd = student['features']
    if td is None or sd is None or len(tk) < 40 or len(sk) < 40:
        return None
    forward = matcher.knnMatch(td, sd, k=2)
    backward = matcher.knnMatch(sd, td, k=2)
    reverse = {(first.trainIdx, first.queryIdx) for first, second in backward
               if first.distance < .72 * second.distance}
    good = [first for first, second in forward
            if first.distance < .72 * second.distance and
            (first.queryIdx, first.trainIdx) in reverse]
    if len(good) < 10:
        return None
    source = np.float32([tk[m.queryIdx].pt for m in good]).reshape(-1, 1, 2)
    target = np.float32([sk[m.trainIdx].pt for m in good]).reshape(-1, 1, 2)
    matrix, mask = cv2.findHomography(source, target, cv2.RANSAC, 5.0)
    if matrix is None or mask is None:
        return None
    inliers = int(mask.sum())
    ratio = inliers / len(good)
    if inliers < 7 or ratio < .34:
        return None
    th, tw = template['image'].shape[:2]
    sh, sw = student['image'].shape[:2]
    corners = cv2.perspectiveTransform(
        np.float32([[[0, 0]], [[tw, 0]], [[tw, th]], [[0, th]]]), matrix)[:, 0]
    area = abs(cv2.contourArea(corners.astype(np.float32))) / (sw * sh)
    if not .35 < area < 1.25 or (
            corners[:, 0].min() < -sw * .3 or corners[:, 0].max() > sw * 1.3 or
            corners[:, 1].min() < -sh * .3 or corners[:, 1].max() > sh * 1.3):
        return None
    x = source[mask[:, 0] == 1, 0, 0]
    y = source[mask[:, 0] == 1, 0, 1]
    coverage = (x.max() - x.min()) * (y.max() - y.min()) / (tw * th)
    if coverage < .2:
        return None
    overlap = printed_edge_overlap(template['image'], student['image'], matrix)
    # Fewer point matches need stronger independent agreement from the full
    # printed page. A text-heavy page can have many good matches but lower
    # edge overlap because the student's scan is compressed differently.
    if overlap < (.62 if inliers >= 15 else .78):
        return None
    return {'matrix': matrix, 'inliers': inliers, 'ratio': ratio,
            'coverage': float(coverage), 'score': float(overlap * 100),
            'method': 'verified_features', 'edgeOverlap': float(overlap)}


def orb_candidate(template, student, matcher, rotated_rescue=False):
    """Verify a printed page despite bold photocopy text or JPEG artifacts."""
    tk, td = template['orb_features']
    sk, sd = student['orb_features']
    if td is None or sd is None or len(tk) < 40 or len(sk) < 40:
        return None
    pairs = matcher.knnMatch(td, sd, k=2)
    good = [first for first, second in pairs if first.distance < .75 * second.distance]
    if len(good) < 35:
        return None
    source = np.float32([tk[m.queryIdx].pt for m in good]).reshape(-1, 1, 2)
    target = np.float32([sk[m.trainIdx].pt for m in good]).reshape(-1, 1, 2)
    matrix, mask = cv2.findHomography(source, target, cv2.RANSAC, 5.0)
    if matrix is None or mask is None:
        return None
    inliers = int(mask.sum())
    ratio = inliers / len(good)
    if inliers < 25 or ratio < .25:
        return None
    th, tw = template['image'].shape[:2]
    sh, sw = student['image'].shape[:2]
    corners = cv2.perspectiveTransform(
        np.float32([[[0, 0]], [[tw, 0]], [[tw, th]], [[0, th]]]), matrix)[:, 0]
    area = abs(cv2.contourArea(corners.astype(np.float32))) / (sw * sh)
    if not .35 < area < 1.25 or (
            corners[:, 0].min() < -sw * .3 or corners[:, 0].max() > sw * 1.3 or
            corners[:, 1].min() < -sh * .3 or corners[:, 1].max() > sh * 1.3):
        return None
    x = source[mask[:, 0] == 1, 0, 0]
    y = source[mask[:, 0] == 1, 0, 1]
    coverage = (x.max() - x.min()) * (y.max() - y.min()) / (tw * th)
    if coverage < .12:
        return None
    overlap = printed_edge_overlap(template['image'], student['image'], matrix)
    # A page with clipped corner marks can still be independently verified by
    # many geometrically spread printed features and the full-page edge map.
    # Only the explicit upside-down rescue uses this narrower exception.
    minimum_overlap = (.68 if rotated_rescue and inliers >= 150 and
                       ratio >= .34 and coverage >= .12 else
                       .68 if inliers >= 100 and ratio >= .4 else .72)
    if overlap < minimum_overlap:
        return None
    return {'matrix': matrix, 'inliers': inliers, 'ratio': ratio,
            'coverage': float(coverage), 'score': float(overlap * 100),
            'method': 'verified_orb', 'edgeOverlap': float(overlap)}


def correction_degrees(template, match):
    """Infer page direction from printed geometry, not from page order alone."""
    height, width = template['image'].shape[:2]
    points = cv2.perspectiveTransform(
        np.float32([[[width * .3, height * .5]],
                    [[width * .7, height * .5]]]), match['matrix'])[:, 0]
    vector = points[1] - points[0]
    angle = math.degrees(math.atan2(float(vector[1]), float(vector[0])))
    for observed, correction in ((0, 0), (90, 270), (-90, 90),
                                 (180, 180), (-180, 180)):
        if abs(angle - observed) <= 20:
            return correction
    return 0


def orientation_conflicts_with_text(student, degrees):
    """Reject an automatic turn only when independent page text is decisive.

    Geometric matching can align a repeated or nearly symmetric printed layout
    in the wrong direction. OSD is a veto, never a reason to rotate on its own.
    Unavailable or weak OSD leaves the existing geometry decision unchanged.
    """
    if 'text_orientation' not in student:
        student['text_orientation'] = None
        encoded, image = cv2.imencode('.png', student['image'])
        if encoded:
            try:
                result = subprocess.run(
                    ['tesseract', 'stdin', 'stdout', '--psm', '0', '-l', 'osd'],
                    input=image.tobytes(), capture_output=True, timeout=8,
                    check=False)
                output = result.stdout.decode('utf-8', errors='replace')
                direction = re.search(r'^Orientation in degrees: (0|90|180|270)$',
                                      output, re.MULTILINE)
                confidence = re.search(r'^Orientation confidence: ([\d.]+)$',
                                       output, re.MULTILINE)
                if (result.returncode == 0 and direction and confidence and
                        float(confidence.group(1)) >= 8):
                    student['text_orientation'] = int(direction.group(1))
            except (OSError, subprocess.TimeoutExpired):
                pass
    observed = student['text_orientation']
    return observed is not None and observed != degrees


def upright_match(template, student, match, orb, matcher):
    degrees = correction_degrees(template, match)
    if not degrees:
        return student, match
    if orientation_conflicts_with_text(student, degrees):
        return None
    flag = {90: cv2.ROTATE_90_CLOCKWISE, 180: cv2.ROTATE_180,
            270: cv2.ROTATE_90_COUNTERCLOCKWISE}[degrees]
    image = cv2.rotate(student['image'], flag)
    turned = {'image': image, 'features': None,
              'orb_features': features(image, orb), 'grid_rows': None,
              'markers': registration_markers(image),
              'whole_file': student.get('whole_file'),
              'orientationDegrees': degrees}
    verified = orb_candidate(template, turned, matcher, rotated_rescue=True)
    if verified is None:
        verified = marker_candidate(template, turned)
    if verified is None or correction_degrees(template, verified):
        return None
    verified['method'] = 'verified_orb_rotated_'+str(degrees)
    return turned, verified


def grid_rows(image):
    height, width = image.shape[:2]
    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
    ink = cv2.adaptiveThreshold(gray, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C,
                                cv2.THRESH_BINARY_INV, 31, 15)
    contours, _ = cv2.findContours(ink, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    rows = []
    for contour in contours:
        x, y, w, h = cv2.boundingRect(contour)
        if (w > width * .68 and 20 < h < height * .12 and
                cv2.contourArea(contour) > width * 15):
            rows.append((y, contour))
    return [contour for _, contour in sorted(rows, key=lambda row: row[0])]


def grid_corners(rows):
    def ordered(contour):
        points = cv2.boxPoints(cv2.minAreaRect(contour))
        top = sorted(points, key=lambda point: point[1])[:2]
        bottom = sorted(points, key=lambda point: point[1])[2:]
        return sorted(top, key=lambda point: point[0]), sorted(bottom, key=lambda point: point[0])
    top, _ = ordered(rows[0])
    _, bottom = ordered(rows[-1])
    return np.float32([top[0], top[1], bottom[1], bottom[0]])


def grid_candidate(template, student):
    source, target = template['grid_rows'], student['grid_rows']
    if len(source) < 15 or len(target) < 15 or abs(len(source) - len(target)) > 3:
        return None
    source_quad, target_quad = grid_corners(source), grid_corners(target)
    matrix = cv2.getPerspectiveTransform(source_quad, target_quad)
    height, width = student['image'].shape[:2]
    panels = student.get('panels')
    if panels:
        blank = np.full_like(photo,255)
        valid = np.zeros((height,width),np.uint8)
        tw = template['image'].shape[1]//2
        for side,m in enumerate(panels):
            part = template['image'][:,side*tw:(side+1)*tw]
            transform = m @ np.array([[1,0,side*tw],[0,1,0],[0,0,1]])
            warp = cv2.warpPerspective(part,transform,(width,height),borderValue=(255,255,255))
            cv2.min(blank,warp,dst=blank)
            valid |= cv2.warpPerspective(np.full(part.shape[:2],255,np.uint8),transform,(width,height))
    else:
        blank = cv2.warpPerspective(template['image'], matrix, (width, height),
                                    borderValue=(255, 255, 255))
    source_gray = cv2.cvtColor(blank, cv2.COLOR_BGR2GRAY)
    target_gray = cv2.cvtColor(student['image'], cv2.COLOR_BGR2GRAY)
    source_ink = cv2.Canny(source_gray, 70, 150)
    target_ink = cv2.dilate(cv2.Canny(target_gray, 70, 150),
                            np.ones((7, 7), np.uint8))
    source_mask = np.zeros((height, width), np.uint8)
    cv2.fillConvexPoly(source_mask, target_quad.astype(np.int32), 255)
    expected = cv2.bitwise_and(source_ink, source_mask)
    overlap = (np.count_nonzero(cv2.bitwise_and(expected, target_ink)) /
               max(1, np.count_nonzero(expected)))
    if overlap < .43:
        return None
    return {'matrix': matrix, 'inliers': 0, 'ratio': float(overlap),
            'coverage': 1.0, 'score': float(100 * overlap), 'method': 'grid'}


def registration_markers(image):
    height, width = image.shape[:2]
    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
    count, _, stats, centroids = cv2.connectedComponentsWithStats(
        (gray < 65).astype(np.uint8))
    found = {}
    for index in range(1, count):
        x, y, w, h, area = stats[index]
        if (area < max(120, width * height * .00015) or
                w > width * .12 or h > height * .08 or
                not (y < height * .15 or y > height * .85)):
            continue
        side = 'left' if x < width * .25 else 'right' if x > width * .75 else None
        if not side:
            continue
        key = ('top' if y < height * .15 else 'bottom') + '-' + side
        if key not in found or area > found[key][0]:
            found[key] = (area, centroids[index].astype(np.float32))
    return {key: value[1] for key, value in found.items()}


def marker_candidate(template, student):
    source = template['markers']
    target = student['markers']
    keys = [key for key in ['top-left', 'top-right', 'bottom-right', 'bottom-left']
            if key in source and key in target]
    if len(keys) < 2:
        return None
    a = np.float32([source[key] for key in keys])
    b = np.float32([target[key] for key in keys])
    if len(keys) == 4:
        matrix = cv2.getPerspectiveTransform(a, b)
    elif len(keys) == 3:
        affine = cv2.getAffineTransform(a, b)
        matrix = np.vstack([affine, [0, 0, 1]])
    else:
        if np.linalg.norm(a[0] - a[1]) < template['image'].shape[1] * .3:
            return None
        affine, _ = cv2.estimateAffinePartial2D(a, b, method=cv2.LMEDS)
        if affine is None:
            return None
        matrix = np.vstack([affine, [0, 0, 1]])
    height, width = student['image'].shape[:2]
    panels = student.get('panels')
    if panels:
        blank = np.full_like(photo,255)
        valid = np.zeros((height,width),np.uint8)
        tw = template['image'].shape[1]//2
        for side,m in enumerate(panels):
            part = template['image'][:,side*tw:(side+1)*tw]
            transform = m @ np.array([[1,0,side*tw],[0,1,0],[0,0,1]])
            warp = cv2.warpPerspective(part,transform,(width,height),borderValue=(255,255,255))
            cv2.min(blank,warp,dst=blank)
            valid |= cv2.warpPerspective(np.full(part.shape[:2],255,np.uint8),transform,(width,height))
    else:
        blank = cv2.warpPerspective(template['image'], matrix, (width, height),
                                    borderValue=(255, 255, 255))
    expected = cv2.Canny(cv2.cvtColor(blank, cv2.COLOR_BGR2GRAY), 70, 150)
    observed = cv2.dilate(cv2.Canny(cv2.cvtColor(student['image'], cv2.COLOR_BGR2GRAY),
                                    70, 150), np.ones((15, 15), np.uint8))
    region = np.full((height, width), 255, np.uint8)
    if len(keys) >= 3:
        region.fill(0)
        cv2.fillConvexPoly(region, b.astype(np.int32), 255)
    expected = cv2.bitwise_and(expected, region)
    overlap = (np.count_nonzero(cv2.bitwise_and(expected, observed)) /
               max(1, np.count_nonzero(expected)))
    if overlap < .4:
        return None
    return {'matrix': matrix, 'inliers': 0, 'ratio': float(overlap),
            'coverage': 1.0, 'score': float(100 * overlap),
            'method': 'markers' if len(keys) == 4 else 'markers_partial',
            'markerCount': len(keys)}


def difference_overlay(template, student, matrix):
    photo = student['image']
    height, width = photo.shape[:2]
    panels = student.get('panels')
    if panels:
        blank = np.full_like(photo,255)
        valid = np.zeros((height,width),np.uint8)
        tw = template['image'].shape[1]//2
        for side,m in enumerate(panels):
            part = template['image'][:,side*tw:(side+1)*tw]
            transform = m @ np.array([[1,0,side*tw],[0,1,0],[0,0,1]])
            warp = cv2.warpPerspective(part,transform,(width,height),borderValue=(255,255,255))
            cv2.min(blank,warp,dst=blank)
            valid |= cv2.warpPerspective(np.full(part.shape[:2],255,np.uint8),transform,(width,height))
    else:
        blank = cv2.warpPerspective(template['image'], matrix, (width, height),
                                    borderValue=(255, 255, 255))
    blank_gray = cv2.cvtColor(blank, cv2.COLOR_BGR2GRAY)
    del blank
    photo_gray = cv2.cvtColor(photo, cv2.COLOR_BGR2GRAY)
    photo_ink = cv2.adaptiveThreshold(photo_gray, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C,
                                     cv2.THRESH_BINARY_INV, 31, 15)
    blank_ink = cv2.adaptiveThreshold(blank_gray, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C,
                                     cv2.THRESH_BINARY_INV, 31, 15)
    printed = cv2.dilate(blank_ink, np.ones((5, 5), np.uint8))
    extra = cv2.bitwise_and(photo_ink, cv2.bitwise_not(printed))
    extra[photo_gray > 185] = 0
    del blank_gray, photo_gray, photo_ink, blank_ink, printed
    if not panels:
        valid = cv2.warpPerspective(np.full(template['image'].shape[:2], 255, np.uint8),
                                matrix, (width, height))
    extra[valid < 255] = 0
    count, components, stats, _ = cv2.connectedComponentsWithStats(extra)
    selected = stats[:, cv2.CC_STAT_AREA] >= 5
    selected[0] = False
    chosen = selected[components]
    ratio = float(np.count_nonzero(chosen) / max(1, np.count_nonzero(valid)))
    del extra, components, stats, selected, valid
    if student.get('whole_file'):
        original = cv2.imread(str(student['whole_file']), cv2.IMREAD_COLOR)
        if original is None:
            raise ValueError('whole page missing')
        rotation = student.get('orientationDegrees', 0)
        if rotation:
            original = cv2.rotate(original, {90: cv2.ROTATE_90_CLOCKWISE,
                                             180: cv2.ROTATE_180,
                                             270: cv2.ROTATE_90_COUNTERCLOCKWISE}[rotation])
        oh, ow = original.shape[:2]
        if max(oh, ow) > 3600:
            factor = 3600 / max(oh, ow)
            original = cv2.resize(original, (round(ow*factor), round(oh*factor)),
                                  interpolation=cv2.INTER_AREA)
        chosen = cv2.resize(chosen.astype(np.uint8), original.shape[1::-1],
                            interpolation=cv2.INTER_NEAREST) > 0
        overlay = original
    else:
        overlay = photo.copy()
    tint = np.array([220, 85, 30], dtype=np.uint8)
    overlay[chosen] = (overlay[chosen].astype(np.float32) * .25 +
                       tint.astype(np.float32) * .75).astype(np.uint8)
    return overlay, ratio


def aligned_result(index, output, template, student, match, factor, classify_only=False):
    rotation = student.get('orientationDegrees', 0)
    if classify_only:
        return {'inputIndex': index, 'status': 'aligned',
                'templatePage': template['number'],
                'inliers': match['inliers'], 'inlierRatio': round(match['ratio'], 3),
                'coverage': round(match['coverage'], 3),
                'method': match.get('method', 'features'), 'sourceScale': factor,
                'orientationDegrees': rotation,
                **({'edgeOverlap': round(match['edgeOverlap'], 3)}
                   if 'edgeOverlap' in match else {})}
    overlay, ink_ratio = difference_overlay(template, student, match['matrix'])
    if ink_ratio > 0.18:
        return {'inputIndex': index, 'status': 'difference_excessive',
                'templatePage': template['number']}
    destination = output / f'difference-{index + 1}.jpg'
    cv2.imwrite(str(destination), overlay, [cv2.IMWRITE_JPEG_QUALITY, 92])
    height, width = student['image'].shape[:2]
    # Map template points through the upright working image back to the
    # original uploaded photo. The two images may swap axes at 90/270 degrees.
    restore = ({0: np.eye(3),
                90: np.array([[0, 1, 0], [-1, 0, width-1], [0, 0, 1]]),
                180: np.array([[-1, 0, width-1], [0, -1, height-1], [0, 0, 1]]),
                270: np.array([[0, -1, height-1], [1, 0, 0], [0, 0, 1]])}
               [rotation])
    return {'inputIndex': index, 'status': 'aligned',
            'templatePage': template['number'], 'image': str(destination),
            'inliers': match['inliers'], 'inlierRatio': round(match['ratio'], 3),
            'coverage': round(match['coverage'], 3),
            'method': match.get('method', 'features'), 'orientationDegrees': rotation,
            **({'edgeOverlap': round(match['edgeOverlap'], 3)}
               if 'edgeOverlap' in match else {}),
            'differenceRatio': round(ink_ratio, 4), 'sourceScale': factor,
            'templateSize': list(template['image'].shape[1::-1]),
            **({'panelMatrices':[(restore @ m).tolist() for m in student['panels']]} if student.get('panels') else {}),
            'templateToPhoto': (restore @ match['matrix']).tolist()}


def recover_ordered_partial_markers(results, pending, templates, output, classify_only=False):
    """Use reliable page anchors only for a contiguous, geometrically supported gap."""
    index = 0
    while index < len(results):
        if results[index]['status'] != 'unmatched':
            index += 1
            continue
        start = index
        while index < len(results) and results[index]['status'] == 'unmatched':
            index += 1
        end = index
        before = results[start - 1] if start else None
        after = results[end] if end < len(results) else None
        before_page = before.get('templatePage') if before and before['status'] == 'aligned' else None
        after_page = after.get('templatePage') if after and after['status'] == 'aligned' else None
        if before_page is None and after_page is None:
            continue
        # A confidently matched page 1 after a gap also anchors a new paper.
        # Never bridge two papers as one monotonically numbered sheet.
        if before_page is not None and after_page == 1:
            after_page = None
        first = before_page + 1 if before_page is not None else after_page - (end - start)
        if (first < 1 or first + end - start - 1 > len(templates) or
                after_page is not None and first + end - start != after_page):
            continue
        chosen = []
        for position in range(start, end):
            expected = first + position - start
            entry = pending.get(position)
            if entry is None:
                break
            student, factor, matches = entry
            eligible = [(template, match) for template, match in matches
                        if template['number'] >= expected and
                        (after_page is None or template['number'] < after_page)]
            eligible.sort(key=lambda item: item[1]['score'], reverse=True)
            if (not eligible or eligible[0][0]['number'] != expected or
                    eligible[0][1]['ratio'] < .68 or
                    eligible[0][1]['markerCount'] < 2):
                break
            chosen.append((position, student, factor, *eligible[0]))
        if len(chosen) != end - start:
            continue
        recovered = [aligned_result(position, output, template, student, match,
                                    factor, classify_only)
                     for position, student, factor, template, match in chosen]
        if all(result['status'] == 'aligned' for result in recovered):
            for result in recovered:
                result['method'] = 'markers_ordered'
                results[result['inputIndex']] = result


def build_templates(pdf, output, whole, sift, orb):
    subprocess.run(['pdftoppm', '-jpeg', '-r', '160', '-jpegopt', 'quality=90',
                    str(pdf), str(output / 'blank')], check=True,
                   stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, timeout=120)
    pages = sorted(output.glob('blank-*.jpg'),
                   key=lambda file: int(file.stem.split('-')[-1]))
    if not 1 <= len(pages) <= 40:
        raise ValueError('blank paper page count must be 1..40')
    templates = []
    split_count = 0
    for file in pages:
        image = cv2.imread(str(file), cv2.IMREAD_COLOR)
        if image is None:
            raise ValueError('blank paper page image unreadable')
        parts = None if whole else three_column_templates(image)
        if parts is not None:
            split_count += 1
        for part in parts or [image]:
            part, _ = scaled(part)
            number = len(templates) + 1
            template_file = output / f'template-{number:03d}.jpg'
            if not cv2.imwrite(str(template_file), part):
                raise ValueError('blank paper template image could not be saved')
            templates.append({'number': number, 'image': part,
                              'file': str(template_file),
                              'features': features(part, sift),
                              'orb_features': features(part, orb),
                              'grid_rows': grid_rows(part),
                              'markers': registration_markers(part)})
    if split_count not in (0, len(pages)):
        raise ValueError('blank paper has mixed single- and three-column spreads')
    return templates, len(pages), split_count


def cached_templates(pdf, output, whole, sift, orb):
    # Only the blank template enters this cache. The worker holds the host
    # alignment lock throughout read, publication and eviction.
    scope = os.getenv('TIMED_BLANK_SCOPE', '')
    folder = None
    if re.fullmatch('[a-f0-9]{64}', scope) and os.getenv('TIMED_BLANK_CACHE', '1') != '0':
        try:
            root = Path(tempfile.gettempdir()) / ('grade-blanks-' + str(os.getuid()))
            root.mkdir(mode=0o700, exist_ok=True)
            if root.is_symlink() or root.stat().st_uid != os.getuid() or root.stat().st_mode & 0o077:
                raise PermissionError('cache ownership')
            salt = scope + cv2.__version__ + str(whole) + str(MAX_EDGE)
            digest = hashlib.sha256(salt.encode() + Path(__file__).read_bytes())
            with pdf.open('rb') as stream:
                for block in iter(lambda: stream.read(1024*1024), b''):
                    digest.update(block)
            folder = root / digest.hexdigest()
            total = 0
            for entry in sorted(root.iterdir(), key=lambda p:p.stat().st_mtime, reverse=True):
                if entry.is_symlink() or not entry.is_dir():
                    continue
                size = sum(f.stat().st_size for f in entry.iterdir())
                if time.time() - entry.stat().st_mtime > 6*3600 or total + size > 384*1024*1024:
                    shutil.rmtree(entry, ignore_errors=True)
                else:
                    total += size
        except OSError:
            folder = None
    if folder and folder.is_dir():
        try:
            meta = json.loads((folder / 'index.json').read_text())
            templates = []
            for n, checksum in enumerate(meta['checksums'], 1):
                f = folder / (str(n)+'.npz')
                if hashlib.sha256(f.read_bytes()).hexdigest() != checksum:
                    raise ValueError('blank cache checksum')
                with np.load(f, allow_pickle=False) as raw:
                    part = raw['image']
                    dest = output / f'template-{n:03d}.jpg'
                    if not cv2.imwrite(str(dest), part):
                        raise ValueError('template output')
                    row = {'number':n,'image':part,'file':str(dest),
                           'grid_rows':grid_rows(part),'markers':registration_markers(part)}
                    for key in ('features','orb_features'):
                        coords = raw[key+'_xy']
                        desc = raw[key+'_desc']
                        row[key] = ([cv2.KeyPoint(float(x),float(y),1) for x,y in coords],
                                    desc if desc.size else None)
                    templates.append(row)
            if not templates or len(templates) != meta['count']*(3 if meta['split'] else 1):
                raise ValueError('blank cache page count')
            os.utime(folder, None)
            return templates,meta['count'],meta['split'],True
        except Exception:
            shutil.rmtree(folder,ignore_errors=True)
    templates, count, split = build_templates(pdf,output,whole,sift,orb)
    if folder:
        stage = None
        try:
            stage = Path(tempfile.mkdtemp(dir=folder.parent))
            digests = []
            for row in templates:
                data = {'image':row['image']}
                for key in ('features','orb_features'):
                    pts, desc = row[key]
                    data[key+'_xy'] = np.array([p.pt for p in pts], dtype=np.float32)
                    data[key+'_desc'] = desc if desc is not None else np.empty(0)
                f = stage / (str(row['number'])+'.npz')
                np.savez(f, **data)
                total += f.stat().st_size
                if total > 384*1024*1024:
                    raise OSError('blank cache full')
                digests.append(hashlib.sha256(f.read_bytes()).hexdigest())
            (stage / 'index.json').write_text(json.dumps({'checksums':digests,'count':count,'split':split}))
            stage.rename(folder)
        except OSError:
            if stage:
                shutil.rmtree(stage, ignore_errors=True)
    return templates,count,split,False


def run(pdf, output, photos, classify_only=False, whole=False, spread_mode=None):
    import time
    started = time.monotonic()
    output.mkdir(mode=0o700, parents=True, exist_ok=True)
    sift = cv2.SIFT_create(nfeatures=4500)
    matcher = cv2.BFMatcher(cv2.NORM_L2)
    orb = cv2.ORB_create(nfeatures=6000, edgeThreshold=18, fastThreshold=7)
    orb_matcher = cv2.BFMatcher(cv2.NORM_HAMMING)
    templates, page_count, split_count, cache_hit = cached_templates(pdf,output,whole,sift,orb)
    # Opt in only on a two-panel manifest. A single-sheet blank that
    # already matches remains on its existing path.
    if whole and spread_mode and photos and not split_count:
        import runpy
        spread = runpy.run_path(str(Path(__file__).with_name('timed-spread.py')))
        paired = spread['classify'](templates,photos,output,scaled,aligned_result,classify_only,
                                    spread_mode=='--paired')
        if paired:
            paired['timings']={'cacheHit':cache_hit,'classifyMs':paired.pop('classifyMs'),
                'renderMs':paired.pop('renderMs')+round((paired.pop('started')-started)*1000)}
            return paired
    rendered = time.monotonic()
    results, pending = [], {}
    for index, file in enumerate(photos):
        image = cv2.imread(str(file), cv2.IMREAD_COLOR)
        if image is None:
            raise ValueError('student photo unreadable')
        image, factor = scaled(image)
        student = {'image': image, 'features': None,
                   'orb_features': features(image, orb),
                   'grid_rows': None,
                   'markers': registration_markers(image),
                   'whole_file': file if whole and not classify_only else None}
        # A cyclic page number is only a search hint. ORB geometry and the
        # independent full-page printed edge check establish page identity.
        expected = templates[index % len(templates)]
        expected_orb = orb_candidate(expected, student, orb_matcher)
        if expected_orb is not None and expected_orb['edgeOverlap'] >= .78:
            upright = upright_match(expected, student, expected_orb, orb, orb_matcher)
            if upright is not None:
                checked_student, checked_match = upright
                if checked_student is student:
                    checked_match['method'] = 'verified_orb_sequence'
                results.append(aligned_result(index, output, expected, checked_student,
                                              checked_match, factor, classify_only))
                continue
        marker_matches, feature_matches = [], []
        for template in templates:
            marker = marker_candidate(template, student)
            if marker is not None:
                marker_matches.append((template, marker))
        marker_matches.sort(key=lambda entry: entry[1]['score'], reverse=True)
        marker_clear = (marker_matches and
                        (marker_matches[0][1]['ratio'] >= .78 and
                         marker_matches[0][1]['markerCount'] == 4 or
                         marker_matches[0][1]['ratio'] >= .70 and
                         marker_matches[0][1]['markerCount'] == 3) and
                        (len(marker_matches) == 1 or
                         marker_matches[0][1]['score'] >=
                         marker_matches[1][1]['score'] * 1.08))
        if marker_clear:
            matches = marker_matches
            separation = 1.08
        else:
            student['features'] = features(image, sift)
            student['grid_rows'] = grid_rows(image)
            # Consecutive scans often follow the fixed paper's page cycle. This is
            # only a search-order hint: geometry and full-page printed overlap
            # must independently verify the expected page before we skip others.
            expected_match = verified_feature_candidate(expected, student, matcher)
            if expected_match is not None and expected_match['edgeOverlap'] >= .80:
                upright = upright_match(expected, student, expected_match, orb, orb_matcher)
                if upright is not None:
                    checked_student, checked_match = upright
                    if checked_student is student:
                        checked_match['method'] = 'verified_sequence'
                    results.append(aligned_result(index, output, expected, checked_student,
                                                  checked_match, factor, classify_only))
                    continue
            for template in templates:
                result = orb_candidate(template, student, orb_matcher)
                if result is None:
                    result = candidate(template, student, sift, matcher)
                if result is None:
                    result = grid_candidate(template, student)
                if result is None:
                    result = verified_feature_candidate(template, student, matcher)
                if result is not None:
                    feature_matches.append((template, result))
            feature_matches.sort(key=lambda entry: entry[1]['score'], reverse=True)
            matches = feature_matches
            separation = 1.15
        if not matches or (len(matches) > 1 and
                           matches[0][1]['score'] < matches[1][1]['score'] * separation):
            # Retry only an otherwise unmatched page at right angles. The
            # printed-page geometry, edge overlap, and separation from every
            # other template must each agree; page order is never evidence by
            # itself. This also keeps inverted ink upright for the grader.
            rotated_matches = []
            for degrees, flag in ((180, cv2.ROTATE_180),
                                  (90, cv2.ROTATE_90_CLOCKWISE),
                                  (270, cv2.ROTATE_90_COUNTERCLOCKWISE)):
                turned_image = cv2.rotate(image, flag)
                turned = {'image': turned_image, 'features': None,
                          'orb_features': features(turned_image, orb),
                          'grid_rows': None,
                          'markers': registration_markers(turned_image),
                          'whole_file': student.get('whole_file'),
                          'orientationDegrees': degrees}
                for template in templates:
                    th, tw = template['image'].shape[:2]
                    sh, sw = turned_image.shape[:2]
                    # The same printed sheet may have modest crop variation,
                    # but a portrait page cannot become a landscape page.
                    if not .72 < (sw / sh) / (tw / th) < 1.38:
                        continue
                    candidate_match = orb_candidate(template, turned, orb_matcher,
                                                    rotated_rescue=True)
                    if (candidate_match is not None and candidate_match['inliers'] >= 150 and
                            candidate_match['ratio'] >= .34 and
                            candidate_match['edgeOverlap'] >= .68):
                        rotated_matches.append((template, candidate_match, turned))
            rotated_matches.sort(key=lambda entry: entry[1]['score'], reverse=True)
            if rotated_matches and (len(rotated_matches) == 1 or
                                    rotated_matches[0][1]['score'] >=
                                    rotated_matches[1][1]['score'] * 1.15):
                template, match, turned = rotated_matches[0]
                if orientation_conflicts_with_text(student,
                                                   turned['orientationDegrees']):
                    results.append({'inputIndex': index, 'status': 'unmatched'})
                    pending[index] = (student, factor, marker_matches)
                    continue
                match['method'] = 'verified_orb_rotated_'+str(turned['orientationDegrees'])
                results.append(aligned_result(index, output, template, turned,
                                              match, factor, classify_only))
                continue
            results.append({'inputIndex': index, 'status': 'unmatched'})
            pending[index] = (student, factor, marker_matches)
            continue
        template, match = matches[0]
        upright = upright_match(template, student, match, orb, orb_matcher)
        if upright is None:
            results.append({'inputIndex': index, 'status': 'unmatched'})
            pending[index] = (student, factor, marker_matches)
            continue
        checked_student, checked_match = upright
        results.append(aligned_result(index, output, template, checked_student,
                                      checked_match, factor, classify_only))
    recover_ordered_partial_markers(results, pending, templates, output, classify_only)
    return {'sourcePages': page_count, 'templatePages': len(templates),
            'templateImages': [template['file'] for template in templates],
            'layout': 'three_columns' if split_count else 'single_pages',
            'pages': results,
            'timings': {'cacheHit': cache_hit,
                        'peakBytes': resource.getrusage(resource.RUSAGE_SELF).ru_maxrss * (1 if sys.platform == 'darwin' else 1024),
                        'renderMs': round((rendered - started) * 1000),
                        'classifyMs': round((time.monotonic() - rendered) * 1000)}}


if __name__ == '__main__':
    try:
        classify_only = len(sys.argv) > 1 and sys.argv[1] == '--classify-only'
        args = sys.argv[2:] if classify_only else sys.argv[1:]
        whole = bool(args and args[0] == '--whole')
        if whole:
            args = args[1:]
        spread_mode = args[0] if args and args[0] in ('--probe-pairs','--paired') else None
        if spread_mode:
            args=args[1:]
        cv2.setNumThreads(1)
        # Rubric preparation renders the blank template before student pages are
        # available; alignment later supplies one or more student photos.
        if len(args) < 2:
            raise ValueError('usage: timed-template-align.py blank.pdf output-dir [photo...]')
        print(json.dumps(run(Path(args[0]), Path(args[1]),
                             [Path(value) for value in args[2:]], classify_only, whole, spread_mode),
                         ensure_ascii=False))
    except Exception as error:
        print(json.dumps({'error': type(error).__name__, 'detail': str(error)[:200]}),
              file=sys.stderr)
        sys.exit(1)
