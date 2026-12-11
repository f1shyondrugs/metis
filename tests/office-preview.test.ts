import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { zipSync, strToU8 } from "fflate";
import { officePreview } from "../server/workspaces/office-preview";

const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

function withFile(bytes: Uint8Array | string, run: (file: string) => void) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "office-preview-test-"));
  try {
    const file = path.join(dir, "doc.docx");
    writeFileSync(file, bytes);
    run(file);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("office preview reads OOXML text without any external unzip tool", () => {
  const zip = zipSync({ "word/document.xml": strToU8("<w:p><w:t>Hello</w:t></w:p><w:p><w:t>World &amp; co</w:t></w:p>") });
  const originalPath = process.env.PATH;
  process.env.PATH = "";
  try {
    withFile(zip, (file) => {
      const text = officePreview(file, DOCX);
      assert.match(text, /Hello/);
      assert.match(text, /World & co/);
    });
  } finally {
    process.env.PATH = originalPath;
  }
});

test("office preview returns empty text for non-ZIP data and ZIPs without known entries", () => {
  withFile("not a zip", (file) => assert.equal(officePreview(file, DOCX), ""));
  withFile(zipSync({ "other.txt": strToU8("x") }), (file) => assert.equal(officePreview(file, DOCX), ""));
});
