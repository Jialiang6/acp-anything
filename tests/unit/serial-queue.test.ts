import { test } from "node:test";
import assert from "node:assert/strict";
import { SerialQueue } from "../../src/core/serial-queue.ts";
import { sleep } from "../../src/drivers/mock-driver.ts";

test("runs tasks serially in order", async () => {
  const queue = new SerialQueue(10);
  const order: string[] = [];
  queue.enqueue(async () => {
    await sleep(20);
    order.push("a");
  });
  queue.enqueue(async () => {
    order.push("b");
  });
  queue.enqueue(async () => {
    await sleep(5);
    order.push("c");
  });
  await queue.drain();
  assert.deepEqual(order, ["a", "b", "c"]);
});

test("drops tasks beyond the limit", async () => {
  const errors: unknown[] = [];
  const queue = new SerialQueue(1, (error) => errors.push(error));
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  assert.equal(queue.enqueue(async () => { await gate; }), true);
  assert.equal(queue.enqueue(async () => {}), false);
  release();
  await queue.drain();
  assert.deepEqual(errors, []);
});

test("continues after a failing task", async () => {
  const errors: unknown[] = [];
  const queue = new SerialQueue(10, (error) => errors.push(error));
  let secondRan = false;
  queue.enqueue(async () => {
    throw new Error("boom");
  });
  queue.enqueue(async () => {
    secondRan = true;
  });
  await queue.drain();
  assert.equal(secondRan, true);
  assert.equal(errors.length, 1);
});
