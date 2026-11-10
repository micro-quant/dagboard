// @vitest-environment jsdom
// jsdom, as in a browser, where TanStack Query retries a failed read by default; on a server it doesn't.
// The shared query client's retries: a read that fails is tried again, but not after an answer
// that another try would only repeat.
import { Code, errorResponse } from "@microquant/api-core";
import { RpcError } from "@microquant/contracts/rpc";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { isRefusal, queryClient, READ_RETRIES, retryRead } from "./queryClient";

const status = (code: number) =>
  errorResponse({ code, message: "no", details: [] });

describe("isRefusal", () => {
  it("counts the rpc codes that another try would repeat", () => {
    for (const code of [
      Code.INVALID_ARGUMENT,
      Code.NOT_FOUND,
      Code.ALREADY_EXISTS,
      Code.PERMISSION_DENIED,
      Code.FAILED_PRECONDITION,
      Code.OUT_OF_RANGE,
      Code.UNIMPLEMENTED,
      Code.UNAUTHENTICATED,
    ]) {
      expect(isRefusal(status(code)), `code ${code}`).toBe(true);
      expect(isRefusal(new RpcError(code, "no")), `RpcError ${code}`).toBe(
        true,
      );
    }
  });

  it("leaves out the failures that may pass on another try", () => {
    for (const code of [
      Code.UNKNOWN,
      Code.DEADLINE_EXCEEDED,
      Code.RESOURCE_EXHAUSTED,
      Code.ABORTED,
      Code.INTERNAL,
      Code.UNAVAILABLE,
      Code.DATA_LOSS,
    ]) {
      expect(isRefusal(status(code)), `code ${code}`).toBe(false);
    }
    expect(isRefusal(new TypeError("Failed to fetch"))).toBe(false);
    expect(isRefusal(new DOMException("gone", "InvalidStateError"))).toBe(
      false,
    );
    expect(isRefusal(new Error("boom"))).toBe(false);
    expect(isRefusal(undefined)).toBe(false);
  });

  it("reads the HTTP status of an answer with no rpc status", () => {
    for (const code of [400, 401, 403, 404, 410]) {
      expect(isRefusal(new Response(null, { status: code })), `${code}`).toBe(
        true,
      );
    }
    for (const code of [408, 409, 429, 500, 502, 503]) {
      expect(isRefusal(new Response(null, { status: code })), `${code}`).toBe(
        false,
      );
    }
  });

  it("retries up to the default only what may pass", () => {
    expect(retryRead(0, status(Code.UNAVAILABLE))).toBe(true);
    expect(retryRead(READ_RETRIES - 1, status(Code.UNAVAILABLE))).toBe(true);
    expect(retryRead(READ_RETRIES, status(Code.UNAVAILABLE))).toBe(false);
    expect(retryRead(0, status(Code.NOT_FOUND))).toBe(false);
  });
});

describe("a read on the shared defaults", () => {
  let client: QueryClient;

  beforeEach(() => {
    vi.useFakeTimers();
    client = new QueryClient({
      defaultOptions: queryClient.getDefaultOptions(),
    });
  });

  afterEach(() => {
    client.clear();
    vi.useRealTimers();
  });

  const read = async (fail: () => unknown) => {
    const queryFn = vi.fn(() => Promise.reject(fail()));
    const observer = new QueryObserver(client, {
      queryKey: ["thing"],
      queryFn,
    });
    const unsubscribe = observer.subscribe(() => undefined);
    await vi.advanceTimersByTimeAsync(0);
    return { queryFn, observer, unsubscribe };
  };

  it("fails at once when what it reads isn't there", async () => {
    const { queryFn, observer, unsubscribe } = await read(() =>
      status(Code.NOT_FOUND),
    );
    expect(observer.getCurrentResult().status).toBe("error");
    expect(queryFn).toHaveBeenCalledTimes(1);
    unsubscribe();
  });

  it("tries a dropped connection again before it fails", async () => {
    const { queryFn, observer, unsubscribe } = await read(
      () => new TypeError("Failed to fetch"),
    );
    expect(observer.getCurrentResult().status).toBe("pending");
    await vi.advanceTimersByTimeAsync(10_000);
    expect(observer.getCurrentResult().status).toBe("error");
    expect(queryFn).toHaveBeenCalledTimes(1 + READ_RETRIES);
    unsubscribe();
  });
});
