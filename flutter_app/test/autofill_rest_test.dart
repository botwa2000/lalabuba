// "✨ Fill the rest" (growth plan L12b, app 1.0.29): colours exactly the
// missing meaningful areas — own colour in colour-by-number, the palette in
// turn in free colour — and Undo takes the whole run back in one step.
import 'dart:typed_data';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:lalabuba/features/canvas/canvas_controller.dart';
import 'package:lalabuba/features/canvas/canvas_models.dart';

const _red = Color(0xFFE53935), _green = Color(0xFF43A047), _blue = Color(0xFF1E88E5);

Future<ui.Image> _image(int w, int h) {
  final rec = ui.PictureRecorder();
  Canvas(rec).drawRect(Rect.fromLTWH(0, 0, w.toDouble(), h.toDouble()), Paint()..color = Colors.white);
  return rec.endRecording().toImage(w, h);
}

/// 4×4 picture: column 0 = background (region 0), columns 1–3 = areas 1, 2, 3.
/// Area 1 is already coloured correctly; 2 and 3 are missing.
Future<CanvasState> _picture({bool free = false}) async {
  const w = 4, h = 4;
  final orig = Uint8List(w * h * 4)..fillRange(0, w * h * 4, 255);
  final p2r = Int32List(w * h);
  for (var i = 0; i < w * h; i++) {
    p2r[i] = i % w;
  }
  final det = RegionDetectionResult(
    pixelToRegion: p2r,
    regions: const [
      Region(id: 0, centroid: Offset(0.5, 2), pixelCount: 4),
      Region(id: 1, centroid: Offset(1.5, 2), pixelCount: 4),
      Region(id: 2, centroid: Offset(2.5, 2), pixelCount: 4),
      Region(id: 3, centroid: Offset(3.5, 2), pixelCount: 4),
    ],
    width: w,
    height: h,
    backgroundRegionId: 0,
  );
  return CanvasState(
    baseImage: await _image(w, h),
    originalRgba: orig,
    compositeRgba: Uint8List.fromList(orig),
    detection: det,
    regionColorMap: const {1: _red, 2: _green, 3: _blue},
    regionColors: const {1: _red},
    isFreeMode: free,
    showNumbers: !free,
  );
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  testWidgets('colour-by-number: fills only the missing areas in their own colour, one undo step', (tester) async {
    await tester.runAsync(() async {
      final c = ProviderContainer();
      addTearDown(c.dispose);
      final n = c.read(canvasProvider.notifier);
      n.state = await _picture();
      expect(c.read(canvasProvider).missingTargets, [2, 3]);
      expect(c.read(canvasProvider).isComplete, isFalse);

      final seen = <int>[];
      final filled = await n.autofillRest(step: Duration.zero, onEach: seen.add);

      final s = c.read(canvasProvider);
      expect(filled, 2);
      expect(seen, [2, 3]);
      expect(s.regionColors, {1: _red, 2: _green, 3: _blue});
      expect(s.isComplete, isTrue);
      expect(s.missingTargets, isEmpty);
      expect(s.undoStack.single.op, CanvasOp.fillBatch);

      await n.undo();
      await pumpEventQueue();
      final u = c.read(canvasProvider);
      expect(u.regionColors, {1: _red}, reason: 'the child\'s own colouring stays');
      expect(u.undoStack, isEmpty);
      expect(u.missingTargets, [2, 3]);
    });
  });

  testWidgets('free colour: missing areas get the palette in turn and the picture completes', (tester) async {
    await tester.runAsync(() async {
      final c = ProviderContainer();
      addTearDown(c.dispose);
      final n = c.read(canvasProvider.notifier);
      n.state = await _picture(free: true);
      // Free mode: area 1 counts with any colour, so 2 and 3 are missing.
      expect(c.read(canvasProvider).missingTargets, [2, 3]);

      await n.autofillRest(freePalette: const [Colors.yellow, Colors.purple], step: Duration.zero);
      final s = c.read(canvasProvider);
      expect(s.regionColors[2], Colors.yellow);
      expect(s.regionColors[3], Colors.purple);
      expect(s.isComplete, isTrue);
    });
  });

  testWidgets('nothing missing: no fill, no undo entry', (tester) async {
    await tester.runAsync(() async {
      final c = ProviderContainer();
      addTearDown(c.dispose);
      final n = c.read(canvasProvider.notifier);
      n.state = (await _picture()).copyWith(regionColors: const {1: _red, 2: _green, 3: _blue});
      expect(await n.autofillRest(step: Duration.zero), 0);
      expect(c.read(canvasProvider).undoStack, isEmpty);
    });
  });
}
