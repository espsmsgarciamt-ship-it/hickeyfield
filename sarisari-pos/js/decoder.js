// Reads a barcode from one video frame (drawn on a canvas). Uses the global ZXing library.

// A 1D barcode is only read when roughly level or upright, so each frame is also tried turned.
const TILTS = [45, -45, 30, -30];

export function createDecoder({ qr = false } = {}) {
  const Z = window.ZXing;
  const formats = (qr ? ["QR_CODE"] : ["EAN_13", "EAN_8", "UPC_A", "UPC_E", "CODE_128", "CODE_39", "ITF"]).map((f) => Z.BarcodeFormat[f]);
  const reader = new Z.MultiFormatReader();
  reader.setHints(new Map([[Z.DecodeHintType.POSSIBLE_FORMATS, formats], [Z.DecodeHintType.TRY_HARDER, true]]));
  const turned = document.createElement("canvas");
  let frame = 0;

  const attempt = (canvas, Binarizer) => {
    try {
      const source = new Z.HTMLCanvasElementLuminanceSource(canvas);
      return reader.decodeWithState(new Z.BinaryBitmap(new Binarizer(source))).getText();
    } catch {
      return null; // nothing readable in this frame
    }
  };

  const turn = (canvas, degrees) => {
    const scale = Math.min(1, 1000 / canvas.width); // smaller, to stay quick
    turned.width = canvas.width * scale;
    turned.height = canvas.height * scale;
    const g = turned.getContext("2d", { willReadFrequently: true });
    g.fillStyle = "#fff";
    g.fillRect(0, 0, turned.width, turned.height);
    g.translate(turned.width / 2, turned.height / 2);
    g.rotate((degrees * Math.PI) / 180);
    g.drawImage(canvas, -turned.width / 2, -turned.height / 2, turned.width, turned.height);
    return turned;
  };

  return {
    read(canvas) {
      const tilt = TILTS[frame++ % TILTS.length];
      return (
        attempt(canvas, Z.HybridBinarizer) ??
        attempt(canvas, Z.GlobalHistogramBinarizer) ?? // copes better with uneven light
        attempt(turn(canvas, tilt), Z.HybridBinarizer)
      );
    },
  };
}
