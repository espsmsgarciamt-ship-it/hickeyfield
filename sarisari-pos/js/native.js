// The Android app adds window.AndroidBridge, because a WebView cannot print or download by itself.

export function printPage(title) {
  if (window.AndroidBridge) window.AndroidBridge.print(title);
  else window.print();
}

const toBase64 = (blob) =>
  new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(",")[1]);
    reader.readAsDataURL(blob);
  });

/** Sends a file to another app (Messenger, Bluetooth…). Saves it instead where sharing is not possible. */
export async function shareFile(name, text) {
  if (window.AndroidBridge) return window.AndroidBridge.shareFile(name, await toBase64(new Blob([text])));
  const file = new File([text], name, { type: "application/json" });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      return await navigator.share({ files: [file] });
    } catch (error) {
      if (error.name === "AbortError") return;
    }
  }
  saveBlob(name, file);
}

export function saveBlob(name, blob) {
  if (window.AndroidBridge) {
    toBase64(blob).then((data) => window.AndroidBridge.saveFile(name, blob.type, data));
    return;
  }
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
