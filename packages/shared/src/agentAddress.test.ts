import { expect, it } from "@effect/vitest";

import { agentAddress, agentCode, parseAgentAddress } from "./agentAddress.ts";

it("reads back the ids it writes, however a person or agent passes them on", () => {
  const threadId = "0199f2d4-6f1c-7c3e-9d1a-2f0c8f5f7a11";
  const id = agentAddress({ profileName: "work", projectTitle: "Café: Shop_Web 2!", threadId });
  expect(id).toBe(`work_cafe-shop-web-2_${agentCode(threadId)}`);
  for (const text of [id, ` \`${id}\` `, `"${id}".`, `@${id}`, id.toUpperCase()]) {
    expect(parseAgentAddress(text)).toEqual({ profileName: "work", code: agentCode(threadId) });
  }
  expect(
    parseAgentAddress(agentAddress({ profileName: null, projectTitle: "日本", threadId })),
  ).toEqual({ profileName: "default", code: agentCode(threadId) });
  for (const text of ["", threadId, "work_shop", "work_shop_l0o1l0o1"]) {
    expect(parseAgentAddress(text)).toBeNull();
  }
});

it("gives different threads different codes", () => {
  const codes = new Set(Array.from({ length: 20_000 }, (_, index) => agentCode(`thread-${index}`)));
  expect(codes.size).toBe(20_000);
});
