import { describe, expect, it } from "vitest";
import { csvCell, serializeCsv } from "./csv";
import { holdingsToCsv } from "./tabs/Holdings";

describe("Holdings CSV serializer", () => {
  it("neutralises cells starting with =, +, -, or @ and quotes special characters", () => {
    expect(csvCell("=CMD()")).toBe("'=CMD()");
    expect(csvCell("+123")).toBe("'+123");
    expect(csvCell("-456")).toBe("'-456");
    expect(csvCell("@SUM(A1)")).toBe("'@SUM(A1)");
    expect(csvCell('hello, "world"')).toBe('"hello, ""world"""');
    expect(csvCell("normal")).toBe("normal");
  });

  it("serialises holdings rows with headers and off_register flag", () => {
    const csv = holdingsToCsv([
      { address: "GABC", units: "100.00", share: 66.666, status: "active", ignored: false },
      { address: "GDEF", units: "50.00", share: 33.334, status: null, ignored: true },
    ]);
    expect(csv).toBe(
      [
        "address,units,share,status,off_register",
        "GABC,100.00,66.67%,active,no",
        "GDEF,50.00,33.33%,not_seen,yes",
        "",
      ].join("\r\n"),
    );
  });

  it("handles generic serializeCsv", () => {
    expect(serializeCsv(["a", "b"], [["=1+1", "ok"]])).toBe("a,b\r\n'=1+1,ok\r\n");
  });
});
