import { expect, test } from "bun:test";
import { join } from "node:path";
import {
  assertImportDirection,
  assertKernelEntropy,
  assertNoHistoryWords,
  assertNoLocale,
  assertNoSpread,
  assertNoSwallowedCatch,
  assertProcessReads,
  assertSecretBoundary,
} from "@patrolworks/testing";

const root = join(import.meta.dir, "..", "..");

test("the live tree passes every code guard", () => {
  expect(assertProcessReads(root)).toEqual([]);
  expect(assertNoSpread(root)).toEqual([]);
  expect(assertNoLocale(root)).toEqual([]);
  expect(assertNoHistoryWords(root)).toEqual([]);
  expect(assertSecretBoundary(root)).toEqual([]);
  expect(assertImportDirection(root)).toEqual([]);
  expect(assertNoSwallowedCatch(root)).toEqual([]);
  expect(assertKernelEntropy(root)).toEqual([]);
});
