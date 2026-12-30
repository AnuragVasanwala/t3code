/**
 * The id agents use to message each other: `<profile>_<project>_<code>`, such as
 * `personal_shop-web_k3f9x2ab`. Only the code finds the agent. It comes from the thread id, so an
 * id someone wrote down still works after the project is renamed.
 */

/** Without l, o, 0 and 1, which people misread when they type an id. */
const CODE_ALPHABET = "abcdefghijkmnpqrstuvwxyz23456789";
const CODE_LENGTH = 8;
const MAX_PROJECT_LENGTH = 32;
const DEFAULT_PROFILE = "default";

const ADDRESS = /^([a-z0-9-]+)_([a-z0-9-]+)_([a-km-np-z2-9]{8})$/;

function hash(text: string, seed: number): number {
  let value = seed;
  for (let index = 0; index < text.length; index += 1) {
    value = Math.imul(value ^ text.charCodeAt(index), 0x01000193);
  }
  value = Math.imul(value ^ (value >>> 16), 0x85ebca6b);
  value = Math.imul(value ^ (value >>> 13), 0xc2b2ae35);
  return (value ^ (value >>> 16)) >>> 0;
}

/** The part of an agent id that names the thread. */
export function agentCode(threadId: string): string {
  let code = "";
  for (const seed of [0x811c9dc5, 0x9e3779b9]) {
    let bits = hash(threadId, seed);
    for (let index = 0; index < CODE_LENGTH / 2; index += 1) {
      code += CODE_ALPHABET[bits & 31];
      bits >>>= 5;
    }
  }
  return code;
}

function projectSlug(title: string): string {
  const slug = title
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, MAX_PROJECT_LENGTH)
    .replace(/^-+|-+$/g, "");
  return slug === "" ? "project" : slug;
}

export function agentAddress(input: {
  /** Null for the app's usual data folder, when no profile uses it. */
  readonly profileName: string | null | undefined;
  readonly projectTitle: string;
  readonly threadId: string;
}): string {
  const profile = input.profileName || DEFAULT_PROFILE;
  return `${profile}_${projectSlug(input.projectTitle)}_${agentCode(input.threadId)}`;
}

/** Reads an id an agent or person passed on, with the quotes or backticks it may have around it. */
export function parseAgentAddress(
  text: string,
): { readonly profileName: string; readonly code: string } | null {
  const match = ADDRESS.exec(
    text
      .trim()
      .replace(/^[`"'@<]+|[`"'>.,]+$/g, "")
      .toLowerCase(),
  );
  return match === null ? null : { profileName: match[1]!, code: match[3]! };
}
