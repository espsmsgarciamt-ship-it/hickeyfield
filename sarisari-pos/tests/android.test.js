import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";

// Android has no LambdaMetafactory, and the dx build tool cannot convert lambdas: they crash on the phone.
test("the Android code uses no lambdas", () => {
  const dir = new URL("../android/java/io/github/sarisaripos/", import.meta.url);
  for (const file of readdirSync(dir)) {
    const code = readFileSync(new URL(file, dir), "utf8");
    assert.ok(!/->|::/.test(code.replace(/"(\\.|[^"\\])*"/g, "")), file);
  }
});
