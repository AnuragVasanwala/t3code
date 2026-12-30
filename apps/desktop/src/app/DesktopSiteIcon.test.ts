import { assert, describe, it } from "@effect/vitest";

import { iconMimeType, siteIconCandidates, siteUrl } from "./DesktopSiteIcon.ts";

describe("DesktopSiteIcon", () => {
  it("reads bare hosts as https and refuses other schemes", () => {
    assert.equal(siteUrl("github.com")?.href, "https://github.com/");
    assert.equal(siteUrl("localhost:3000/docs")?.href, "https://localhost:3000/docs");
    assert.equal(siteUrl("http://example.test")?.href, "http://example.test/");
    assert.isNull(siteUrl("file:///etc/passwd"));
    assert.isNull(siteUrl("  "));
  });

  it("orders icon links best first and ends with the site's favicon.ico", () => {
    const html = `<head>
      <link rel="stylesheet" href="/site.css">
      <link rel="mask-icon" href="/pin.svg">
      <link rel="shortcut icon" href="/favicon-16.png">
      <link rel=icon sizes="32x32 96x96" href="icons/96.png">
      <link href='/touch.png' rel="apple-touch-icon">
      <link rel="icon" type="image/svg+xml" href="https://cdn.example.com/logo.svg?v=1&amp;x=2">
    </head>`;
    assert.deepStrictEqual(siteIconCandidates(html, "https://example.com/blog/post"), [
      "https://cdn.example.com/logo.svg?v=1&x=2",
      "https://example.com/blog/icons/96.png",
      "https://example.com/touch.png",
      "https://example.com/favicon-16.png",
      "https://example.com/favicon.ico",
    ]);
  });

  it("resolves links against the page's base element", () => {
    const html = `<base href="https://static.example.com/assets/"><link rel="icon" href="fav.png">`;
    assert.deepStrictEqual(siteIconCandidates(html, "https://example.com/"), [
      "https://static.example.com/assets/fav.png",
      "https://example.com/favicon.ico",
    ]);
  });

  it("names the image type from its bytes, not the server's label", () => {
    const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0]);
    const ico = Buffer.from([0, 0, 1, 0, 1, 0]);
    assert.equal(iconMimeType(png, "application/octet-stream"), "image/png");
    assert.equal(iconMimeType(ico, null), "image/x-icon");
    assert.equal(iconMimeType(Buffer.from('<?xml version="1.0"?><svg>'), null), "image/svg+xml");
    assert.isNull(iconMimeType(Buffer.from("<!doctype html><html>"), "text/html"));
  });
});
