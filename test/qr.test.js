import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { signTicketToken } from "../src/lib/ticketToken.js";

const QR_ENCODER_PATH = fileURLToPath(new URL("../public/js/qr.js", import.meta.url));

describe("Vendored QR encoder", () => {
  it("encodes a signed ticket token as a QR image", async () => {
    const source = await readFile(QR_ENCODER_PATH, "utf8");
    const browserGlobals = {};
    runInNewContext(source, browserGlobals);
    const code = signTicketToken(
      "ABCD-1234",
      "build-9-qr-encoder-test-secret-is-at-least-32-bytes",
      1_800_000_000,
    );
    const qr = browserGlobals.qrcode(0, "M");
    qr.addData(code, "Byte");
    qr.make();

    assert.ok(qr.getModuleCount() >= 21);
    assert.match(qr.createDataURL(6, 24), /^data:image\/gif;base64,/);
  });
});
