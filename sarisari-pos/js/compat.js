// Fills in what older Android System WebViews lack. A plain script, loaded before the app.
for (const Kind of [Element, Document, DocumentFragment]) {
  if (!Kind.prototype.replaceChildren) {
    Kind.prototype.replaceChildren = function (...nodes) {
      while (this.firstChild) this.removeChild(this.firstChild);
      this.append(...nodes);
    };
  }
}
