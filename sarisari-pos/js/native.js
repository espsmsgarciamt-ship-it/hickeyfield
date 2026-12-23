// The Android app adds window.AndroidBridge, because a WebView cannot print or download by itself.

export function printPage(title) {
  if (window.AndroidBridge) window.AndroidBridge.print(title);
  else window.print();
}

export function saveBlob(name, blob) {
  if (window.AndroidBridge) {
    const reader = new FileReader();
    reader.onload = () => window.AndroidBridge.saveFile(name, blob.type, reader.result.split(",")[1]);
    reader.readAsDataURL(blob);
    return;
  }
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
