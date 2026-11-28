import 'dart:typed_data';
import 'dart:ui' as ui;
import 'package:flutter/material.dart';

/// Returns the letterbox [Rect] for an [imgW]×[imgH] image displayed inside
/// a [canvasW]×[canvasH] viewport, preserving aspect ratio (contain-fit).
Rect fitImageRect(double imgW, double imgH, double canvasW, double canvasH) {
  if (imgW <= 0 || imgH <= 0 || canvasW <= 0 || canvasH <= 0) {
    return Rect.fromLTWH(0, 0, canvasW, canvasH);
  }
  final imgAspect = imgW / imgH;
  final canvasAspect = canvasW / canvasH;
  if (imgAspect > canvasAspect) {
    final h = canvasW / imgAspect;
    return Rect.fromLTWH(0, (canvasH - h) / 2, canvasW, h);
  } else {
    final w = canvasH * imgAspect;
    return Rect.fromLTWH((canvasW - w) / 2, 0, w, canvasH);
  }
}

enum DrawMode { tap, paint, pencil, eyedropper }

class Region {
  final int id;
  final Offset centroid;
  final int pixelCount;

  const Region({
    required this.id,
    required this.centroid,
    required this.pixelCount,
  });
}

/// Where a child should make their first tap (growth plan L12): the largest
/// area that is still uncoloured. Guided colour-by-number → the largest
/// NUMBERED area (its colour is then pre-selected, so the tap always fills);
/// free colour / numbers off → the largest meaningful area (any colour fills).
/// [Region.centroid] is the interior label point, so it lies inside the area.
/// Null until detection is done. Mirrors the web's canvas.js firstHintTarget().
Region? firstFillHintRegion({
  required RegionDetectionResult? detection,
  required Map<int, Color> regionColorMap,
  required Map<int, Color> regionColors,
  required bool guided,
}) {
  final d = detection;
  if (d == null) return null;
  // detection.regions is sorted by area, largest first.
  for (final r in d.regions) {
    if (r.id == d.backgroundRegionId || regionColors.containsKey(r.id)) continue;
    if (!regionColorMap.containsKey(r.id)) continue;
    if (guided && d.regionPaletteIndex[r.id] == null) continue;
    return r;
  }
  return null;
}

class Stroke {
  final List<Offset> points;
  final Color color;
  final double width;

  const Stroke({
    required this.points,
    required this.color,
    this.width = 4.0,
  });

  Stroke copyWithPoint(Offset p) =>
      Stroke(points: [...points, p], color: color, width: width);
}

class RegionDetectionResult {
  final Int32List pixelToRegion; // length = width * height; -1 = outline, 0+ = region id
  final List<Region> regions;   // sorted by area desc (region 0 = largest)
  final int width;
  final int height;
  final int backgroundRegionId;         // id of the outer background region
  final Map<int, int> regionColorMap;       // regionId → ARGB32 int (pre-assigned palette)
  final Map<int, int> regionPaletteIndex;   // regionId → 0-based palette index (for number display)
  final Uint8List? lineMask;            // length = width*height; 1 = visible line-art pixel
  final Uint8List? wallMask;            // structural boundary mask (lines + bridges + virtual frame) for BFS background fill

  const RegionDetectionResult({
    required this.pixelToRegion,
    required this.regions,
    required this.width,
    required this.height,
    this.backgroundRegionId = 0,
    this.regionColorMap = const {},
    this.regionPaletteIndex = const {},
    this.lineMask,
    this.wallMask,
  });
}

// Message sent to the region-detection Isolate
class RegionDetectParams {
  final Uint8List rgbaBytes; // RGBA, width*height*4 bytes
  final int width;
  final int height;
  final int minArea;
  final int maxNumbered; // difficulty-scaled cap on how many areas get a number
  final List<int> paletteArgb; // ARGB32 values of the palette colors

  const RegionDetectParams({
    required this.rgbaBytes,
    required this.width,
    required this.height,
    required this.minArea,
    this.maxNumbered = 48,
    this.paletteArgb = const [],
  });
}

// Message sent to the composite-image Isolate
class CompositeParams {
  final Uint8List originalRgba;
  final Int32List pixelToRegion;
  final Map<int, int> regionColors; // region id → ARGB int
  final int width;
  final int height;
  final Uint8List? lineMask; // 1 = visible line-art pixel, drawn on top of fills

  const CompositeParams({
    required this.originalRgba,
    required this.pixelToRegion,
    required this.regionColors,
    required this.width,
    required this.height,
    this.lineMask,
  });
}

/// What an undo entry reverses. Coloring mixes three edit kinds — region fills,
/// freehand strokes added, and freehand strokes erased — and a single undo stack
/// must reverse whichever came last. (Previously the stack only knew about region
/// fills, so pencil strokes couldn't be undone and the eraser left them behind.)
enum CanvasOp { fill, addStroke, eraseStrokes, pixelFill, fillBatch }

class CanvasAction {
  final CanvasOp op;

  // fill
  final int regionId;
  final Color? previousColor; // null = region was unfilled before

  // addStroke: the single stroke appended (undo pops it).
  // eraseStrokes: the strokes removed, paired with [strokeIndices] (their
  // original positions, ascending) so undo reinserts them exactly where they were.
  final List<Stroke> strokes;
  final List<int> strokeIndices;

  // pixelFill: a bounded BFS flood fill of a background pocket (see
  // CanvasController.floodFillAt), which edits raw composite pixels rather
  // than a discrete numbered region. [pixelIndices] are the touched pixel
  // indices (row*width+col); [previousRgba] holds their original 4 bytes
  // each, in the same order, so undo can restore them exactly.
  final List<int> pixelIndices;
  final Uint8List? previousRgba;

  // fillBatch: "✨ Fill the rest" colours many regions as ONE undo step.
  // [batchRegions] and [batchPrevious] are parallel (previous colour of each).
  final List<int> batchRegions;
  final List<Color?> batchPrevious;

  const CanvasAction.fill({required this.regionId, required this.previousColor})
      : op = CanvasOp.fill,
        strokes = const [],
        strokeIndices = const [],
        pixelIndices = const [],
        previousRgba = null,
        batchRegions = const [],
        batchPrevious = const [];

  const CanvasAction.addStroke()
      : op = CanvasOp.addStroke,
        regionId = -1,
        previousColor = null,
        strokes = const [],
        strokeIndices = const [],
        pixelIndices = const [],
        previousRgba = null,
        batchRegions = const [],
        batchPrevious = const [];

  const CanvasAction.eraseStrokes(this.strokes, this.strokeIndices)
      : op = CanvasOp.eraseStrokes,
        regionId = -1,
        previousColor = null,
        pixelIndices = const [],
        previousRgba = null,
        batchRegions = const [],
        batchPrevious = const [];

  const CanvasAction.pixelFill(
      {required this.pixelIndices, required this.previousRgba})
      : op = CanvasOp.pixelFill,
        regionId = -1,
        previousColor = null,
        strokes = const [],
        strokeIndices = const [],
        batchRegions = const [],
        batchPrevious = const [];

  const CanvasAction.fillBatch(
      {required this.batchRegions, required this.batchPrevious})
      : op = CanvasOp.fillBatch,
        regionId = -1,
        previousColor = null,
        strokes = const [],
        strokeIndices = const [],
        pixelIndices = const [],
        previousRgba = null;
}

class CanvasState {
  final ui.Image? baseImage;
  final ui.Image? compositeImage;
  final Uint8List? originalRgba;
  final Uint8List? compositeRgba; // current composite pixels — for the eyedropper
  final RegionDetectionResult? detection;
  final Map<int, Color> regionColors;
  final Color activeColor;
  final bool showNumbers;
  final DrawMode mode;
  final List<Stroke> strokes;
  final Stroke? currentStroke;
  final List<CanvasAction> undoStack;
  final bool isProcessing;
  final Map<int, Color> regionColorMap; // pre-assigned colors for guided mode
  final Color? hintColor;              // transient: pulses correct swatch on wrong tap
  final bool isFreeMode;               // one-way unlock: no enforcement, free color picker
  final Set<int> coveredRegions;       // free mode: target areas sufficiently covered by freehand strokes

  const CanvasState({
    this.baseImage,
    this.compositeImage,
    this.originalRgba,
    this.compositeRgba,
    this.detection,
    this.regionColors = const {},
    this.activeColor = const Color(0xFFFF4757),
    this.showNumbers = true,
    this.mode = DrawMode.tap,
    this.strokes = const [],
    this.currentStroke,
    this.undoStack = const [],
    this.isProcessing = false,
    this.regionColorMap = const {},
    this.hintColor,
    this.isFreeMode = false,
    this.coveredRegions = const {},
  });

  bool get hasImage => baseImage != null;

  /// The first-tap target for the "Tap here!" hint, see [firstFillHintRegion].
  Region? get firstFillHint => firstFillHintRegion(
        detection: detection,
        regionColorMap: regionColorMap,
        regionColors: regionColors,
        guided: showNumbers && !isFreeMode,
      );
  bool get isReady => hasImage && detection != null && !isProcessing;

  /// The "meaningful areas" a child is expected to colour = the would-be-numbered
  /// regions (regionColorMap keys). Identical set in guided and free mode; only
  /// what counts as "coloured" differs (see [_targetColoured]).
  bool _targetColoured(int id) {
    final filled = regionColors[id];
    if (isFreeMode) {
      // Free-colour: ANY colour counts — by a tap-fill OR by enough freehand
      // (pencil/paint) coverage. Children colour unevenly; coverage is measured
      // forgivingly upstream so a half-scribbled area still counts.
      return filled != null || coveredRegions.contains(id);
    }
    // Guided colour-by-number: must be the exact assigned colour.
    final assigned = regionColorMap[id];
    return filled != null &&
        assigned != null &&
        filled.toARGB32() == assigned.toARGB32();
  }

  /// Regions too small to reliably tap (< 0.05% of canvas pixels) are treated
  /// as auto-completed — they match the web's auto-complete logic in checkCompletion.
  bool _isTinyRegion(int id) {
    final det = detection;
    if (det == null) return false;
    final tiny = (det.width * det.height * 0.0005).round();
    for (final r in det.regions) {
      if (r.id == id) return r.pixelCount < tiny;
    }
    return false;
  }

  /// Meaningful areas still missing (not coloured, not too tiny to count), in
  /// regionColorMap order — what "✨ Fill the rest" colours.
  List<int> get missingTargets => [
        for (final id in regionColorMap.keys)
          if (!_targetColoured(id) && !_isTinyRegion(id)) id,
      ];

  /// How many meaningful areas are coloured so far.
  int get colouredTargetCount {
    var n = 0;
    for (final id in regionColorMap.keys) {
      if (_targetColoured(id) || _isTinyRegion(id)) n++;
    }
    return n;
  }

  /// True when the picture should celebrate.
  ///
  /// Guided mode: every numbered area in its exact colour (strict — that's the
  /// point of colour-by-number).
  ///
  /// Free mode: a forgiving, self-scaling ~90% of the meaningful areas coloured
  /// with any colour. With few big areas (Easy) 90% rounds up to "all of them"
  /// and finishing all is achievable; on dense pages it tolerates the slivers a
  /// child inevitably leaves uncoloured. The manual "I'm finished" button
  /// ([hasMeaningfulProgress]) is the always-available alternative.
  bool get isComplete {
    final total = regionColorMap.length;
    if (total == 0) return false;
    final done = colouredTargetCount;
    if (isFreeMode) return done >= (total * 0.9).ceil();
    return done == total;
  }

  /// Has the child coloured anything meaningful yet? Gates the manual
  /// "I'm finished" button so it can't claim a reward on an untouched page.
  bool get hasMeaningfulProgress =>
      regionColors.isNotEmpty || coveredRegions.isNotEmpty;

  CanvasState copyWith({
    ui.Image? baseImage,
    ui.Image? compositeImage,
    Uint8List? originalRgba,
    Uint8List? compositeRgba,
    RegionDetectionResult? detection,
    Map<int, Color>? regionColors,
    Color? activeColor,
    bool? showNumbers,
    DrawMode? mode,
    List<Stroke>? strokes,
    Stroke? currentStroke,
    bool clearCurrentStroke = false,
    List<CanvasAction>? undoStack,
    bool? isProcessing,
    Map<int, Color>? regionColorMap,
    Color? hintColor,
    bool clearHintColor = false,
    bool? isFreeMode,
    Set<int>? coveredRegions,
  }) => CanvasState(
        baseImage: baseImage ?? this.baseImage,
        compositeImage: compositeImage ?? this.compositeImage,
        originalRgba: originalRgba ?? this.originalRgba,
        compositeRgba: compositeRgba ?? this.compositeRgba,
        detection: detection ?? this.detection,
        regionColors: regionColors ?? this.regionColors,
        activeColor: activeColor ?? this.activeColor,
        showNumbers: showNumbers ?? this.showNumbers,
        mode: mode ?? this.mode,
        strokes: strokes ?? this.strokes,
        currentStroke: clearCurrentStroke ? null : (currentStroke ?? this.currentStroke),
        undoStack: undoStack ?? this.undoStack,
        isProcessing: isProcessing ?? this.isProcessing,
        regionColorMap: regionColorMap ?? this.regionColorMap,
        hintColor: clearHintColor ? null : (hintColor ?? this.hintColor),
        isFreeMode: isFreeMode ?? this.isFreeMode,
        coveredRegions: coveredRegions ?? this.coveredRegions,
      );
}
