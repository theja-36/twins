import { describe, expect, it } from "vitest";
import { csvCell, fileSafe, toCsv } from "./download";

describe("file export (formatting only)", () => {
  it("quotes per RFC 4180 and keeps values exactly as received", () => {
    expect(toCsv(["a", "b"], [{ a: "1.50", b: 'say "hi", ok' }, { a: null, b: "x\ny" }])).toBe('a,b\r\n1.50,"say ""hi"", ok"\r\n,"x\ny"\r\n');
  });
  it("neutralises spreadsheet formulas but leaves negative numbers alone", () => {
    expect(csvCell("=HYPERLINK(\"x\")")).toBe("\"'=HYPERLINK(\"\"x\"\")\""); expect(csvCell("@SUM(A1)")).toBe("'@SUM(A1)"); expect(csvCell("-12.5")).toBe("-12.5"); expect(csvCell("-x")).toBe("'-x");
  });
  it("file names are safe", () => { expect(fileSafe("Run 1/../x?")).toBe("Run-1-..-x"); expect(fileSafe("///")).toBe("export"); });
});
