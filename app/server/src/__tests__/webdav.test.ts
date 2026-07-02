import { describe, it, expect } from "vitest";
import {
  davRelative,
  parseDestination,
  davHref,
  contentType,
  escapeXml,
  buildPropfind,
  buildLockResponse,
  type DavProp,
} from "../services/webdav.js";

describe("davRelative", () => {
  it("strips the leading/trailing slashes and decodes", () => {
    expect(davRelative("/raid/a%20b.txt")).toBe("raid/a b.txt");
    expect(davRelative("/raid/")).toBe("raid");
    expect(davRelative("/")).toBe("");
    expect(davRelative("")).toBe("");
  });

  it("falls back to the raw text on a bad percent-encoding", () => {
    expect(davRelative("/a%ZZb")).toBe("a%ZZb");
  });
});

describe("parseDestination", () => {
  it("accepts an absolute URL under the mount", () => {
    expect(parseDestination("http://host:8800/webdav/dir/new%20name.txt")).toBe("dir/new name.txt");
  });

  it("accepts a bare absolute path under the mount", () => {
    expect(parseDestination("/webdav/dir/b.txt")).toBe("dir/b.txt");
  });

  it("rejects a destination outside the mount", () => {
    expect(parseDestination("/etc/passwd")).toBeNull();
    expect(parseDestination("http://host/other/x")).toBeNull();
    // A sibling prefix must not match the mount.
    expect(parseDestination("/webdavil/x")).toBeNull();
  });

  it("returns null for a missing header", () => {
    expect(parseDestination(undefined)).toBeNull();
  });
});

describe("davHref", () => {
  it("encodes segments and trails a slash for collections", () => {
    expect(davHref("a b/c.txt", false)).toBe("/webdav/a%20b/c.txt");
    expect(davHref("a b", true)).toBe("/webdav/a%20b/");
    expect(davHref("", true)).toBe("/webdav/");
  });
});

describe("contentType", () => {
  it("maps known extensions and defaults to octet-stream", () => {
    expect(contentType("movie.MP4")).toBe("video/mp4");
    expect(contentType("notes.md")).toBe("text/markdown");
    expect(contentType("archive.unknownext")).toBe("application/octet-stream");
    expect(contentType("noext")).toBe("application/octet-stream");
  });
});

describe("escapeXml", () => {
  it("escapes the five XML metacharacters", () => {
    expect(escapeXml(`a<b>&'"`)).toBe("a&lt;b&gt;&amp;&apos;&quot;");
  });
});

describe("buildPropfind", () => {
  const dir: DavProp = { relPath: "raid", name: "raid", isDir: true, sizeBytes: 0, mtimeMs: 0 };
  const file: DavProp = {
    relPath: "raid/a & b.txt",
    name: "a & b.txt",
    isDir: false,
    sizeBytes: 42,
    mtimeMs: 0,
  };

  it("emits a multistatus with collection + file responses", () => {
    const xml = buildPropfind([dir, file]);
    expect(xml).toContain('<D:multistatus xmlns:D="DAV:">');
    // Collection resourcetype for the dir, contentlength for the file.
    expect(xml).toContain("<D:resourcetype><D:collection/></D:resourcetype>");
    expect(xml).toContain("<D:getcontentlength>42</D:getcontentlength>");
    // Names are XML-escaped and hrefs percent-encoded.
    expect(xml).toContain("<D:displayname>a &amp; b.txt</D:displayname>");
    expect(xml).toContain("/webdav/raid/a%20%26%20b.txt");
    // Two responses.
    expect(xml.match(/<D:response>/g)?.length).toBe(2);
  });
});

describe("buildLockResponse", () => {
  it("advertises the exclusive write lock token", () => {
    const xml = buildLockResponse("opaquelocktoken:abc", "dir/f.txt", 3600);
    expect(xml).toContain("<D:locktoken><D:href>opaquelocktoken:abc</D:href></D:locktoken>");
    expect(xml).toContain("<D:timeout>Second-3600</D:timeout>");
    expect(xml).toContain("<D:exclusive/>");
  });
});
