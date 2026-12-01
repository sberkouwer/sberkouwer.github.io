import { describe, expect, it } from "vitest";
import { classify, staleBins, withoutQuery } from "../src/core/sw-routes";

const id = "0123456789abcdef0123456789abcdef";
const k = (path: string) => classify(path, "/seminar/").kind;

describe("service worker routing", () => {
  it("treats app pages as pages", () => {
    for (const path of ["/seminar/", "/seminar", "/seminar/remote", "/seminar/remote/", "/seminar/presenter/", "/seminar/index.html", "/seminar/some/page/"]) {
      expect(k(path)).toBe("page");
    }
  });

  it("treats hashed bundle files and PDF.js files as assets", () => {
    expect(k("/seminar/assets/index-BQyVypf9.js")).toBe("asset");
    expect(k("/seminar/assets/pdf.worker.min-CIqJB0yW.mjs")).toBe("asset");
    expect(k("/seminar/pdfjs/cmaps/UniJIS-UTF16-H.bcmap")).toBe("asset");
    expect(k("/seminar/pdfjs/wasm/openjpeg.wasm")).toBe("asset");
  });

  it("recognises a deck's two files and nothing else under d/", () => {
    expect(classify(`/seminar/d/${id}/current.json`, "/seminar/")).toEqual({ kind: "current", deckDir: `d/${id}/` });
    expect(classify(`/seminar/d/${id}/0123456789abcdef.bin`, "/seminar/")).toEqual({ kind: "bin", deckDir: `d/${id}/` });
    expect(k(`/seminar/d/${id}/notes.txt`)).toBe("pass");
    expect(k(`/seminar/d/${id}/`)).toBe("pass");
    expect(k("/seminar/d/short/current.json")).toBe("pass");
    expect(k(`/seminar/d/${id}/XYZ.bin`)).toBe("pass");
  });

  it("leaves everything else to the browser", () => {
    expect(k("/seminar/sw.js")).toBe("pass");
    expect(k("/seminar/favicon.ico")).toBe("pass");
    expect(k("/")).toBe("pass");
    expect(k("/research.html")).toBe("pass");
    expect(k("/seminarextra/")).toBe("pass");
  });

  it("works under another base path", () => {
    expect(classify("/", "/").kind).toBe("page");
    expect(classify(`/d/${id}/current.json`, "/").kind).toBe("current");
  });

  it("keys current.json without its cache-buster", () => {
    expect(withoutQuery("https://x.example/seminar/d/a/current.json?t=123")).toBe("https://x.example/seminar/d/a/current.json");
    expect(withoutQuery("https://x.example/seminar/")).toBe("https://x.example/seminar/");
  });

  it("finds a deck's superseded files, and only that deck's", () => {
    const dir = `https://x.example/seminar/d/${id}/`;
    const other = "https://x.example/seminar/d/ffffffffffffffffffffffffffffffff/";
    const cached = [`${dir}current.json`, `${dir}aaaaaaaaaaaaaaaa.bin`, `${dir}bbbbbbbbbbbbbbbb.bin`, `${other}cccccccccccccccc.bin`];
    expect(staleBins(cached, dir, "bbbbbbbbbbbbbbbb.bin")).toEqual([`${dir}aaaaaaaaaaaaaaaa.bin`]);
    expect(staleBins(cached, dir, "aaaaaaaaaaaaaaaa.bin")).toEqual([`${dir}bbbbbbbbbbbbbbbb.bin`]);
  });
});
