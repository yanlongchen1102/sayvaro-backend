import { describe, expect, it } from "vitest";
import { stripTags } from "../src/lib/providers/llm";
describe("emotion integrity normalization",()=>{it("removes supported bracket tags and punctuation",()=>{expect(stripTags("[curious] Hello, world!")).toBe("Hello world");});it("detects changed words",()=>{expect(stripTags("Hello there")).not.toBe(stripTags("Hello friend"));});});
it("allows paragraph and punctuation changes without allowing word merging",()=>{
  expect(stripTags("Hello,world!\nNext line.")).toBe(stripTags("[happy] Hello world — Next line"));
  expect(stripTags("a part")).not.toBe(stripTags("apart"));
  expect(stripTags("你好，世界！")).toBe(stripTags("你好。世界"));
});
